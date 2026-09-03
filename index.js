const express = require('express');
const cors = require('cors');
const AfricasTalkingSDK = require('africastalking');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// In-memory store for now — swap for Supabase later if you want alert history
const recentAlerts = [];
const MAX_ALERTS_IN_MEMORY = 100;

// Known alert types (mirrors the toggles in Farm Tracker Pro's Alert Types panel)
const ALERT_TYPES = {
  intruder_detected: 'Intruder Detected',
  fire_smoke_detected: 'Fire / Smoke Detected',
  possible_theft: 'Possible Theft',
  animal_health_alert: 'Animal Health Alert',
  gate_left_open: 'Gate Left Open',
  motion_detected: 'Motion Detected',
  feed_level_low: 'Feed Level Low',
  water_system_issue: 'Water System Issue',
  rodent_detected: 'Rodent Detected',
  drone_intruder_spotted: 'Drone: Intruder Spotted',
  drone_fire_smoke_detected: 'Drone: Fire/Smoke Detected',
  drone_animal_alert: 'Drone: Animal Alert',
  drone_motion_detected: 'Drone: Motion Detected',
  drone_all_clear: 'Drone: All Clear',
};

// --- Africa's Talking SMS setup ---
// Switched from Twilio: Twilio's own guidelines confirm US long-code numbers
// are NOT supported for SMS to Kenya (domestic or international) — that's a
// hard platform limitation, not just a reliability risk. Africa's Talking has
// direct carrier relationships with Safaricom/Airtel/Telkom and is the
// standard choice for Kenya SMS delivery.
const {
  AT_API_KEY,
  AT_USERNAME,             // 'sandbox' for testing, your live username once you go live
  AT_SENDER_ID,            // optional — registered Alpha Sender ID once live; omitted in sandbox
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  FARM_USER_ID,            // Supabase auth user_id whose farm_data to summarize
  BRIEFING_SMS_TO,         // default destination phone number for the automated daily briefing
  BRIEFING_SECRET,         // shared secret so only your scheduler can trigger /briefing/send
} = process.env;

const smsEnabled = Boolean(AT_API_KEY && AT_USERNAME);
const atClient = smsEnabled ? AfricasTalkingSDK({ apiKey: AT_API_KEY, username: AT_USERNAME }) : null;
const atSms = smsEnabled ? atClient.SMS : null;

const briefingEnabled = Boolean(SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY && FARM_USER_ID);

if (!smsEnabled) {
  console.warn('[SMS] Africa\'s Talking env vars not fully set — SMS dispatch disabled.');
}
if (!briefingEnabled) {
  console.warn('[Briefing] Supabase env vars not fully set — morning briefing disabled.');
}

async function sendSmsMessage(body, toNumber) {
  if (!smsEnabled) {
    return { sent: false, reason: 'sms_not_configured' };
  }
  const to = toNumber && toNumber.trim();
  if (!to) {
    return { sent: false, reason: 'no_destination_number' };
  }
  try {
    const options = { to: [to], message: body };
    if (AT_SENDER_ID) options.from = AT_SENDER_ID;
    const result = await atSms.send(options);
    const recipient = result?.SMSMessageData?.Recipients?.[0];
    if (recipient && recipient.status !== 'Success') {
      return { sent: false, reason: recipient.status, cost: recipient.cost };
    }
    return { sent: true, messageId: recipient?.messageId, cost: recipient?.cost };
  } catch (err) {
    console.error('[SMS] Send failed:', err.message);
    return { sent: false, reason: err.message };
  }
}

async function sendSmsAlert(alert, toNumber) {
  const label = ALERT_TYPES[alert.type] || alert.type;
  const body =
    `Farm Tracker Pro Alert\n\n` +
    `${label}\n` +
    (alert.message ? `${alert.message}\n` : '') +
    `Source: ${alert.source}\n` +
    `Time: ${alert.receivedAt}`;
  return sendSmsMessage(body, toNumber);
}

// --- Morning briefing (mirrors buildWhatsAppBriefing() in the Farm Tracker Pro frontend) ---

async function fetchCollection(collection) {
  const url =
    `${SUPABASE_URL}/rest/v1/farm_data?user_id=eq.${FARM_USER_ID}` +
    `&collection=eq.${collection}&select=data`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Supabase fetch failed for ${collection}: ${res.status}`);
  }
  const rows = await res.json();
  return rows.map((r) => r.data);
}

async function buildBriefingMessage() {
  const [transactions, tasks, livestock, inventory, medicines] = await Promise.all([
    fetchCollection('transactions'),
    fetchCollection('tasks'),
    fetchCollection('livestock'),
    fetchCollection('inventory'),
    fetchCollection('medicines'),
  ]);

  const today = new Date().toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' });
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

  const recentTx = transactions.filter((t) => new Date(t.date) >= thirtyDaysAgo);
  const income = recentTx.filter((t) => t.type === 'income').reduce((s, t) => s + parseFloat(t.amount || 0), 0);
  const expense = recentTx.filter((t) => t.type === 'expense').reduce((s, t) => s + parseFloat(t.amount || 0), 0);

  const overdue = tasks.filter((t) => t.status !== 'Done' && t.dueDate && new Date(t.dueDate) < new Date()).length;
  const totalAnimals = livestock.reduce((s, l) => s + (l.count || 0), 0);
  const lowStock = inventory.filter(
    (i) => i.lowStockThreshold && parseFloat(i.quantity) <= parseFloat(i.lowStockThreshold)
  );
  const expiredMeds = medicines.filter((m) => m.expiryDate && new Date(m.expiryDate) < new Date());

  // NOTE: currency symbol isn't currently stored server-side accessibly — defaults to KSh
  // (matches the observed default). If multi-currency support is needed later, this can
  // read a 'settings' collection instead.
  const currencySymbol = 'KSh';

  return `🌾 FarmMind Daily Briefing
📅 ${today}

🐄 Livestock: ${totalAnimals.toLocaleString()} animals

💰 Finances (30 days):
• Income: ${currencySymbol} ${income.toLocaleString()}
• Expenses: ${currencySymbol} ${expense.toLocaleString()}
• Net: ${currencySymbol} ${(income - expense).toLocaleString()}

${overdue > 0 ? `⚠️ Overdue Tasks: ${overdue}\n` : '✅ No overdue tasks\n'}${lowStock.length > 0 ? `📦 Low Stock: ${lowStock.map((i) => i.name).join(', ')}\n` : ''}${expiredMeds.length > 0 ? `💊 Expired Medicines: ${expiredMeds.map((m) => m.name).join(', ')}\n` : ''}
Open FarmMind AI for full analysis:
yusuf12476.github.io/farm-manager-`;
}

// Health check — this is what the "Test" button in AI Vision Backend should hit
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'farmpro-alert-backend',
    smsConfigured: smsEnabled,
    briefingConfigured: briefingEnabled,
    time: new Date().toISOString(),
  });
});

// Root, so visiting the URL directly doesn't just 404
app.get('/', (req, res) => {
  res.json({ message: 'Farm Tracker Pro alert backend is running.' });
});

// Alert intake — YOLOv8 client and the Test Alert Simulator both POST here
app.post('/alert', async (req, res) => {
  const { type, farmId, message, source, to } = req.body || {};

  if (!type) {
    return res.status(400).json({ error: 'Missing required field: type' });
  }
  if (!ALERT_TYPES[type]) {
    return res.status(400).json({ error: `Unknown alert type: ${type}` });
  }

  const alert = {
    type,
    farmId: farmId || null,
    message: message || null,
    source: source || 'unknown', // e.g. "test_simulator", "yolov8", "drone"
    receivedAt: new Date().toISOString(),
  };

  recentAlerts.unshift(alert);
  if (recentAlerts.length > MAX_ALERTS_IN_MEMORY) recentAlerts.pop();

  console.log('[ALERT RECEIVED]', alert);

  const sms = await sendSmsAlert(alert, to);

  res.status(201).json({ received: true, alert, sms });
});

// Recent alerts — handy for debugging from the frontend or Postman
app.get('/alerts', (req, res) => {
  res.json({ count: recentAlerts.length, alerts: recentAlerts });
});

// Morning briefing — triggered daily by a scheduler (e.g. GitHub Actions cron).
// Protected by a shared secret since this is a public URL.
app.post('/briefing/send', async (req, res) => {
  const providedSecret = req.get('X-Briefing-Secret');
  if (!BRIEFING_SECRET || providedSecret !== BRIEFING_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  if (!briefingEnabled) {
    return res.status(503).json({ error: 'Briefing not configured on the server' });
  }

  const to = (req.body && req.body.to) || BRIEFING_SMS_TO;

  try {
    const message = await buildBriefingMessage();
    const sms = await sendSmsMessage(message, to);
    console.log('[BRIEFING SENT]', { to, sms });
    res.json({ sent: true, message, sms });
  } catch (err) {
    console.error('[Briefing] Failed to build/send:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Preview endpoint — handy for testing the briefing text without sending an SMS
app.get('/briefing/preview', async (req, res) => {
  if (!briefingEnabled) {
    return res.status(503).json({ error: 'Briefing not configured on the server' });
  }
  try {
    const message = await buildBriefingMessage();
    res.json({ message });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`farmpro-alert-backend listening on port ${PORT}`);
});
