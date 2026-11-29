import { expect, test } from "@playwright/test";
import { Api, ordersToday, quoteLatte, recordTraining, signInAs } from "./support";

// BF-S2-04, BF-S2-06, BF-S5-03: attest, lost response after commit, duplicate click, quote expiry.

test("a quoted order is recorded once and says it is not verified", async ({ page }) => {
  const admin = await Api.admin();
  const before = (await ordersToday(admin)).length;
  await signInAs(page, "cashier");
  await quoteLatte(page);
  await expect(page.getByText("Сумма предварительная")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Записать заказ" })).toBeDisabled();
  await recordTraining(page);
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  await expect(page.getByText("Записано сотрудником, не проверено системой.")).toBeVisible();
  expect((await ordersToday(admin)).length).toBe(before + 1);
});

test("a response lost after commit shows the same order and never mints a new key", async ({ page }) => {
  const admin = await Api.admin();
  const before = (await ordersToday(admin)).length;
  const keys: string[] = [];
  let createdId = "";
  await page.route("**/api/v1/orders", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    // the server commits the order, then the tablet never sees the answer
    const response = await route.fetch();
    createdId = (await response.json()).id;
    await route.abort("connectionreset");
  });

  await signInAs(page, "cashier");
  await quoteLatte(page);
  await recordTraining(page);

  // the tablet asks by its stored key and lands on the order the server already has
  await expect.poll(() => createdId).not.toBe("");
  await expect(page).toHaveURL(new RegExp(`/orders/${createdId}$`));
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/orders/${createdId}$`));
  expect(keys).toHaveLength(1);
  expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  const after = await ordersToday(admin);
  expect(after.length).toBe(before + 1);
  expect(after.filter((o) => o.id === createdId)).toHaveLength(1);
});

test("a refresh before the answer keeps the key and the repeat returns the same order", async ({ page }) => {
  const admin = await Api.admin();
  const before = (await ordersToday(admin)).length;
  const keys: string[] = [];
  let first = true;
  await page.route("**/api/v1/orders", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (first) {
      // nothing reaches the server: the order does not exist yet
      first = false;
      await route.abort("timedout");
      return;
    }
    await route.continue();
  });

  await signInAs(page, "cashier");
  await quoteLatte(page);
  await recordTraining(page);
  await expect(page).toHaveURL(/\/pos\/recover-by-key$/);
  await expect(page.getByText("Не проводите оплату повторно")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Повторить ту же отправку" }).click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect((await ordersToday(admin)).length).toBe(before + 1);
});

test("a double tap on record creates one order", async ({ page }) => {
  const admin = await Api.admin();
  const before = (await ordersToday(admin)).length;
  await signInAs(page, "cashier");
  await quoteLatte(page);
  await page.getByRole("button", { name: "Обучение" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Записать заказ" }).dblclick();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/);
  expect((await ordersToday(admin)).length).toBe(before + 1);
});

test("an expired quote stops, shows the quote code and offers no new quote", async ({ page }) => {
  test.setTimeout(120_000);
  const admin = await Api.admin();
  const before = (await ordersToday(admin)).length;
  await signInAs(page, "cashier");
  await quoteLatte(page);
  const quoteRef = (await page.locator("span.font-mono").first().textContent())!.trim();
  // the e2e backend runs with a 30-second quote TTL
  await page.waitForTimeout(32_000);
  await recordTraining(page);
  await expect(page.getByRole("heading", { name: "Расчёт просрочен" })).toBeVisible();
  await expect(page.getByText(quoteRef)).toBeVisible();
  await expect(page.getByRole("button", { name: "Рассчитать" })).toHaveCount(0);
  expect((await ordersToday(admin)).length).toBe(before);
});
