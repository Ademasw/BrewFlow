import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// BF-S1-04, BF-S2-06, BF-S3-07: tablet-sized browser against the real backend and PostgreSQL 18.
// `npm run e2e` runs e2e/prepare.mjs first (fresh database, bootstrap-admin, random per-run credentials).
const creds = JSON.parse(readFileSync(join(__dirname, "e2e/.run/creds.json"), "utf8"));
const WEB = "http://127.0.0.1:3100";
const BACKEND = "http://127.0.0.1:8080";

export default defineConfig({
  testDir: "./e2e",
  // tests share one cafe (one open shift, one order counter): run them one after another
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  globalSetup: "./e2e/global-setup.ts",
  use: {
    ...devices["Galaxy Tab S4"],
    baseURL: WEB,
    locale: "ru-RU",
    timezoneId: "Asia/Bishkek",
    trace: "retain-on-failure",
    actionTimeout: 15_000,
  },
  webServer: [
    {
      command: [
        "java -jar ../backend/target/brewflow-backend-0.3.2-SNAPSHOT.jar",
        "--brewflow.app-mode=TRAINING",
        "--server.servlet.session.cookie.secure=false",
        `--spring.datasource.url=${creds.dbUrl}`,
        // short TTL so the expiry path runs inside a test; production keeps PT10M
        "--brewflow.quote-ttl=PT30S",
        "--logging.level.brewflow.access=WARN",
      ].join(" "),
      url: `${BACKEND}/actuator/health/readiness`,
      timeout: 120_000,
      reuseExistingServer: false,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: "npx next start -p 3100 -H 127.0.0.1",
      url: `${WEB}/login`,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
