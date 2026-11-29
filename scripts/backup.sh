#!/usr/bin/env bash
# Daily encrypted backup (section 8). Run from cron or a systemd timer on the database host:
#   BACKUP_PASSPHRASE_FILE=/etc/brewflow/backup.pass BACKUP_DIR=/var/backups/brewflow bash scripts/backup.sh
# Keeps BACKUP_KEEP_DAYS (default 14) days. The passphrase lives outside the backup directory and off this host's
# backup copies; without it a backup cannot be restored, so store it with the owner as well.
set -euo pipefail
: "${BACKUP_DIR:?BACKUP_DIR is required}"
: "${BACKUP_PASSPHRASE_FILE:?BACKUP_PASSPHRASE_FILE is required}"
DB="${BREWFLOW_DB_NAME:-brewflow}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
[ -r "$BACKUP_PASSPHRASE_FILE" ] || { echo "backup: cannot read $BACKUP_PASSPHRASE_FILE" >&2; exit 2; }

mkdir -p "$BACKUP_DIR"
umask 077
out="$BACKUP_DIR/$DB-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
pg_dump -d "$DB" -Fc | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$BACKUP_PASSPHRASE_FILE" -out "$out.part"
mv "$out.part" "$out"
find "$BACKUP_DIR" -name "$DB-*.dump.enc" -mtime +"$KEEP" -delete
echo "backup: $out ($(wc -c < "$out") bytes)"
