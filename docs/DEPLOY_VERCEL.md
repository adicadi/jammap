# Deploying JAMMAP to Vercel

JAMMAP is pre-configured for **one-project full-stack deployment on Vercel**:
- **Frontend (`frontend/`):** Built with Vite into `frontend/dist` and served over Vercel's HTTPS CDN (`/` Overview, `/live` Map, `/method` Physics, `/sensor` Mobile PWA).
- **Backend (`api/index.py` → `backend/app/main.py`):** Deployed automatically as a Vercel Python Serverless Function at `/api/*` with automatic lazy simulation ticks and HTTP polling fallback.

---

## Option A — Deploy via Vercel Dashboard (Fastest, 2 Minutes)

1. Go to [vercel.com/new](https://vercel.com/new) and sign in with GitHub.
2. Select the **`adicadi/jammap`** repository and click **Import**.
3. Leave all settings at default (Vercel reads `vercel.json` at the repo root automatically):
   - **Root Directory:** `./` (repo root — do **not** change to `frontend`)
   - **Framework Preset:** `Other`
   - **Build Command:** `cd frontend && npm install && npm run build` (auto-read from `vercel.json`)
   - **Output Directory:** `frontend/dist` (auto-read from `vercel.json`)
4. Click **Deploy**.
5. Once live (e.g. `https://jammap-silk.vercel.app`), open `/live` and click **Connect phone** — the QR code automatically uses your live HTTPS Vercel domain so any judge's phone on 5G or Wi-Fi can scan it immediately with live browser GPS!

---

## Option B — Deploy via Vercel CLI

```bash
cd /Users/adicadi/Aditya/Projects/jammap
npx vercel --prod
```

---

## Important Note for Live Multi-Phone Hackathon Demos

Vercel Python functions are **stateless serverless containers** (no persistent WebSockets, and cold starts or scaling across regions can reset in-memory state between requests):
- **For public browsing, judge review, `/method`, `/live` exploration, Inject Threat, and ATAK CoT exports:** Single-project Vercel (above) works out of the box.
- **For guaranteed live multi-phone Demo Day telemetry (persistent RAM + WebSockets `/ws/live`):** Either:
  1. Run `./scripts/run_dev.sh` on your laptop (gives you a persistent local FastAPI server + stable `trycloudflare.com` HTTPS QR tunnel), **or**
  2. Host `backend/` on a single persistent container (e.g., Render / Railway / Fly.io running `uvicorn app.main:app --host 0.0.0.0 --port $PORT`) and point `vercel.json`'s `/api/(.*)` rewrite to that persistent backend URL.
