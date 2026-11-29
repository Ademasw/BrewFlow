# Deploy, rollback and alerts (S6 runbook)

Written for one Linux host per cafe. Nothing here has been run on a real host yet: BF-S6-01…07 need the host
quote, the owner and a dated decision. The scripts and configs it uses were run locally (see EVIDENCE.md).

## 1. Host (BF-S6-01) — fill in from the written quote

| Item | Value |
|---|---|
| Provider and region | _from the quote_ |
| PostgreSQL major | 18 (private: listens on 127.0.0.1 or a private network only, never public) |
| Monthly ceiling | _from the quote_ |
| TLS | certificate for the cafe hostname (Let's Encrypt or provider) |
| Backups | daily, encrypted, copied off the host |

## 2. Install

1. Create a `brewflow` system user, `/opt/brewflow`, `/etc/brewflow` (root, 700).
2. PostgreSQL 18: database `brewflow`, role `brewflow` with a generated password; `listen_addresses = 'localhost'`.
3. Copy `backend/target/brewflow-backend-*.jar` to `/opt/brewflow/brewflow-backend.jar`, the built `web/`
   (`.next`, `public`, `package.json`, `node_modules` from `npm ci --omit=dev`) to `/opt/brewflow/web`.
4. `/etc/brewflow/brewflow.env` from [deploy/brewflow.env.example](../deploy/brewflow.env.example), mode 600.
   `APP_MODE=TRAINING` until DEC-03 is signed. `SWAGGER_ENABLED=false`, `COOKIE_SECURE=true`.
5. First admin, once (section 2.1): a password file readable by its owner only (`chmod 600`), then
   `sudo -u brewflow env $(cat /etc/brewflow/brewflow.env) BOOTSTRAP_ADMIN_LOGIN=owner BOOTSTRAP_ADMIN_PASSWORD_FILE=/root/admin.txt java -jar /opt/brewflow/brewflow-backend.jar bootstrap-admin`,
   then delete the file. The owner signs in and must change that password; staff accounts come from `/admin/staff`.
6. systemd: [deploy/brewflow-backend.service](../deploy/brewflow-backend.service),
   [deploy/brewflow-web.service](../deploy/brewflow-web.service); nginx: [deploy/nginx-brewflow.conf](../deploy/nginx-brewflow.conf)
   (TLS, no buffering on the KDS stream, health and Swagger not public).
7. Timers: `scripts/backup.sh` daily, `scripts/healthcheck.sh` every minute with `ALERT_WEBHOOK` set to the owner's chat.

LIVE with `FISCAL_SOP_APPROVED` not `true` refuses to boot (BF-S6-05); that is the intended failure.

## 3. Staging, release and rollback (BF-S6-02)

Staging is the same install on a second host or database, `DEPLOYMENT_TIER=staging`, TRAINING only.

Release:
1. `scripts/backup.sh` right before the release; keep that file.
2. Stop web, then backend. Copy the new jar and web build. Start backend (Flyway migrates on start and refuses an
   edited migration), wait for `/actuator/health/readiness` = 200 on the host, start web.
3. Smoke on a tablet: sign in, one TRAINING order, it appears on the KDS, clear it.

Rollback, by case:
- **Code only, no new migration:** put the previous jar and web build back and restart.
- **A migration ran:** Flyway repair is not a rollback. Prefer a forward fix (a new migration). If the data is
  wrong, restore the pre-release backup into a **new** database (`scripts/restore-drill.sh` shows the steps and
  checks), point `BREWFLOW_DB_URL` at it, start the previous version. Orders taken between the backup and the
  restore are reconciled from KKM receipts (section 8).
- **Half-applied migration:** PostgreSQL runs each migration in a transaction, so the schema is either before or
  after it; Flyway refuses to start on a failed entry. Fix forward, or restore as above. Never edit an applied file.

## 4. Alerts (BF-S5-06, BF-S6-03)

| Alert | Threshold | Why |
|---|---|---|
| Readiness not 200 | one failed check (5 s timeout), every minute | readiness includes the database; staff must switch to KKM + paper |
| No backup | newest backup older than 26 h | daily schedule plus slack |

After the database comes back, readiness returns to 200 and the KDS reopens its stream on its own (it reconnects
after 60 s of silence or when the tablet's network returns, then reloads the open tickets).

## 5. When the app is down (BF-S6-05)

The cafe keeps selling on its KKM with paper tickets; there is no offline queue. When BrewFlow is back, the manager
records each paper sale once through the normal POS flow or **Admin → Recovery** for quotes that expired after the
KKM ran, and never asks for a second fiscal receipt.
