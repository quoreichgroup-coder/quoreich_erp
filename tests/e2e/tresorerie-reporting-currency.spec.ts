import { readFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS } from "./fixtures/test";
import { seedTables } from "./fixtures/audit-module";

test("flux affichés et CSV utilisent la même devise sans conversion implicite", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "treasury.view"] } }));
  const date = new Date().toISOString().slice(0, 10);
  await seedTables(page, { bank_accounts: [
    { id: "xof", name: "Banque XOF", currency: "XOF", is_active: true, balance: 1000 },
    { id: "eur", name: "Banque EUR", currency: "EUR", is_active: true, balance: 10 },
  ], bank_transactions: [
    { id: "t1", bank_account_id: "xof", transaction_date: date, amount: 1000 },
    { id: "t2", bank_account_id: "eur", transaction_date: date, amount: 10 },
  ] });
  await page.goto("/treasury/reporting");
  await page.getByRole("tab", { name: "Flux de trésorerie", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Flux sur 6 mois en XOF/ })).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter", exact: true }).click()]);
  const csv = readFileSync(await file.path(), "utf8");
  expect(csv).toContain('"Mois";"Encaissements";"Décaissements";"Net";"Devise"');
  expect(csv).toContain('"1000";"0";"1000";"XOF"');
  expect(csv).not.toContain('"1010"');
});

test("la vue d’ensemble conserve les centimes dans la devise de la société", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "treasury.view"] } }));
  await seedTables(page, { tenants: [{ id: "t-1", currency: "EUR" }], bank_accounts: [{ id: "eur", name: "Banque EUR", currency: "EUR", is_active: true, balance: 12.25 }],
    bank_transactions: [], treasury_cash_position_view: [], treasury_13w_forecast_view: [], treasury_reconciliation_status_view: [] });
  await page.goto("/treasury");
  await expect(page.getByText("12,25", { exact: false }).first()).toBeVisible();
});
