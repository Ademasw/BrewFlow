# Evidence — 2026-11-29 (section 13: command, commit, result)

Machine: Windows 11, Temurin 21.0.11, PostgreSQL 18.0 local cluster (`scripts/dev-db.sh`), Node 22.19.0.
CI: GitHub Actions on ubuntu-latest with a `postgres:18` service, Node 24 (`.github/workflows/ci.yml`).
Mode: `APP_MODE=TRAINING`, except `LiveModeMoneyTest`, which runs `LIVE` with a test-only SOP id.
Fiscal choice DEC-03 is **OPEN**: nothing here approves live sales.

## Results

| Command | Result |
|---|---|
| `cd backend && ./mvnw package` | BUILD SUCCESS, **79 tests**, 0 failures, 0 skipped |
| `cd web && npm test` (Vitest) | **17 tests** passed |
| `cd web && npm run e2e` (Playwright, Galaxy Tab S4 viewport) | **13 tests** passed |
| `cd web && npm run lint && npx tsc --noEmit && npm run build` | passed, Next.js 16.4.6, `npm audit --omit=dev`: 0 vulnerabilities |
| `node scripts/latency.mjs 20` | 20/20 orders on the KDS stream, raw log [latency-2026-11-29.csv](evidence/latency-2026-11-29.csv) |
| `BACKUP_PASSPHRASE=*** bash scripts/restore-drill.sh` | 0 mismatches, report [restore-drill-2026-11-29.md](evidence/restore-drill-2026-11-29.md) |
| `bash scripts/healthcheck.sh` with the backend stopped | fired: `ALERT … readiness 000 … use the KKM and paper tickets`, exit 1 |

### Backend tests

| Class | Tests | Covers |
|---|---|---|
| AppModeTest | 6 | section 3 fail-closed startup; T016; bootstrap-admin command context |
| BootstrapAdminTest | 4 | T041 |
| AuthAndStaffTest | 21 | BF-S1-03, BF-S1-06, T042; per-address, per-device and proxied-address throttles; forged role ignored; `Cache-Control: no-store` |
| MigrationTest | 4 | BF-S1-02: clean migrate twice, FK refuses orphans, edited applied migration refused, DB down fails cleanly |
| OutageTest | 1 | DB outage: readiness 503 DOWN, liveness 200, API 503 `TEMPORARILY_UNAVAILABLE` without internals, recovery without restart |
| DatabaseUnavailableTest | 2 | lost connection under any wrapper (commit, rollback, pool) is 503; data errors are not |
| QuoteAndOrderTest | 18 | BF-S2-01..07, 20 fixtures, 20 parallel same-key posts → 1 order |
| KitchenTest | 9 | BF-S3-01..05, T021, 50 SSE cycles leave no emitter |
| LiveModeMoneyTest | 11 | T028, T025, T043, T011, T044, T016, admin day list |
| OpenApiDocsTest | 3 | Swagger served, docs do not open the API |

### Playwright (BF-S1-04, BF-S2-06, BF-S3-07, BF-S5-03)

`e2e/prepare.mjs` creates a fresh `brewflow_e2e`, runs the real `bootstrap-admin`, and generates random per-run
credentials (not committed); the global setup builds the cafe through the public API only.

- smoke: wrong PIN refused; each role is kept to its screen; no PIN, CSRF token, session or device id readable from
  web storage or script; sign-out then back/reopen shows no data; long labels fit a tablet.
- order: attest flow says "recorded by staff, not verified"; **response lost after commit** → same order id, one
  key, one order; **refresh before the answer** → same key on repeat; double tap → one order; expired quote stops,
  shows the quote code, offers no new quote, creates nothing.
- kitchen: POS → KDS over SSE without reload, no money on the ticket, NEW → PREPARING → READY → CLEARED, READY
  survives reload; **network drop** → board resnapshots and shows the order placed meanwhile; sign-out → 401.

### Latency (BF-S3-06) — localhost, not a site network

| | p50 | p95 | max |
|---|---|---|---|
| quote | 12.8 ms | 16.0 ms | 62.9 ms |
| submit | 18.6 ms | 25.4 ms | 82.0 ms |
| KDS event after submit start | 16.8 ms | 21.0 ms | 70.1 ms |

Backend and client on one machine: this is the server's own cost, not the pilot Wi-Fi the section 8 targets mean.

## Defects found and fixed in this round

1. **KDS stayed silent after a quiet network drop.** The heartbeat was an SSE comment, invisible to the page, so a
   dead stream was never noticed. Now the heartbeat is an event; the board reopens the stream after 60 s of silence
   or when the network returns, and reloads the snapshot (found by the Playwright network-drop test).
2. **Database outage returned 500 "Unexpected error"** instead of 503 "use the KKM and a paper ticket" whenever the
   failure surfaced as a transaction begin, commit or rollback error (found by OutageTest).
3. **Behind a proxy every client had the address 127.0.0.1**, so the per-address login throttle would have locked
   the whole cafe at once. Tomcat now reads `X-Forwarded-For` from local proxies only.
4. Proxy error pages (HTML 502/504) made the web client throw a JSON parse error; now an `ApiError` with the status.
5. Next.js 16.4.3 had published advisories; updated to 16.4.6.

## Spec coverage by ticket (section 10)

✅ done and observed · 🟡 the engineering part is done, the rest needs the owner, staff or a real host · ❌ not done

| Sprint | Tickets |
|---|---|
| S1 | ✅ 01 CI green on GitHub · ✅ 02 · ✅ 03 · ✅ 04 · ✅ 05 (fixtures marked unvalidated) · ✅ 06 · 🟡 07 (no peer review by a second developer) |
| S2 | ✅ 01–07 |
| S3 | ✅ 01–05 · 🟡 06 (raw log on localhost, not the site network) · ✅ 07 |
| S4 | ✅ 01–06 · ❌ 07 (20-order walkthrough with signed owner notes) |
| S5 | ✅ 01 (PostgreSQL 18 service instead of Testcontainers) · ✅ 02 · ✅ 03 · ✅ 04 (local drill) · 🟡 05 (tablet viewport, RU/EN; no staff device pass) · 🟡 06 (measurement and a fired alert; no peak load) · ❌ 07 (UAT and fiscal gate) |
| S6 | 🟡 01 (configs; no host quote) · 🟡 02 (runbook; not rehearsed on staging) · 🟡 03 (alerts and drill script; no second drill on a host) · ❌ 04 (real menu and staff) · 🟡 05 (LIVE without SOP refuses to boot; no rush dry run) · ❌ 06 · ❌ 07 |

Count: 30 ✅, 8 🟡, 4 ❌ of 42. Every 🟡 and ❌ left is work for the owner, staff or a production host, not code.

## Not run, not claimed

Owner walkthrough (S4-07), staff device pass (S5-05), UAT and fiscal gate (S5-07), host quote and staging rehearsal
(S6-01/02), pilot (S6-04…07). The restore drill and latency log were run on this machine only.
