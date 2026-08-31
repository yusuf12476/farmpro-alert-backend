const express = require('express');
const cors = require('cors');
const twilio = require('twilio');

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

// --- Twilio WhatsApp setup ---
const {
  TWILIO_ACCOUNT_SID,
  TWILIO_AUTH_TOKEN,
  TWILIO_WHATSAPP_FROM, // e.g. 'whatsapp:+14155238886' (sandbox number)
} = process.env;

const twilioEnabled = Boolean(TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_WHATSAPP_FROM);
const twilioClient = twilioEnabled ? twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) : null;

if (!twilioEnabled) {
  console.warn('[WhatsApp] Twilio env vars not fully set — WhatsApp dispatch disabled.');
}

function normalizeWhatsAppNumber(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith('whatsapp:')) return trimmed;
  return `whatsapp:${trimmed}`;
}

async function sendWhatsAppAlert(alert, toNumber) {
  if (!twilioEnabled) {
    return { sent: false, reason: 'twilio_not_configured' };
  }
  const to = normalizeWhatsAppNumber(toNumber);
  if (!to) {
    return { sent: false, reason: 'no_destination_number' };
  }

  const label = ALERT_TYPES[alert.type] || alert.type;
  const body =
    `🚨 Farm Tracker Pro Alert\n\n` +
    `${label}\n` +
    (alert.message ? `${alert.message}\n` : '') +
    `Source: ${alert.source}\n` +
    `Time: ${alert.receivedAt}`;

  try {
    const msg = await twilioClient.messages.create({
      from: TWILIO_WHATSAPP_FROM,
      to,
      body,
    });
    return { sent: true, sid: msg.sid };
  } catch (err) {
    console.error('[WhatsApp] Send failed:', err.message);
    return { sent: false, reason: err.message };
  }
}

// Health check — this is what the "Test" button in AI Vision Backend should hit
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'farmpro-alert-backend',
    whatsappConfigured: twilioEnabled,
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

  const whatsapp = await sendWhatsAppAlert(alert, to);

  res.status(201).json({ received: true, alert, whatsapp });
});

// Recent alerts — handy for debugging from the frontend or Postman
app.get('/alerts', (req, res) => {
  res.json({ count: recentAlerts.length, alerts: recentAlerts });
});

app.listen(PORT, () => {
  console.log(`farmpro-alert-backend listening on port ${PORT}`);
});
