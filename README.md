# farmpro-alert-backend

Minimal alert intake server for Farm Tracker Pro's AI Vision Backend.

## Endpoints
- `GET /health` — used by the "Test" button in AI Vision Backend
- `GET /` — basic status
- `POST /alert` — receives an alert (from the Test Alert Simulator, YOLOv8 client, or drone feed)
  ```json
  { "type": "intruder_detected", "farmId": "abc123", "message": "optional", "source": "test_simulator" }
  ```
- `GET /alerts` — last 100 alerts received (in-memory, resets on restart)

## Deploy to Railway
1. Push this repo to GitHub.
2. In Railway: New Project → Deploy from GitHub repo → select this repo.
3. Railway auto-detects Node and runs `npm start`.
4. Once deployed, copy the generated URL (e.g. `https://your-app.up.railway.app`).
5. Paste that URL into Farm Tracker Pro's "Backend Server URL" field and save.
6. Hit "Test" — it should call `/health` and show Backend Server as connected.

## Next steps (not yet wired)
- Twilio WhatsApp dispatch on `/alert` (env vars stubbed in `.env.example`)
- Swap in-memory `recentAlerts` for Supabase if you want alert history to persist
