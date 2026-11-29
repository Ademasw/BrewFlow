#!/usr/bin/env bash
# Alert check (BF-S5-06, BF-S6-03), run every minute from cron or a systemd timer. Prints one ALERT line per problem
# and exits 1; exits 0 when all is well. Set ALERT_WEBHOOK to POST the alert text to the owner's chat.
#   BREWFLOW_URL=https://cafe.example BACKUP_DIR=/var/backups/brewflow bash scripts/healthcheck.sh
# Thresholds: readiness must answer 200 within 5 s (two missed checks = the cafe should already be on KKM + paper);
# the newest backup must be under 26 hours old (daily schedule plus slack).
set -uo pipefail
URL="${BREWFLOW_URL:-http://127.0.0.1:8080}"
alerts=()

code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' "$URL/actuator/health/readiness")
[ "$code" = "200" ] || alerts+=("readiness $code at $URL: orders cannot be recorded, use the KKM and paper tickets")

if [ -n "${BACKUP_DIR:-}" ]; then
  newest=$(find "$BACKUP_DIR" -name '*.dump.enc' -mmin -$((26 * 60)) 2>/dev/null | head -1)
  [ -n "$newest" ] || alerts+=("no backup newer than 26 hours in $BACKUP_DIR")
fi

if [ ${#alerts[@]} -eq 0 ]; then
  echo "ok"
  exit 0
fi
for a in "${alerts[@]}"; do
  echo "ALERT $(date -u +%Y-%m-%dT%H:%M:%SZ) $a"
  if [ -n "${ALERT_WEBHOOK:-}" ]; then
    curl -s -m 5 -X POST -H 'Content-Type: application/json' --data "{\"text\":\"BrewFlow: $a\"}" "$ALERT_WEBHOOK" >/dev/null || true
  fi
done
exit 1
