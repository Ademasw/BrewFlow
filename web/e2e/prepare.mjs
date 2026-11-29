// Fresh database for one Playwright run: drop and create brewflow_e2e, create the first admin with the real
// bootstrap-admin command, and write random per-run credentials to e2e/.run/creds.json (git-ignored).
// Nothing here is a default or committed credential (ADR-014).
//   node e2e/prepare.mjs     (needs a built backend jar, psql and a running PostgreSQL 18)
import { execFileSync } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const jar = join(here, "../../backend/target/brewflow-backend-0.3.2-SNAPSHOT.jar");
if (!existsSync(jar)) throw new Error(`build the backend first: ${jar}`);

const host = process.env.E2E_DB_HOST ?? "127.0.0.1";
const port = process.env.E2E_DB_PORT ?? "55432";
const user = process.env.BREWFLOW_DB_USER ?? "postgres";
const psql = process.env.PSQL ?? (process.platform === "win32" ? "C:/Program Files/PostgreSQL/18/bin/psql.exe" : "psql");
const sql = (statement) =>
  execFileSync(psql, ["-h", host, "-p", port, "-U", user, "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qc", statement], {
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, PGPASSWORD: process.env.BREWFLOW_DB_PASSWORD ?? "" },
  });
sql("drop database if exists brewflow_e2e with (force)");
sql("create database brewflow_e2e");
const dbUrl = `jdbc:postgresql://${host}:${port}/brewflow_e2e`;

const pin = () => String(randomInt(100000, 1000000));
const creds = {
  dbUrl,
  admin: { login: "e2e-owner", bootstrap: randomBytes(12).toString("base64url"), final: randomBytes(12).toString("base64url") },
  cashier: { login: "e2e-cashier", temp: pin(), final: pin() },
  barista: { login: "e2e-barista", temp: pin(), final: pin() },
};

// the bootstrap password file must be readable by its owner only (section 2.1)
const file = join(tmpdir(), `bf-e2e-${process.pid}.txt`);
writeFileSync(file, creds.admin.bootstrap, { mode: 0o600 });
try {
  if (process.platform === "win32") {
    execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${process.env.USERNAME}:R`], { stdio: "ignore" });
  }
  execFileSync("java", ["-jar", jar, "bootstrap-admin"], {
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      APP_MODE: "TRAINING",
      BREWFLOW_DB_URL: dbUrl,
      BOOTSTRAP_ADMIN_LOGIN: creds.admin.login,
      BOOTSTRAP_ADMIN_PASSWORD_FILE: file,
    },
  });
} finally {
  if (process.platform === "win32") {
    execFileSync("icacls", [file, "/grant:r", `${process.env.USERNAME}:F`], { stdio: "ignore" });
  }
  rmSync(file, { force: true });
}

mkdirSync(join(here, ".run"), { recursive: true });
writeFileSync(join(here, ".run/creds.json"), JSON.stringify(creds, null, 2));
console.log("e2e database ready");
