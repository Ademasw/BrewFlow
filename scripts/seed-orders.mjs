// Seeds 24 realistic TRAINING orders into a running BrewFlow server through the public API so
// /admin/reports charts, Dynamic Ad-Hoc Reports, and /kds have live data to display and test.
//   node scripts/seed-orders.mjs
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("./demo.env", import.meta.url));
const env = Object.fromEntries(
  readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);
const base = process.env.BREWFLOW_URL ?? env.BREWFLOW_URL;

class Client {
  cookie = "";
  csrf = null;

  async call(method, path, body, extraHeaders = {}) {
    const headers = { Accept: "application/json", ...extraHeaders };
    if (method !== "GET") {
      if (!this.csrf) this.csrf = await this.call("GET", "/auth/csrf");
      headers[this.csrf.headerName] = this.csrf.token;
    }
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${base}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      if (c.startsWith("BFSESSION=")) this.cookie = c.split(";")[0];
    }
    const text = await res.text();
    const json = text ? JSON.parse(text) : undefined;
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`);
    return json;
  }

  async login(login, credential) {
    const me = await this.call("POST", "/auth/login", { login, credential });
    this.csrf = me.csrf;
    return me;
  }
}

const cashier = new Client();
await cashier.login(env.DEMO_CASHIER_LOGIN, env.DEMO_CASHIER_PIN);
const barista = new Client();
await barista.login(env.DEMO_BARISTA_LOGIN, env.DEMO_BARISTA_PIN);

const catalog = await cashier.call("GET", "/menu");
const items = catalog.categories.flatMap((c) => c.items);
const byTitle = new Map(items.map((i) => [i.title, i]));

function buildLine(title, quantity, optionTitles = []) {
  const item = byTitle.get(title);
  if (!item) throw new Error(`Menu item not found: ${title}`);
  const allOpts = item.modifierGroups.flatMap((g) => g.options);
  const optionIds = optionTitles.map((ot) => {
    const found = allOpts.find((o) => o.title === ot);
    if (!found) throw new Error(`Option '${ot}' not found on '${title}'`);
    return found.id;
  });
  return { menuItemId: item.id, quantity, optionIds };
}

const baskets = [
  [buildLine("Капучино", 1, ["M", "Овсяное"]), buildLine("Круассан", 1)],
  [buildLine("Латте", 2, ["L", "Ваниль"]), buildLine("Чизкейк", 1)],
  [buildLine("Раф", 1, ["M", "Карамель"]), buildLine("Чизкейк", 1)],
  [buildLine("Эспрессо", 1, ["Ваниль"])],
  [buildLine("Американо", 2, ["Овсяное"]), buildLine("Круассан", 2)],
  [buildLine("Матча латте", 1, ["L", "Миндальное"]), buildLine("Чизкейк", 1)],
  [buildLine("Капучино", 1, ["S"]), buildLine("Круассан", 1)],
  [buildLine("Латте", 1, ["M", "Овсяное", "Карамель"]), buildLine("Круассан", 1)],
  [buildLine("Чёрный чай", 2, [])],
  [buildLine("Раф", 1, ["L", "Лесной орех"]), buildLine("Чизкейк", 2)],
  [buildLine("Американо", 1, ["Безлактозное"]), buildLine("Круассан", 1)],
  [buildLine("Латте", 2, ["M", "Овсяное"])],
  [buildLine("Капучино", 2, ["L", "Миндальное", "Ваниль"]), buildLine("Круассан", 1)],
  [buildLine("Эспрессо", 2, [])],
  [buildLine("Матча латте", 1, ["M", "Овсяное"])],
  [buildLine("Латте", 1, ["S", "Карамель"]), buildLine("Чизкейк", 1)],
  [buildLine("Капучино", 1, ["M"])],
  [buildLine("Американо", 1, []), buildLine("Круассан", 1)],
  [buildLine("Раф", 2, ["M", "Ваниль"]), buildLine("Чизкейк", 1)],
  [buildLine("Латте", 1, ["L", "Овсяное"]), buildLine("Круассан", 1)],
  [buildLine("Капучино", 1, ["M", "Овсяное"])],
  [buildLine("Матча латте", 1, ["M", "Миндальное"]), buildLine("Чизкейк", 1)],
  [buildLine("Эспрессо", 1, ["Карамель"]), buildLine("Круассан", 1)],
  [buildLine("Латте", 1, ["M", "Ваниль"])],
];

const createdIds = [];
for (const lines of baskets) {
  const quote = await cashier.call("POST", "/orders/quotes", { lines });
  const order = await cashier.call(
    "POST",
    "/orders",
    {
      quoteId: quote.quoteId,
      paymentMethod: "TRAINING",
      confirmedExternalAction: true,
    },
    { "Idempotency-Key": randomUUID() },
  );
  createdIds.push(order.id);
}

// Clear first 20 orders through KDS; leave 4 open (READY, PREPARING, NEW) for live KDS display
for (let i = 0; i < createdIds.length - 4; i++) {
  const id = createdIds[i];
  await barista.call("PATCH", `/orders/${id}/prep-status`, { prepStatus: "PREPARING", expectedVersion: 0 });
  await barista.call("PATCH", `/orders/${id}/prep-status`, { prepStatus: "READY", expectedVersion: 1 });
  await barista.call("PATCH", `/orders/${id}/prep-status`, { prepStatus: "CLEARED", expectedVersion: 2 });
}
await barista.call("PATCH", `/orders/${createdIds[20]}/prep-status`, { prepStatus: "PREPARING", expectedVersion: 0 });
await barista.call("PATCH", `/orders/${createdIds[20]}/prep-status`, { prepStatus: "READY", expectedVersion: 1 });
await barista.call("PATCH", `/orders/${createdIds[21]}/prep-status`, { prepStatus: "PREPARING", expectedVersion: 0 });

console.log(`Seeded ${createdIds.length} orders (20 CLEARED, 1 READY, 1 PREPARING, 2 NEW).`);
