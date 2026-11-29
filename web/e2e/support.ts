import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

export type Creds = {
  dbUrl: string;
  admin: { login: string; bootstrap: string; final: string };
  cashier: { login: string; temp: string; final: string };
  barista: { login: string; temp: string; final: string };
};

export const creds: Creds = JSON.parse(readFileSync(join(__dirname, ".run/creds.json"), "utf8"));

export const BACKEND = "http://127.0.0.1:8080";

/** Plain HTTP client with its own session, for seeding and for checking server state behind the UI. */
export class Api {
  private cookie = "";
  private csrf: { headerName: string; token: string } | null = null;

  async call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (method !== "GET") {
      if (!this.csrf) this.csrf = (await this.call<{ headerName: string; token: string }>("GET", "/auth/csrf")).json;
      headers[this.csrf.headerName] = this.csrf.token;
    }
    if (this.cookie) headers.Cookie = this.cookie;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(`${BACKEND}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      if (c.startsWith("BFSESSION=")) this.cookie = c.split(";")[0];
    }
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : undefined) as T };
  }

  async ok<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.call<T>(method, path, body);
    if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  }

  async login(login: string, credential: string) {
    const me = await this.ok<{ mustChangeCredential: boolean; csrf: { headerName: string; token: string } }>(
      "POST",
      "/auth/login",
      { login, credential },
    );
    this.csrf = me.csrf;
    return me;
  }

  static async admin(): Promise<Api> {
    const a = new Api();
    await a.login(creds.admin.login, creds.admin.final);
    return a;
  }
}

export async function signIn(page: Page, login: string, credential: string) {
  await page.goto("/login");
  await page.getByLabel("Логин").fill(login);
  await page.getByLabel("PIN или пароль").fill(credential);
  await page.getByRole("button", { name: "Войти" }).click();
}

export async function signInAs(page: Page, role: "cashier" | "barista" | "admin") {
  const c = creds[role];
  await signIn(page, c.login, c.final);
  const home = role === "cashier" ? "/pos" : role === "barista" ? "/kds" : "/admin/shifts";
  await expect(page).toHaveURL(new RegExp(`${home}$`));
}

/** Cashier flow up to the confirm screen: Latte with the required size, then the server quote. */
export async function quoteLatte(page: Page) {
  await page.getByRole("button", { name: /Латте/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /^M / }).click();
  await dialog.getByRole("button", { name: "Добавить" }).click();
  await page.getByRole("button", { name: "Рассчитать" }).click();
  await expect(page).toHaveURL(/\/pos\/confirm-external-action$/);
  await expect(page.getByText("230.00").first()).toBeVisible();
}

export async function recordTraining(page: Page) {
  await page.getByRole("button", { name: "Обучение" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Записать заказ" }).click();
}

export async function ordersToday(admin: Api) {
  const me = await admin.ok<{ businessDate: string }>("GET", "/auth/me");
  return admin.ok<{ id: string; humanNo: number; prepStatus: string }[]>("GET", `/admin/orders?businessDate=${me.businessDate}`);
}
