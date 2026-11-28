#!/usr/bin/env bash
set -euo pipefail

SERVER_URL="${JAMMAP_SERVER:-http://localhost:8000}"
SERVER_URL="${SERVER_URL%/}"
UPLOAD_ENDPOINT="${SERVER_URL}/api/upload-gnsslogger"

if ! command -v adb >/dev/null 2>&1; then
    echo "[ERROR] 'adb' is not installed or not in PATH." >&2
    echo "        Install via Homebrew: brew install android-platform-tools" >&2
    exit 1
fi

if ! command -v curl >/dev/null 2>&1; then
    echo "[ERROR] 'curl' is required but not found in PATH." >&2
    exit 1
fi

echo "[JAMMAP] Checking connected Android devices via ADB..."
ADB_OUTPUT="$(adb devices | tail -n +2 | sed '/^[[:space:]]*$/d')"

if [[ -z "${ADB_OUTPUT}" ]]; then
    echo "[ERROR] No Android device detected via ADB." >&2
    echo "        1. Connect your Android phone over USB." >&2
    echo "        2. Enable Developer Options -> USB Debugging." >&2
    echo "        3. Accept the 'Allow USB debugging' prompt on the phone." >&2
    exit 1
fi

if echo "${ADB_OUTPUT}" | grep -q "unauthorized"; then
    echo "[ERROR] Android device is 'unauthorized'. Unlock the phone and tap 'Allow USB debugging'." >&2
    exit 1
fi

DEVICE_SERIAL="$(echo "${ADB_OUTPUT}" | awk '$2 == "device" { print $1; exit }')"
if [[ -z "${DEVICE_SERIAL}" ]]; then
    echo "[ERROR] No ready Android device found. Current 'adb devices' output:" >&2
    echo "${ADB_OUTPUT}" >&2
    exit 1
fi

echo "[JAMMAP] Connected device: ${DEVICE_SERIAL}"
echo "[JAMMAP] Searching phone for newest Google GNSSLogger log..."

SEARCH_DIRS=(
    "/sdcard/Android/data/com.google.android.apps.location.gps.gnsslogger/files/gnss_log"
    "/sdcard/Android/data/com.google.android.apps.location.gps.gnsslogger/files"
    "/sdcard/Download"
)

NEWEST_REMOTE_FILE=""
NEWEST_MTIME=0

for dir in "${SEARCH_DIRS[@]}"; do
    # List matching gnss_log_*.txt or *.csv sorted by mtime (newest first)
    CANDIDATE="$(adb -s "${DEVICE_SERIAL}" shell "ls -1t \"${dir}\"/gnss_log_*.txt \"${dir}\"/*.csv 2>/dev/null | head -n 1" | tr -d '\r' || true)"
    if [[ -n "${CANDIDATE}" ]]; then
        MTIME="$(adb -s "${DEVICE_SERIAL}" shell "stat -c %Y \"${CANDIDATE}\" 2>/dev/null || echo 1" | tr -d '\r' || true)"
        if [[ "${MTIME}" =~ ^[0-9]+$ ]] && [[ "${MTIME}" -ge "${NEWEST_MTIME}" ]]; then
            NEWEST_MTIME="${MTIME}"
            NEWEST_REMOTE_FILE="${CANDIDATE}"
        fi
    fi
done

if [[ -z "${NEWEST_REMOTE_FILE}" ]]; then
    echo "[ERROR] No GNSSLogger log (gnss_log_*.txt or *.csv) found on device ${DEVICE_SERIAL}." >&2
    echo "        Checked:" >&2
    for dir in "${SEARCH_DIRS[@]}"; do
        echo "          - ${dir}" >&2
    done
    echo "        Open Google GNSSLogger -> enable Measurements + Location -> Start Log -> Stop Log." >&2
    exit 1
fi

BASENAME="$(basename "${NEWEST_REMOTE_FILE}")"
LOCAL_FILE="/tmp/${BASENAME}"

echo "[JAMMAP] Pulling newest log: ${NEWEST_REMOTE_FILE}"
adb -s "${DEVICE_SERIAL}" pull "${NEWEST_REMOTE_FILE}" "${LOCAL_FILE}"

echo "[JAMMAP] Uploading ${LOCAL_FILE} -> ${UPLOAD_ENDPOINT}"
HTTP_RESPONSE_FILE="$(mktemp /tmp/jammap_upload_resp.XXXXXX)"
trap 'rm -f "${HTTP_RESPONSE_FILE}"' EXIT

HTTP_CODE="$(curl -sS -o "${HTTP_RESPONSE_FILE}" -w "%{http_code}" -F "file=@${LOCAL_FILE}" "${UPLOAD_ENDPOINT}")"

if [[ "${HTTP_CODE}" -lt 200 || "${HTTP_CODE}" -ge 300 ]]; then
    echo "[ERROR] Upload failed with HTTP ${HTTP_CODE} from ${UPLOAD_ENDPOINT}" >&2
    cat "${HTTP_RESPONSE_FILE}" >&2
    echo "" >&2
    exit 1
fi

echo ""
echo "========================================================================"
echo "  JAMMAP // GNSSLOGGER INGESTION SUMMARY"
echo "========================================================================"
echo "  Source File : ${LOCAL_FILE}"
echo "  Endpoint    : ${UPLOAD_ENDPOINT} (HTTP ${HTTP_CODE})"
echo "------------------------------------------------------------------------"

if command -v python3 >/dev/null 2>&1; then
    python3 - "${HTTP_RESPONSE_FILE}" <<'PYEOF'
import json, sys

with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)

epochs = data.get("epochs_ingested", len(data.get("records", [])))
summary = data.get("summary", {})
records = data.get("records", [])

print(f"  Epochs Ingested : {epochs}")
if isinstance(summary, dict) and summary:
    for k, v in summary.items():
        print(f"  {k:<16}: {v}")

if records:
    counts = {}
    for rec in records:
        cls = rec.get("classification", "unknown")
        counts[cls] = counts.get(cls, 0) + 1
    breakdown = ", ".join(f"{k}={v}" for k, v in sorted(counts.items()))
    print(f"  Classifications : {breakdown}")
    last = records[-1]
    print(
        f"  Latest Epoch    : class={last.get('classification')} "
        f"cn0={last.get('mean_cn0_dbhz')} dB-Hz "
        f"agc_delta={last.get('agc_delta_db')} dB "
        f"sats={last.get('satellites_used')}"
    )
PYEOF
else
    cat "${HTTP_RESPONSE_FILE}"
    echo ""
fi

echo "========================================================================"
