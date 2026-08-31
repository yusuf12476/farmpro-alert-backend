const express = require('express');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// In-memory store for now — swap for Supabase later if you want alert history
const recentAlerts = [];
const MAX_ALERTS_IN_MEMORY = 100;

// Known alert types (mirrors the toggles in Farm Tracker Pro's Alert Types panel)
const ALERT_TYPES = [
  'intruder_detected',
  'fire_smoke_detected',
  'possible_theft',
  'animal_health_alert',
  'gate_left_open',
  'motion_detected',
  'feed_level_low',
  'water_system_issue',
  'rodent_detected',
  'drone_intruder_spotted',
  'drone_fire_smoke_detected',
  'drone_animal_alert',
  'drone_motion_detected',
  'drone_all_clear',
];

// Health check — this is what the "Test" button in AI Vision Backend should hit
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'farmpro-alert-backend',
    time: new Date().toISOString(),
  });
});

// Root, so visiting the URL directly doesn't just 404
app.get('/', (req, res) => {
  res.json({ message: 'Farm Tracker Pro alert backend is running.' });
});

// Alert intake — YOLOv8 client and the Test Alert Simulator both POST here
app.post('/alert', (req, res) => {
  const { type, farmId, message, source } = req.body || {};

  if (!type) {
    return res.status(400).json({ error: 'Missing required field: type' });
  }
  if (!ALERT_TYPES.includes(type)) {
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

  // --- WhatsApp hook (not wired yet) ---
  // Once Twilio is configured, call a dispatch function here, e.g.:
  //   if (whatsappEnabledFor(farmId)) await sendWhatsAppAlert(alert);
  // Keeping this as a no-op for now so alert intake works standalone.

  res.status(201).json({ received: true, alert });
});

// Recent alerts — handy for debugging from the frontend or Postman
app.get('/alerts', (req, res) => {
  res.json({ count: recentAlerts.length, alerts: recentAlerts });
});

app.listen(PORT, () => {
  console.log(`farmpro-alert-backend listening on port ${PORT}`);
});
