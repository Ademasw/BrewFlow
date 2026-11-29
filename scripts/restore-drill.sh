#!/usr/bin/env bash
# BF-S5-04 / BF-S6-03 restore drill: encrypted dump of the source database, restore into a NEW database, then
# compare row counts, order snapshot sums, shift tender totals, exception rows and the Flyway history.
# Writes a dated report with the measured backup and restore times. RPO/RTO are what this run measured on this
# machine; a drill on the real host has to be run there.
#
#   BACKUP_PASSPHRASE=... bash scripts/restore-drill.sh [source_db=brewflow]
#
# Refuses: a target that already exists (a restore never overwrites), a target equal to the source, a missing
# passphrase, and DEPLOYMENT_TIER=production unless RESTORE_INTO_PRODUCTION_HOST=yes is set on purpose.
# Set KEEP_RESTORED=1 to keep the restored database for inspection.
set -euo pipefail

PG_BIN="${PG_BIN:-/c/Program Files/PostgreSQL/18/bin}"
[ -x "$PG_BIN/psql" ] || [ -x "$PG_BIN/psql.exe" ] || PG_BIN="$(dirname "$(command -v psql)")"
export PGHOST="${PGHOST:-127.0.0.1}" PGPORT="${PGPORT:-55432}" PGUSER="${PGUSER:-postgres}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SOURCE="${1:-brewflow}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="${SOURCE}_restore_${STAMP,,}"
WORK="$(mktemp -d)"
REPORT="$ROOT/docs/evidence/restore-drill-$(date -u +%Y-%m-%d).md"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "restore-drill: $*" >&2; exit 2; }
[ -n "${BACKUP_PASSPHRASE:-}" ] || fail "BACKUP_PASSPHRASE is required: backups are stored encrypted"
[ "$TARGET" != "$SOURCE" ] || fail "target equals source"
if [ "${DEPLOYMENT_TIER:-local}" = "production" ] && [ "${RESTORE_INTO_PRODUCTION_HOST:-}" != "yes" ]; then
  fail "DEPLOYMENT_TIER=production: run the drill on a separate host, or set RESTORE_INTO_PRODUCTION_HOST=yes"
fi
psql() { "$PG_BIN/psql" -X -v ON_ERROR_STOP=1 -qtA "$@"; }
exists() { psql -d postgres -c "select 1 from pg_database where datname = '$1'" | grep -q 1; }
exists "$SOURCE" || fail "source database $SOURCE does not exist"
exists "$TARGET" && fail "target $TARGET already exists; a restore never overwrites"

now_ms() { date +%s%3N; }

# 1. backup: custom-format dump, encrypted at rest (AES-256, PBKDF2)
last_order_before="$(psql -d "$SOURCE" -c "select coalesce(max(placed_at)::text, 'none') from orders")"
t0=$(now_ms)
"$PG_BIN/pg_dump" -d "$SOURCE" -Fc -f "$WORK/plain.dump"
openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -in "$WORK/plain.dump" -out "$WORK/brewflow.dump.enc"
rm -f "$WORK/plain.dump"
t1=$(now_ms)
dump_bytes=$(wc -c < "$WORK/brewflow.dump.enc")

# 2. restore into a new database from the encrypted file only
t2=$(now_ms)
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$WORK/brewflow.dump.enc" -out "$WORK/restored.dump"
"$PG_BIN/createdb" "$TARGET"
"$PG_BIN/pg_restore" -d "$TARGET" --no-owner --exit-on-error "$WORK/restored.dump"
rm -f "$WORK/restored.dump"
t3=$(now_ms)

# 3. compare: the same queries on both sides must give the same text
CHECKS=(
  "row counts|select string_agg(t || '=' || n, ' ' order by t) from (
     select 'staff_user' t, count(*) n from staff_user union all select 'category', count(*) from category
     union all select 'menu_item', count(*) from menu_item union all select 'modifier_option', count(*) from modifier_option
     union all select 'order_quote', count(*) from order_quote union all select 'orders', count(*) from orders
     union all select 'order_line', count(*) from order_line union all select 'order_line_modifier', count(*) from order_line_modifier
     union all select 'payment_record', count(*) from payment_record union all select 'order_correction', count(*) from order_correction
     union all select 'idempotency_record', count(*) from idempotency_record union all select 'audit_event', count(*) from audit_event
     union all select 'shift', count(*) from shift) x"
  "order snapshot sums|select coalesce(sum(total), 0) || ' / lines ' || (select coalesce(sum(line_total), 0) from order_line) from orders"
  "shift tender totals|select coalesce(string_agg(s, ' ' order by s), 'none') from (
     select o.shift_id || ':' || p.method || '=' || sum(p.amount) s from payment_record p join orders o on o.id = p.order_id
     group by o.shift_id, p.method) x"
  "exception rows|select (select count(*) from external_action_exception) || ' exceptions, '
     || (select count(*) from orders where record_status = 'EXCEPTION') || ' EXCEPTION orders'"
  "flyway history|select string_agg(version || ':' || checksum, ' ' order by installed_rank) from flyway_schema_history"
  "append-only triggers|select count(*) from pg_trigger where not tgisinternal and tgname like '%immutable%'"
)
mismatches=0
table=""
for check in "${CHECKS[@]}"; do
  name="${check%%|*}"; query="${check#*|}"
  a="$(psql -d "$SOURCE" -c "$query")"; b="$(psql -d "$TARGET" -c "$query")"
  if [ "$a" = "$b" ]; then verdict="match"; else verdict="**MISMATCH**"; mismatches=$((mismatches + 1)); fi
  table+="| $name | $verdict | \`${a:0:160}\` |"$'\n'
done

# the restored copy must still refuse edits to money rows
if psql -d "$TARGET" -c "update payment_record set amount = amount where false; delete from payment_record where id = (select id from payment_record limit 1)" 2>/dev/null \
   && [ "$(psql -d "$TARGET" -c 'select count(*) from payment_record')" != "$(psql -d "$SOURCE" -c 'select count(*) from payment_record')" ]; then
  table+="| append-only on restored copy | **MISMATCH** | delete was allowed |"$'\n'; mismatches=$((mismatches + 1))
else
  table+="| append-only on restored copy | match | delete on payment_record refused |"$'\n'
fi

if [ "${KEEP_RESTORED:-}" != "1" ]; then
  "$PG_BIN/dropdb" "$TARGET"
  kept="dropped after the comparison"
else
  kept="kept for inspection"
fi

mkdir -p "$(dirname "$REPORT")"
cat > "$REPORT" <<EOF
# Restore drill $(date -u +%Y-%m-%dT%H:%M:%SZ)

Source \`$SOURCE\` on $PGHOST:$PGPORT (PostgreSQL $(psql -d postgres -c 'show server_version')); target \`$TARGET\` ($kept).
Command: \`BACKUP_PASSPHRASE=*** bash scripts/restore-drill.sh $SOURCE\`.

| Step | Measured |
|---|---|
| Encrypted backup (pg_dump -Fc + AES-256) | $((t1 - t0)) ms, $dump_bytes bytes |
| Restore into a new database (decrypt + pg_restore) | $((t3 - t2)) ms |
| Newest order in the backup | $last_order_before |

RTO measured here is the restore time above on this machine; RPO with one daily backup is up to 24 hours of orders
(the cafe's KKM receipts cover that gap, section 8). Both numbers must be measured again on the real host.

| Check | Result | Source value |
|---|---|---|
$table
Mismatches: $mismatches.
EOF
echo "report: $REPORT"
[ "$mismatches" -eq 0 ] || { echo "restore-drill: $mismatches mismatch(es)" >&2; exit 1; }
echo "restore drill passed"
