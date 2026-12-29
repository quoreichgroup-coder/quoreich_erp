import { test, expect, type Page, type Route } from "./fixtures/test";

// Audit 57 (GL + Stocks), backend simulated.
// 1. GL Control: the « Stock » row of the reconciliation can be « info » (intermittent inventory, past date). It shows
//    « Non comparable » and is not counted among the books that do not reconcile.
// 2. Stocks → Control in English at 1440 and 390 px: no French text, no raw key, no horizontal overflow.

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };

async function enAnglais(page: Page) {
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
  await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
}

async function contained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator("main").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
}

async function list(route: Route, data: unknown[]) {
  await route.fulfill({ json: data, headers: { "content-range": `0-${Math.max(0, data.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } });
}

test("contrôle du grand livre : ligne Stock non comparable, hors des livres non concordants", async ({ page }) => {
  await page.route("**/rest/v1/rpc/gl_subledger_reconciliation", (r) => r.fulfill({ json: [
    { area: "AR", label: "Clients : factures ouvertes − crédits non imputés / comptes clients", subledger: 500, ledger: 500, difference: 0, status: "pass", detail: "Comptes du rôle « Compte clients »." },
    { area: "TRE", label: "Trésorerie : Banque / compte 521", subledger: 100, ledger: 0, difference: 100, status: "warning", detail: "Solde du compte de trésorerie." },
    { area: "ADVANCES", label: "Acomptes clients non imputés / comptes d'avances", subledger: 50, ledger: 0, difference: 50, status: "pending", detail: "Dont 50.00 en attente de transfert au grand livre." },
    { area: "STK", label: "Stock : valeur (quantité × coût moyen) / comptes de stock et de stock en route", subledger: 1_000_000, ledger: 0, difference: 1_000_000,
      status: "info", detail: "Inventaire intermittent : le compte de stock ne bouge qu'à l'inventaire, la comparaison n'a pas de sens." },
  ] }));
  await page.goto("/journal/control?tab=reconciliation");
  const stock = page.getByTestId("gl-recon-row").filter({ hasText: "Stock :" });
  await expect(stock).toContainText("Non comparable");
  await expect(stock).toContainText("Inventaire intermittent");
  await expect(page.getByTestId("gl-recon-row").filter({ hasText: "Trésorerie" })).toContainText("Écart à justifier");
  // Seule la trésorerie compte comme livre non concordant ; l'écart dû au transfert à faire est annoncé à part.
  await expect(page.getByTestId("gl-control-kpis")).toContainText("1 en attente de transfert");
  await expect(page.getByText("Livres non concordants", { exact: true }).locator("xpath=following-sibling::div[1]")).toHaveText("1");
});

const closes = [{ id: "c1", period: "2026-11", closed_at: "2026-11-30T18:00:00Z", closed_by: "0b1c2d3e-aaaa", total_qty: 12, total_value: 1_250_000, items_count: 3,
  snapshot: { currency: "XOF", basis: "month_end_movement_history", as_of: "2026-11-30", lines: [] } }];
const alertes = [
  { item_id: "i1", code: "VIS-M8", name: "Vis à tête hexagonale M8 × 40, acier zingué, boîte de 100", quantity_on_hand: 0, threshold: 20, gap: -20 },
  { item_id: "i2", code: "GANT", name: "Gants de protection", quantity_on_hand: 4, threshold: 10, gap: -6 },
];
const ecarts = [{ count_id: "k1", count_number: "INV-2026-0004", count_date: "2026-11-28", warehouse_code: "DEP", status: "validated", items_checked: 40, items_matched: 38, items_variance: 2, total_value_diff: -15_000 }];

for (const width of [1440, 390]) {
  test(`stocks, contrôle et paramètres en anglais à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await enAnglais(page);
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    await page.route("**/rest/v1/inventory_period_closes?*", (r) => list(r, closes));
    await page.route("**/rest/v1/low_stock_alerts_view?*", (r) => list(r, alertes));
    await page.route("**/rest/v1/inventory_variance_view?*", (r) => list(r, ecarts));
    await page.goto("/inventory/control", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    await expect(page.getByRole("heading", { name: "Control and closing" }).first()).toBeVisible();
    await expect(page.getByText("Monthly inventory closing")).toBeVisible();
    await expect(page.getByRole("button", { name: /Close the period|Already closed/ })).toBeVisible();
    await expect(page.getByRole("table", { name: "Inventory closing history" })).toContainText("2026-11");
    await expect(page.getByRole("table", { name: "Low stock alerts" })).toContainText("Out of stock");
    await expect(page.getByRole("table", { name: "Physical and system count variances" })).toContainText("Validated");
    const main = page.locator("main");
    await expect(main).not.toContainText(/\binventory[.:][a-z_.]+\b/);
    for (const fr of ["Clôture mensuelle", "Alertes stock bas", "Historique des clôtures", "Rupture", "Préparer un achat", "Validé"]) {
      await expect(main).not.toContainText(fr);
    }
    await contained(page);
    await info.attach(`stocks-controle-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.goto("/inventory", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Inventory overview" }).first()).toBeVisible();
    await expect(page.getByLabel("Warehouse")).toBeVisible();
    for (const fr of ["Vue d’ensemble des stocks", "Articles suivis", "Tous les dépôts"]) await expect(main).not.toContainText(fr);
    await contained(page);

    await page.goto("/inventory/transactions", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Inventory: transactions" }).first()).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Movements \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Transfers", exact: true })).toBeVisible();
    for (const fr of ["Mouvements de stock", "Ajustements et inventaires", "Comptabilisation"]) await expect(main).not.toContainText(fr);
    await contained(page);

    await page.goto("/inventory/reporting", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Inventory reports" }).first()).toBeVisible();
    const sections = page.getByRole("tablist", { name: "Inventory report sections" });
    await expect(sections.getByRole("tab")).toHaveText(["Valuation", "Turnover and aging", "ABC analysis", "Closes", "Export history"]);
    await sections.getByRole("tab", { name: "Closes" }).click();
    await expect(page.getByRole("heading", { name: /Stock close history/ })).toBeVisible();
    await expect(page.getByTestId("close-history-table")).toContainText("Completed");
    await expect(main).not.toContainText(/\binventory[.:][a-z_.]+\b/);
    for (const fr of ["Rapports Stock", "Valorisation", "Historique des clôtures", "Terminée", "Réinitialiser", "Verrouillages"]) await expect(main).not.toContainText(fr);
    await contained(page);
    await info.attach(`stocks-rapports-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.route("**/rest/v1/inventory_settings?*", (r) => r.fulfill({ json: { default_warehouse_id: null, auto_je_on_movement: false, adjustment_reason_required: true } }));
    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Inventory settings" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Switch to perpetual inventory" })).toBeVisible();
    await expect(main).toContainText("Periodic inventory");
    await page.getByRole("tab", { name: "Processing" }).click();
    await expect(page.getByLabel("Negative stock allowed")).toBeVisible();
    await expect(page.locator("#inventory-availability-check option")).toHaveText(["Off", "Warn", "Block"]);
    await expect(main).not.toContainText(/\binventory[.:][a-z_.]+\b/);
    for (const fr of ["Paramètres Stock", "Règles des mouvements", "Inventaire permanent", "Enregistrer le traitement"]) {
      await expect(main).not.toContainText(fr);
    }
    await contained(page);
    await info.attach(`stocks-parametres-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}
