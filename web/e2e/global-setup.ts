import { Api, creds } from "./support";

/** Seeds the e2e cafe through the public API only, exactly as an owner would after bootstrap-admin. */
export default async function globalSetup() {
  const admin = new Api();
  const me = await admin.login(creds.admin.login, creds.admin.bootstrap);
  if (!me.mustChangeCredential) throw new Error("bootstrap admin must be forced to change the first password");
  await admin.ok("POST", "/auth/credential", { currentCredential: creds.admin.bootstrap, newCredential: creds.admin.final });
  await admin.login(creds.admin.login, creds.admin.final);

  const id = async (path: string, body: unknown) => (await admin.ok<{ id: string }>("POST", path, body)).id;
  const coffee = await id("/admin/menu/categories", { title: "Кофе", sortOrder: 1 });
  const size = await id("/admin/menu/modifier-groups", { title: "Размер", minSelected: 1, maxSelected: 1 });
  for (const [title, priceDelta] of [["S", "0.00"], ["M", "40.00"], ["L", "70.00"]]) {
    await id("/admin/menu/modifier-options", { groupId: size, title, priceDelta });
  }
  const latte = await id("/admin/menu/items", { categoryId: coffee, title: "Латте", basePrice: "190.00" });
  await admin.ok("PUT", `/admin/menu/items/${latte}/modifier-groups`, { groupIds: [size], expectedRevision: 0 });
  await id("/admin/menu/items", {
    categoryId: coffee,
    title: "Эспрессо двойной с очень длинным названием для проверки переноса на планшете",
    basePrice: "150.00",
  });

  for (const [who, role] of [["cashier", "CASHIER"], ["barista", "BARISTA"]] as const) {
    const c = creds[who];
    await admin.ok("POST", "/admin/staff", { login: c.login, displayName: `E2E ${role}`, role, temporaryCredential: c.temp });
    const staff = new Api();
    await staff.login(c.login, c.temp);
    await staff.ok("POST", "/auth/credential", { currentCredential: c.temp, newCredential: c.final });
  }
  await admin.ok("POST", "/admin/shifts/open");
}
