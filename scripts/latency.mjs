// BF-S3-06 / BF-S5-06: latency log for N orders against a running TRAINING backend.
// For each order: quote round trip, submit round trip, and the time until the KDS stream announces it.
// Raw timestamps go to a CSV; the summary prints p50/p95/max. Numbers are measurements on this machine and
// network, not a pass against the section 8 candidates (1.5 s quote/submit, 2 s KDS).
//   node scripts/latency.mjs [count=20] [out=docs/evidence/latency-<date>.csv]
// Credentials come from scripts/demo.env (run demo-seed.mjs first; a shift must be open).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL("./demo.env", import.meta.url)), "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const base = process.env.BREWFLOW_URL ?? env.BREWFLOW_URL;
const count = Number(process.argv[2] ?? 20);
const out = process.argv[3] ?? `docs/evidence/latency-${new Date().toISOString().slice(0, 10)}.csv`;

class Client {
  cookie = "";
  csrf = null;

  async call(method, path, body, extra = {}) {
    const headers = { Accept: "application/json", ...extra };
    if (method !== "GET") {
      if (!this.csrf) this.csrf = await this.call("GET", "/auth/csrf");
      headers[this.csrf.headerName] = this.csrf.token;
    }
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${base}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) if (c.startsWith("BFSESSION=")) this.cookie = c.split(";")[0];
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
    return text ? JSON.parse(text) : undefined;
  }

  async login(login, credential) {
    const me = await this.call("POST", "/auth/login", { login, credential });
    this.csrf = me.csrf;
  }
}

const cashier = new Client();
await cashier.login(env.DEMO_CASHIER_LOGIN, env.DEMO_CASHIER_PIN);
const barista = new Client();
await barista.login(env.DEMO_BARISTA_LOGIN, env.DEMO_BARISTA_PIN);

// first available item; required groups get their first option
const menu = await cashier.call("GET", "/menu");
const item = menu.categories.flatMap((c) => c.items).find((i) => i.available);
const optionIds = item.modifierGroups.filter((g) => g.minSelected > 0).flatMap((g) => g.options.slice(0, g.minSelected).map((o) => o.id));

// KDS stream: record when each orderId is first announced
const seen = new Map();
const stream = await fetch(`${base}/api/v1/kds/stream`, { headers: { Accept: "text/event-stream", Cookie: barista.cookie } });
if (!stream.ok) throw new Error(`stream -> ${stream.status}`);
const reader = stream.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
(async () => {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = block.split("\n").find((l) => l.startsWith("data:"));
      if (data) {
        const { orderId } = JSON.parse(data.slice(5));
        if (!seen.has(orderId)) seen.set(orderId, performance.now());
      }
    }
  }
})();

const rows = [];
for (let n = 0; n < count; n++) {
  const t0 = performance.now();
  const quote = await cashier.call("POST", "/orders/quotes", { lines: [{ menuItemId: item.id, quantity: 1, optionIds }] });
  const t1 = performance.now();
  const order = await cashier.call(
    "POST",
    "/orders",
    { quoteId: quote.quoteId, paymentMethod: "TRAINING", externalReference: null, confirmedExternalAction: true },
    { "Idempotency-Key": randomUUID() },
  );
  const t2 = performance.now();
  const deadline = t2 + 10_000;
  while (!seen.has(order.id) && performance.now() < deadline) await new Promise((r) => setTimeout(r, 5));
  const t3 = seen.get(order.id);
  rows.push({
    n: n + 1,
    orderId: order.id,
    humanNo: order.humanNo,
    startedAt: new Date(performance.timeOrigin + t0).toISOString(),
    quoteMs: t1 - t0,
    submitMs: t2 - t1,
    kdsMs: t3 === undefined ? null : t3 - t1,
  });
}
await reader.cancel();

mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  "n,orderId,humanNo,startedAt,quoteMs,submitMs,kdsVisibleAfterSubmitStartMs\n" +
    rows.map((r) => [r.n, r.orderId, r.humanNo, r.startedAt, r.quoteMs.toFixed(1), r.submitMs.toFixed(1), r.kdsMs?.toFixed(1) ?? ""].join(",")).join("\n") +
    "\n",
);

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const line = (name, xs) =>
  console.log(`${name.padEnd(28)} p50 ${pct(xs, 50).toFixed(1)} ms   p95 ${pct(xs, 95).toFixed(1)} ms   max ${Math.max(...xs).toFixed(1)} ms`);
const visible = rows.filter((r) => r.kdsMs !== null);
console.log(`${rows.length} orders, ${visible.length}/${rows.length} seen on the KDS stream; raw log: ${out}`);
line("quote", rows.map((r) => r.quoteMs));
line("submit", rows.map((r) => r.submitMs));
if (visible.length) line("KDS visible (from submit)", visible.map((r) => r.kdsMs));
if (visible.length !== rows.length) process.exitCode = 1;
