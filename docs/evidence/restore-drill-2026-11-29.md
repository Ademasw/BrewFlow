# Restore drill 2026-11-29T16:36:14Z

Source `brewflow` on 127.0.0.1:55432 (PostgreSQL 18.0); target `brewflow_restore_20261129t163609z` (dropped after the comparison).
Command: `BACKUP_PASSPHRASE=*** bash scripts/restore-drill.sh brewflow`.

| Step | Measured |
|---|---|
| Encrypted backup (pg_dump -Fc + AES-256) | 806 ms, 75568 bytes |
| Restore into a new database (decrypt + pg_restore) | 1078 ms |
| Newest order in the backup | 2026-11-29 21:36:02.147171+05 |

RTO measured here is the restore time above on this machine; RPO with one daily backup is up to 24 hours of orders
(the cafe's KKM receipts cover that gap, section 8). Both numbers must be measured again on the real host.

| Check | Result | Source value |
|---|---|---|
| row counts | match | `audit_event=117 category=3 idempotency_record=26 menu_item=9 modifier_option=9 order_correction=2 order_line=33 order_line_modifier=12 order_quote=27 orders=26 ` |
| order snapshot sums | match | `5776.25 / lines 5776.25` |
| shift tender totals | match | `a351cafe-ae70-4103-a9b6-33911d22f15b:TRAINING=5776.25` |
| exception rows | match | `0 exceptions, 0 EXCEPTION orders` |
| flyway history | match | `1:253506522 2:644387232 3:-161823719 4:-1211712901` |
| append-only triggers | match | `5` |
| append-only on restored copy | match | delete on payment_record refused |

Mismatches: 0.
