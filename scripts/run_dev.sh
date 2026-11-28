#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"
UVICORN_BIN="${BACKEND_DIR}/.venv/bin/uvicorn"
PUBLIC_URL_FILE="/tmp/jammap_public_url"
TUNNEL_LOG="/tmp/jammap_tunnel.log"

# Auto-detect macOS LAN IP (en0 -> en1 -> 127.0.0.1)
LAN_IP=""
if command -v ipconfig >/dev/null 2>&1; then
    LAN_IP="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
fi
if [[ -z "${LAN_IP}" ]]; then
    LAN_IP="127.0.0.1"
fi

if [[ ! -x "${UVICORN_BIN}" ]]; then
    echo "[ERROR] FastAPI venv uvicorn not found at: ${UVICORN_BIN}" >&2
    echo "        Create it first: python3 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements.txt" >&2
    exit 1
fi

if [[ ! -d "${FRONTEND_DIR}" ]]; then
    echo "[ERROR] Frontend directory not found at: ${FRONTEND_DIR}" >&2
    exit 1
fi

# Ensure production bundle exists so the single-port HTTPS phone tunnel serves / and /sensor directly
if [[ ! -f "${FRONTEND_DIR}/dist/index.html" ]]; then
    echo "[JAMMAP] Building frontend production bundle for HTTPS phone tunnel..."
    npm --prefix "${FRONTEND_DIR}" run build
fi

rm -f "${PUBLIC_URL_FILE}" "${TUNNEL_LOG}"

BACKEND_PID=""
FRONTEND_PID=""
TUNNEL_PID=""
WATCHER_PID=""
CLEANED_UP=0

cleanup() {
    if [[ "${CLEANED_UP}" -eq 1 ]]; then
        return
    fi
    CLEANED_UP=1
    echo ""
    echo "[JAMMAP] Shutting down C2 Backend, Frontend, and HTTPS Phone Tunnel..."
    for pid in "${WATCHER_PID}" "${TUNNEL_PID}" "${FRONTEND_PID}" "${BACKEND_PID}"; do
        if [[ -n "${pid}" ]] && kill -0 "${pid}" 2>/dev/null; then
            kill -TERM "${pid}" 2>/dev/null || true
        fi
    done
    for pid in "${WATCHER_PID}" "${TUNNEL_PID}" "${FRONTEND_PID}" "${BACKEND_PID}"; do
        if [[ -n "${pid}" ]]; then
            wait "${pid}" 2>/dev/null || true
        fi
    done
    rm -f "${PUBLIC_URL_FILE}"
    echo "[JAMMAP] All processes terminated cleanly."
}

trap cleanup INT TERM EXIT

echo "========================================================================"
echo "  JAMMAP // TACTICAL GNSS EW INTELLIGENCE NETWORK (EDTH BERLIN 2026)"
echo "========================================================================"
echo "  C2 Dashboard (Local) : http://localhost:5173"
echo "  C2 Dashboard (LAN)   : http://${LAN_IP}:5173"
echo "  LAN QR Sensor URL    : http://${LAN_IP}:5173/sensor"
echo "  Backend API (LAN)    : http://${LAN_IP}:8000"
echo "  API Docs (Swagger)   : http://localhost:8000/docs"
echo "------------------------------------------------------------------------"
echo "  Phone Tunnel (HTTPS) : Connecting via localhost.run (auto-fills QR)..."
echo "  GNSSLogger Pull Cmd  : ./scripts/pull_android_gnss.sh"
echo "========================================================================"
echo ""

echo "[JAMMAP] Launching FastAPI C2 Backend on 0.0.0.0:8000..."
(
    cd "${BACKEND_DIR}"
    export JAMMAP_LAN_IP="${LAN_IP}"
    export JAMMAP_PUBLIC_URL_FILE="${PUBLIC_URL_FILE}"
    exec "${UVICORN_BIN}" app.main:app --host 0.0.0.0 --port 8000 --reload
) &
BACKEND_PID=$!

echo "[JAMMAP] Launching Vite Tactical Frontend on 0.0.0.0:5173..."
npm --prefix "${FRONTEND_DIR}" run dev -- --host 0.0.0.0 --port 5173 &
FRONTEND_PID=$!

# Start automatic zero-config HTTPS tunnel for phones on ANY Wi-Fi or 5G (bypasses venue AP isolation)
# Prefer Cloudflare Quick Tunnel (stable, non-rotating, zero timeout), fallback to localhost.run
if command -v cloudflared >/dev/null 2>&1; then
    echo "[JAMMAP] Opening stable Cloudflare HTTPS tunnel (trycloudflare.com)..."
    cloudflared tunnel --no-autoupdate --url http://localhost:8000 > "${TUNNEL_LOG}" 2>&1 &
    TUNNEL_PID=$!
    TUNNEL_REGEX='https://[a-zA-Z0-9.-]+\.trycloudflare\.com'
elif command -v ssh >/dev/null 2>&1; then
    echo "[JAMMAP] cloudflared not found; falling back to localhost.run SSH tunnel..."
    ssh -o StrictHostKeyChecking=no \
        -o UserKnownHostsFile=/dev/null \
        -o ServerAliveInterval=30 \
        -o ConnectTimeout=10 \
        -o ExitOnForwardFailure=yes \
        -R 80:localhost:8000 \
        nokey@localhost.run > "${TUNNEL_LOG}" 2>&1 &
    TUNNEL_PID=$!
    TUNNEL_REGEX='https://[a-zA-Z0-9.-]+\.lhr\.life'
fi

if [[ -n "${TUNNEL_PID}" ]]; then
    (
        LAST_URL=""
        while kill -0 "${TUNNEL_PID}" 2>/dev/null; do
            if [[ -f "${TUNNEL_LOG}" ]]; then
                URL="$(grep -Eo "${TUNNEL_REGEX}" "${TUNNEL_LOG}" 2>/dev/null | tail -n 1 || true)"
                if [[ -n "${URL}" && "${URL}" != "${LAST_URL}" ]]; then
                    LAST_URL="${URL}"
                    echo "${URL}" > "${PUBLIC_URL_FILE}"
                    echo ""
                    echo "========================================================================"
                    echo "  [PHONE QR READY — WORKS ON ANY 5G / VENUE WI-FI + LIVE GPS]"
                    echo "  Public HTTPS Dashboard : ${URL}"
                    echo "  Public HTTPS /sensor   : ${URL}/sensor"
                    echo "  (Connect Phone QR modal now auto-fills this URL automatically!)"
                    echo "========================================================================"
                    echo ""
                fi
            fi
            sleep 1
        done
    ) &
    WATCHER_PID=$!
fi

# Keep running as long as Backend and Frontend are alive (tunnel is optional fallback)
while kill -0 "${BACKEND_PID}" 2>/dev/null && kill -0 "${FRONTEND_PID}" 2>/dev/null; do
    sleep 1
done

echo "[JAMMAP] A core service exited; stopping remaining services..."
cleanup
