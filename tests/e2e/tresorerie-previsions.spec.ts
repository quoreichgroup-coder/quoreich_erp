import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { seedTables, measure, measureDialog } from "./fixtures/audit-module";

const monday = (date: Date) => { const d = new Date(date); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); };
const week = monday(new Date());
const forecast = { id: "f1", tenant_id: "t-1", week_start: week, category: "Salaires", direction: "outflow", amount_forecast: 1250,
  amount_actual: 0, source: "manual", bank_account_id: null, notes: "Prévision à vérifier avec le responsable financier avant la clôture" };
async function seed(page: Page, edit = true) {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"],
    permissions: [...ALL_PERMISSIONS.filter(p => edit || p !== "treasury.edit_forecast"), "treasury.view"] } }));
  await seedTables(page, { cashflow_forecasts: [forecast, { ...forecast, id: "f2", category: "Hors horizon", week_start: "2099-12-28", amount_forecast: 9999999 }], bank_accounts: [] });
  await page.goto("/treasury/transactions");
  await page.getByRole("tab", { name: "Prévisions", exact: true }).click();
  await expect(page.getByTestId("forecast-row")).toHaveCount(2);
}

for (const width of [320, 390, 768, 1440]) test(`prévisions et saisie à ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await seed(page);
  const summary = (await page.getByTestId("forecast-summary").innerText()).replace(/\s/g, "");
  expect(summary).toContain("1250XOF");
  expect(summary).not.toContain("9999999");
  await expect(page.getByTestId("forecast-row").first().getByRole("cell").nth(4)).toHaveText(/0$/);
  const failures: string[] = [];
  await measure(page, "Prévisions", failures);
  const trigger = page.getByRole("button", { name: "Nouvelle prévision", exact: true });
  await trigger.click();
  if (width < 768) await measureDialog(page, failures, "Nouvelle prévision");
  else await measure(page, "Dialogue de prévision", failures);
  await page.getByLabel("Semaine (une date de la semaine)").fill("2026-12-02");
  await page.getByLabel("Catégorie", { exact: true }).fill("Taxes");
  await page.getByLabel("Sens", { exact: true }).click();
  await page.getByRole("option", { name: "Décaissement", exact: true }).click();
  await page.getByLabel("Montant prévu (XOF)", { exact: true }).fill("1e3");
  await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await page.getByLabel("Montant prévu (XOF)", { exact: true }).fill("1 250,50");
  let posted: Record<string, unknown> | undefined;
  await page.route("**/rest/v1/cashflow_forecasts?*", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    posted = route.request().postDataJSON();
    await route.fulfill({ json: [{ id: "new" }] });
  });
  await page.screenshot({ path: info.outputPath("forecast-dialog.png"), fullPage: true });
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posted).toMatchObject({ tenant_id: "t-1", week_start: "2026-11-30", amount_forecast: 1250.5 });
  await expect(trigger).toBeFocused();
  expect(failures).toEqual([]);
});

test("prévisions consultables sans droit de modification", async ({ page }) => {
  await seed(page, false);
  await expect(page.getByRole("button", { name: "Nouvelle prévision", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Modifier la prévision/ })).toHaveCount(0);
});

test("échec de lecture explicite, sans faux zéro, puis reprise", async ({ page }) => {
  await seed(page);
  let fail = true;
  await page.route("**/rest/v1/cashflow_forecasts?*", route => route.fulfill(fail
    ? { status: 503, json: { message: "Indisponible" } } : { json: [forecast] }));
  await page.reload();
  await page.getByRole("tab", { name: "Prévisions", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Impossible de charger" })).toBeVisible();
  await expect(page.getByTestId("forecast-summary")).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByTestId("forecast-row")).toHaveCount(1);
});

test("la vue d’ensemble ne présente pas un échec comme une trésorerie nulle", async ({ page }) => {
  await seed(page);
  let fail = true;
  await page.route("**/rest/v1/bank_accounts?*", route => route.fulfill(fail ? { status: 503, json: { message: "Banques indisponibles" } } : { json: [] }));
  await page.goto("/treasury");
  await expect(page.getByRole("alert").filter({ hasText: "Impossible de charger" })).toBeVisible();
  await expect(page.getByText("Solde disponible", { exact: true })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Impossible de charger" })).toHaveCount(0);
});
