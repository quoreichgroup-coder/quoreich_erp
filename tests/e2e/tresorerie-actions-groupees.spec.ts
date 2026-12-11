import { readFile } from "node:fs/promises";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { seedTables } from "./fixtures/audit-module";

// Trésorerie : actions groupées, import et export sur les prévisions et les comptes de trésorerie.

const forecasts = [
  { id: "f1", tenant_id: "t-1", week_start: "2026-12-14", category: "Salaires", direction: "outflow", amount_forecast: 12_500_000, amount_actual: null, source: "manual", bank_account_id: null, notes: "décembre" },
  { id: "f2", tenant_id: "t-1", week_start: "2026-12-21", category: "Subvention", direction: "inflow", amount_forecast: 3_000_000, amount_actual: null, source: "manual", bank_account_id: null, notes: null },
];
const accounts = [
  { id: "a1", tenant_id: "t-1", name: "Banque Coris", account_type: "bank", currency: "XOF", balance: 1_000_000, opening_balance: 0, gl_account_id: "g1", is_default: true, is_active: true },
  { id: "a2", tenant_id: "t-1", name: "Caisse annexe", account_type: "cash", currency: "XOF", balance: 0, opening_balance: 0, gl_account_id: "g2", is_default: false, is_active: true },
  { id: "a3", tenant_id: "t-1", name: "Ancienne caisse", account_type: "cash", currency: "XOF", balance: 0, opening_balance: 0, gl_account_id: "g3", is_default: false, is_active: false },
];

async function seed(page: Page) {
  const permissions = [...ALL_PERMISSIONS, "treasury.view", "treasury.edit_forecast", "treasury.manage_accounts", "treasury.export", "treasury.view_sensitive"];
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions } }));
  await seedTables(page, { cashflow_forecasts: forecasts, bank_accounts: accounts, gl_accounts: [], bank_transactions: [] });
}

async function openForecasts(page: Page) {
  await page.goto("/treasury/transactions");
  await page.getByRole("tab", { name: "Prévisions" }).click();
  await expect(page.getByTestId("forecast-row")).toHaveCount(2);
}

test("prévisions : export ré-importable, import contrôlé, suppression groupée", async ({ page }) => {
  await seed(page);
  const created: unknown[] = [];
  const deleted: string[] = [];
  await page.route("**/rest/v1/cashflow_forecasts?*", async route => {
    const req = route.request();
    if (req.method() === "POST") { created.push(req.postDataJSON()); return route.fulfill({ status: 201, json: [{ id: `n${created.length}` }] }); }
    if (req.method() === "DELETE") { deleted.push(new URL(req.url()).searchParams.get("id") ?? ""); return route.fulfill({ json: [{ id: "x" }] }); }
    return route.fallback();
  });
  await openForecasts(page);

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("forecast-export").click()]);
  const csv = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "").split(/\r?\n/);
  expect(csv[0]).toBe("Semaine du;Catégorie;Sens;Prévu (XOF);Réalisé (XOF);Notes");
  expect(csv[1]).toBe("14/12/2026;Salaires;Décaissement;12500000;;décembre");

  const input = page.getByLabel("Fichier de prévisions à importer");
  await input.setInputFiles({ name: "erreurs.csv", mimeType: "text/csv", buffer: Buffer.from("Semaine du;Catégorie;Prévu\n32/12/2026;Loyer;800 000\n") });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "rien n'a été importé" })).toBeVisible();
  expect(created).toEqual([]);

  // Le fichier exporté lui-même se ré-importe sans retouche.
  await input.setInputFiles({ name: "previsions.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => created.length).toBe(2);
  expect(created[0]).toMatchObject({ week_start: "2026-12-14", category: "Salaires", direction: "outflow", amount_forecast: 12_500_000, source: "import", tenant_id: "t-1" });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "2 prévision(s) importée(s)" })).toBeVisible();

  await page.getByLabel("Sélectionner toutes les prévisions").check();
  const bar = page.getByTestId("bulk-bar-forecasts");
  await expect(bar).toContainText("2 sélectionnée(s)");
  await bar.getByRole("button", { name: "Supprimer (2)" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => deleted.sort()).toEqual(["eq.f1", "eq.f2"]);
});

test("comptes : désactivation et réactivation groupées, export de la sélection", async ({ page }) => {
  await seed(page);
  const patches: { id: string | null; body: unknown }[] = [];
  await page.route("**/rest/v1/bank_accounts?*", async route => {
    const req = route.request();
    if (req.method() === "PATCH") { patches.push({ id: new URL(req.url()).searchParams.get("id"), body: req.postDataJSON() }); return route.fulfill({ json: [{ id: "x" }] }); }
    return route.fallback();
  });
  await page.goto("/treasury/master-data");
  await expect(page.getByTestId("treasury-account-row")).toHaveCount(3);
  await page.getByLabel("Sélectionner le compte Caisse annexe").check();
  await page.getByLabel("Sélectionner le compte Ancienne caisse").check();
  const bar = page.getByTestId("bulk-bar-treasury-accounts");
  await expect(bar.getByRole("button", { name: "Désactiver (1)" })).toBeVisible();
  await bar.getByRole("button", { name: "Réactiver (1)" }).click();
  await expect.poll(() => patches).toEqual([{ id: "eq.a3", body: { is_active: true } }]);

  // L'action groupée efface la sélection après le rechargement : attendre cet effacement avant de resélectionner.
  await expect(bar).toBeHidden();
  await page.getByLabel("Sélectionner le compte Caisse annexe").check();
  await expect(bar).toContainText("1 sélectionnée(s)");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("bulk-bar-treasury-accounts").getByRole("button", { name: "Exporter" }).click()]);
  const csv = (await readFile(await download.path(), "utf8")).replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  expect(csv).toHaveLength(2);
  expect(csv[1]).toContain("Caisse annexe");
});
