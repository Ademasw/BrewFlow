import { expect, test } from "@playwright/test";
import { creds, signIn, signInAs } from "./support";

// BF-S1-04: tablet smoke, role routes, no secret in web storage, no back-button cache after sign-out.

test("wrong PIN is refused with a message and no session", async ({ page }) => {
  await signIn(page, creds.cashier.login, "000000");
  await expect(page.getByText("Неверный логин или PIN.")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("each role lands on its own screen and cannot open the others", async ({ page }) => {
  await signInAs(page, "cashier");
  await page.goto("/kds");
  await expect(page).toHaveURL(/\/pos$/);
  await page.goto("/admin/staff");
  await expect(page).toHaveURL(/\/pos$/);

  await signInAs(page, "barista");
  await page.goto("/pos");
  await expect(page).toHaveURL(/\/kds$/);
});

test("no PIN, CSRF token or session id is readable from web storage or script", async ({ page }) => {
  await signInAs(page, "cashier");
  await expect(page.getByRole("button", { name: /Латте/ })).toBeVisible();
  const exposed = await page.evaluate(() => ({
    storage: JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }),
    cookies: document.cookie,
  }));
  expect(exposed.storage).not.toContain(creds.cashier.final);
  expect(exposed.storage.toLowerCase()).not.toContain("csrf");
  expect(exposed.cookies).not.toContain("BFSESSION");
  expect(exposed.cookies).not.toContain("BFDEVICE");
});

test("after sign-out the previous screen is neither cached nor reachable", async ({ page }) => {
  await signInAs(page, "cashier");
  const pos = await page.goto("/pos");
  // the browser may not keep the screen for the back button
  expect(pos?.headers()["cache-control"]).toContain("no-store");
  await expect(page.getByRole("button", { name: /Латте/ })).toBeVisible();
  await page.getByRole("button", { name: "Выйти" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: /Латте/ })).toHaveCount(0);
  // opening the old screen again lands on sign-in with no data
  await page.goto("/pos");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("button", { name: /Латте/ })).toHaveCount(0);
});

test("long menu labels stay on a tablet screen without sideways scrolling", async ({ page }) => {
  await signInAs(page, "cashier");
  await expect(page.getByRole("button", { name: /очень длинным названием/ })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
