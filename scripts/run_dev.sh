#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

BACKEND_DIR="${ROOT_DIR}/backend"
FRONTEND_DIR="${ROOT_DIR}/frontend"
UVICORN_BIN="${BACKEND_DIR}/.venv/bin/uvicorn"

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
    echo "        Create it first, e.g.: python3 -m venv backend/.venv && backend/.venv/bin/pip install -r backend/requirements.txt" >&2
    exit 1
fi

if [[ ! -d "${FRONTEND_DIR}" ]]; then
    echo "[ERROR] Frontend directory not found at: ${FRONTEND_DIR}" >&2
    exit 1
fi

BACKEND_PID=""
FRONTEND_PID=""
CLEANED_UP=0

cleanup() {
    if [[ "${CLEANED_UP}" -eq 1 ]]; then
        return
    fi
    CLEANED_UP=1
    echo ""
    echo "[JAMMAP] Shutting down C2 Backend and Tactical Frontend..."
    if [[ -n "${FRONTEND_PID}" ]] && kill -0 "${FRONTEND_PID}" 2>/dev/null; then
        kill -TERM "${FRONTEND_PID}" 2>/dev/null || true
    fi
    if [[ -n "${BACKEND_PID}" ]] && kill -0 "${BACKEND_PID}" 2>/dev/null; then
        kill -TERM "${BACKEND_PID}" 2>/dev/null || true
    fi
    wait "${FRONTEND_PID}" 2>/dev/null || true
    wait "${BACKEND_PID}" 2>/dev/null || true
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
echo "  Android Raw App URL  : http://${LAN_IP}:8000"
echo "  GNSSLogger Pull Cmd  : ./scripts/pull_android_gnss.sh"
echo "========================================================================"
echo ""

echo "[JAMMAP] Launching FastAPI C2 Backend on 0.0.0.0:8000..."
(
    cd "${BACKEND_DIR}"
    exec "${UVICORN_BIN}" app.main:app --host 0.0.0.0 --port 8000 --reload
) &
BACKEND_PID=$!

echo "[JAMMAP] Launching Vite Tactical Frontend on 0.0.0.0:5173..."
npm --prefix "${FRONTEND_DIR}" run dev -- --host 0.0.0.0 --port 5173 &
FRONTEND_PID=$!

# Wait until either child exits (macOS ships Bash 3.2, so avoid `wait -n`)
while kill -0 "${BACKEND_PID}" 2>/dev/null && kill -0 "${FRONTEND_PID}" 2>/dev/null; do
    sleep 1
done

echo "[JAMMAP] A child process exited; stopping remaining services..."
cleanup
