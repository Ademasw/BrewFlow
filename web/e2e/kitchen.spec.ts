import { expect, test, type Browser, type Page } from "@playwright/test";
import { quoteLatte, recordTraining, signInAs } from "./support";

// BF-S3-04, BF-S3-05, BF-S3-07: POS to KDS to CLEARED, live push, resnapshot after a network drop.

async function tablet(browser: Browser, role: "cashier" | "barista"): Promise<Page> {
  const context = await browser.newContext(test.info().project.use);
  const page = await context.newPage();
  await signInAs(page, role);
  return page;
}

async function placeOrder(cashier: Page): Promise<number> {
  await cashier.goto("/pos");
  await quoteLatte(cashier);
  await recordTraining(cashier);
  await expect(cashier).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  const heading = await cashier.getByRole("heading", { level: 1 }).textContent();
  return Number(heading!.replace(/\D/g, ""));
}

const ticket = (kds: Page, humanNo: number) => kds.locator("article", { hasText: `№ ${humanNo}` });

test("an order goes from POS to the kitchen board and off it when cleared", async ({ browser }) => {
  const kds = await tablet(browser, "barista");
  const cashier = await tablet(browser, "cashier");

  const no = await placeOrder(cashier);
  // pushed over SSE, no reload
  await expect(ticket(kds, no)).toBeVisible({ timeout: 5_000 });
  await expect(ticket(kds, no)).toContainText("Латте");
  await expect(ticket(kds, no)).toContainText("M");
  // the kitchen sees no money
  await expect(ticket(kds, no)).not.toContainText("230");

  for (const [button, status] of [["Начать", "ГОТОВИТСЯ"], ["Готово", "ГОТОВ"]] as const) {
    await ticket(kds, no).getByRole("button", { name: button }).click();
    await expect(ticket(kds, no)).toContainText(status);
  }
  // READY stays until Clear
  await kds.reload();
  await expect(ticket(kds, no)).toContainText("ГОТОВ");
  await ticket(kds, no).getByRole("button", { name: "Выдан" }).click();
  await expect(ticket(kds, no)).toHaveCount(0);
  await kds.reload();
  await expect(kds.getByText("Обновлено")).toBeVisible();
  await expect(ticket(kds, no)).toHaveCount(0);
});

test("after a network drop the board resnapshots and shows orders placed meanwhile", async ({ browser }) => {
  const kds = await tablet(browser, "barista");
  const cashier = await tablet(browser, "cashier");
  await expect(kds.getByText("Обновлено")).toBeVisible();

  await kds.context().setOffline(true);
  const no = await placeOrder(cashier);
  await expect(ticket(kds, no)).toHaveCount(0);
  await kds.context().setOffline(false);
  await expect(ticket(kds, no)).toBeVisible({ timeout: 30_000 });
});

test("signing out ends the kitchen session", async ({ browser }) => {
  const kds = await tablet(browser, "barista");
  await kds.getByRole("button", { name: "Выйти" }).click();
  await expect(kds).toHaveURL(/\/login$/);
  const status = await kds.evaluate(async () => (await fetch("/api/v1/kds/open-tickets")).status);
  expect(status).toBe(401);
});
