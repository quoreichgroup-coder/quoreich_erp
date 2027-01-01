import { ALL_PERMISSIONS, test, expect, type Page, type Route } from "./fixtures/test";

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
  { item_id: "i1", code: "VIS-M8", name: "Vis à tête hexagonale M8 × 40, acier zingué, boîte de 100", quantity_on_hand: 0, free_quantity: 0, threshold: 20, gap: -20 },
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

// V570 (audit 74, lot A) : concordance par compte et changement de régime, aux trois largeurs et dans les deux langues.
const comptes = [
  { account_id: "a1", code: "311000", name: "Marchandises en magasin", stock_value: 12_500_000, ledger: 12_450_000, pending: 0, difference: 50_000, other_entries: 1, other_amount: -50_000 },
  { account_id: "a2", code: "381000", name: "Marchandises en cours de route", stock_value: 3_200_000, ledger: 3_200_000, pending: 0, difference: 0, other_entries: 0, other_amount: 0 },
];
const apercu = { permanent: true, date: "2026-12-29", total: 12_500_000, variation_account: "603100 Variations des stocks de marchandises", entry_id: null,
  lines: [{ account_id: "a1", code: "311000", name: "Marchandises en magasin", stock_value: 12_500_000, ledger: 0, amount: 12_500_000 }] };

for (const [width, anglais] of [[1440, false], [768, true], [390, false]] as const) {
  test(`stock et grand livre par compte, changement de régime à ${width}px (${anglais ? "en" : "fr"})`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    if (anglais) await enAnglais(page);
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.settings"] } }));
    const dates: string[] = [];
    await page.route("**/rest/v1/rpc/stock_account_reconciliation", (r) => { dates.push(r.request().postDataJSON()._as_of); return r.fulfill({ json: comptes }); });
    await page.goto("/inventory/control", { waitUntil: "networkidle" });
    const carte = page.getByTestId("stock-ledger-reconciliation");
    await expect(carte).toContainText(anglais ? "Difference to explain" : "Écart à expliquer");
    await expect(carte).toContainText(anglais ? "Reconciled" : "Concordant");
    await carte.getByLabel(anglais ? "Comparison date" : "Date de comparaison").fill("2026-11-30");
    await expect.poll(() => dates.at(-1)).toBe("2026-11-30");
    await expect(carte).not.toContainText(/\binventory[.:][a-z_.]+\b/);
    await contained(page);
    await info.attach(`concordance-${width}`, { body: await carte.screenshot(), contentType: "image/png" });

    await page.route("**/rest/v1/inventory_settings?*", (r) => r.fulfill({ json: { auto_je_on_movement: false } }));
    await page.route("**/rest/v1/rpc/preview_stock_accounting_mode", (r) => r.fulfill({ json: apercu }));
    let envoi: Record<string, unknown> | null = null;
    await page.route("**/rest/v1/rpc/set_stock_accounting_mode", (r) => { envoi = r.request().postDataJSON(); return r.fulfill({ status: 400, json: { code: "QG003", message: "Période fermée pour les stocks" } }); });
    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: anglais ? "Switch to perpetual inventory" : "Passer en inventaire permanent" }).click();
    const fenetre = page.getByRole("dialog");
    await expect(fenetre).toContainText("603100");
    await expect(fenetre.getByRole("button", { name: anglais ? "Change method" : "Changer de régime" })).toBeDisabled();
    await fenetre.getByLabel(anglais ? "Reason" : "Motif").fill("Suivi permanent décidé");
    await fenetre.getByRole("button", { name: anglais ? "Change method" : "Changer de régime" }).click();
    // Un refus de la base reste lisible dans la fenêtre, avec la saisie.
    await expect(fenetre.getByRole("alert")).toContainText("Période fermée pour les stocks");
    await expect(fenetre.getByLabel(anglais ? "Reason" : "Motif")).toHaveValue("Suivi permanent décidé");
    expect(envoi).toMatchObject({ _permanent: true, _reason: "Suivi permanent décidé" });
    expect(await fenetre.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await info.attach(`regime-${width}`, { body: await page.screenshot(), contentType: "image/png" });
  });
}

// Audit 74, lot B (V571) : reprise du stock de départ. Fichier lu par le navigateur, réponse de la base simulée.
const lotRepris = { id: "b1", batch_number: "REPS-20261001-1", cutoff_date: "2026-10-01", file_name: "stock-magasin-central-au-30-septembre.xlsx", status: "imported", line_count: 3, item_count: 2,
  total_value: 1_250_000, counterpart_account_id: null, account: null, journal_entry_id: null, created_at: "2026-10-02T08:00:00Z", cancelled_at: null, cancel_reason: null };
const csv = (lignes: string) => ({ name: "stock.csv", mimeType: "text/csv", buffer: Buffer.from(`Code article;Dépôt;Quantité;Coût unitaire\n${lignes}`) });

for (const [width, langue] of [[1440, "fr"], [768, "en"], [390, "fr"]] as const) {
  test(`reprise du stock de départ, ${langue}, ${width}px : anomalies, écart, reprise`, async ({ page }, info) => {
    const en = langue === "en";
    await page.setViewportSize({ width, height: 900 });
    if (en) await enAnglais(page);
    await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.opening_import", "inventory.settings"] } }));
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    await page.route("**/rest/v1/rpc/gl_opening_reference", (r) => r.fulfill({ json: { balance_date: "2026-09-30", import_id: "i1", status: "validated" } }));
    await page.route("**/rest/v1/stock_opening_batches?*", (r) => list(r, [lotRepris]));
    const envois: Array<{ _cutoff: string; _rows: unknown[] }> = [];
    await page.route("**/rest/v1/rpc/preview_stock_opening", (r) => {
      const corps = r.request().postDataJSON();
      envois.push(corps);
      const faux = corps._rows.length === 1;
      return r.fulfill({ json: faux
        ? { ok: false, anomalies: [{ line: 2, message: "Article « XYZ » inconnu : créez-le d'abord dans le catalogue" }], lines: 0, items: 0, skipped: 0, total: 0, batch_id: null }
        : { ok: true, anomalies: [], lines: 2, items: 2, skipped: 0, total: 250_000, batch_id: null, concordance: "warn", concordant: false, counterpart: null,
          accounts: [{ account_id: "a1", code: "311", name: "Marchandises", taken: 250_000, stock: 0, ledger: 300_000, gap: -50_000 }] } });
    });
    let repris = 0;
    await page.route("**/rest/v1/rpc/import_stock_opening", (r) => { repris += 1;
      return r.fulfill({ json: { ok: true, anomalies: [], lines: 2, items: 2, skipped: 0, total: 250_000, batch_id: "b2", batch_number: "REPS-20261001-2" } }); });

    await page.goto("/inventory/transactions?tab=opening", { waitUntil: "networkidle" });
    const ecran = page.getByTestId("stock-opening");
    await expect(ecran.locator("#stock-opening-date")).toHaveValue("2026-10-01");
    await expect(ecran.getByTestId("stock-opening-batch")).toContainText("REPS-20261001-1");
    const fichier = ecran.locator("input[type=file]");
    await fichier.setInputFiles(csv("XYZ;MAG;4;100\n"));
    await expect(page.getByTestId("stock-opening-anomalies")).toContainText("XYZ");
    await contained(page);
    await info.attach(`reprise-stock-anomalies-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await fichier.setInputFiles(csv("CIM-50;MAG;40;5000\nFER-12;MAG;10;5000\n"));
    await expect(page.getByTestId("stock-opening-concordance")).toContainText(en ? "check the opening balances" : "vérifiez les soldes");
    expect(envois.at(-1)).toMatchObject({ _cutoff: "2026-10-01", _rows: [{ item: "CIM-50", quantity: "40" }, { item: "FER-12" }] });
    await expect(ecran).not.toContainText(/\binventory[.:][a-z_.]+\b/);
    await contained(page);
    await info.attach(`reprise-stock-apercu-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await ecran.getByRole("button", { name: en ? "Take over 2 item(s)" : "Reprendre 2 article(s)" }).click();
    await expect(page.getByTestId("stock-opening-preview")).toBeHidden();
    expect(repris).toBe(1);

    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    await expect(page.getByLabel(en ? "Counterpart account" : "Compte de contrepartie")).toBeVisible();
    await contained(page);
    await info.attach(`reprise-stock-reglages-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

// Audit 74, lot C (V572) : méthode de valorisation de la société, et refus lisible.
for (const [width, langue] of [[1440, "fr"], [768, "en"], [390, "fr"]] as const) {
  test(`méthode de valorisation, ${langue}, ${width}px`, async ({ page }, info) => {
    const en = langue === "en";
    await page.setViewportSize({ width, height: 900 });
    if (en) await enAnglais(page);
    await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.settings"] } }));
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    let methode = "CMP";
    const envois: unknown[] = [];
    await page.route("**/rest/v1/inventory_settings?*", (r) => {
      if (r.request().method() === "GET") return r.fulfill({ json: { auto_je_on_movement: true, valuation_method: methode } });
      const corps = r.request().postDataJSON(); envois.push(corps); methode = corps.valuation_method ?? corps[0]?.valuation_method;
      return r.fulfill({ json: [{ tenant_id: "t-1" }] });
    });
    await page.route("**/rest/v1/items?*", (r) => list(r, [{ id: "i1", code: "CIM", name: "Ciment", item_type: "stock", valuation_method: "CMP" },
      { id: "i2", code: "FER", name: "Fer", item_type: "stock", valuation_method: "FIFO" }, { id: "i3", code: "SRV", name: "Pose", item_type: "service", valuation_method: "CMP" }]));
    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    const choix = page.locator("#stock-valuation-method");
    await expect(choix).toHaveValue("CMP");
    await expect(page.getByTestId("valuation-method-count")).toContainText(en ? "average cost: 1. Items in FIFO: 1" : "CMP : 1. Articles en FIFO : 1");
    const enregistrer = page.getByRole("button", { name: en ? "Save method" : "Enregistrer la méthode" });
    await expect(enregistrer).toBeDisabled();
    await choix.selectOption("FIFO");
    await expect(page.getByText(en ? "oldest receipts" : "entrées les plus anciennes")).toBeVisible();
    await contained(page);
    await choix.scrollIntoViewIfNeeded();
    await info.attach(`methode-${langue}-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    await enregistrer.click();
    await expect.poll(() => envois.length).toBe(1);
    expect(JSON.stringify(envois[0])).toContain('"valuation_method":"FIFO"');
    await expect(enregistrer).toBeDisabled();
    await expect(page.locator("main")).not.toContainText(/\binventory[.:]valuation/);
  });
}

// Audit 74, lot D (V573) : écritures de clôture du stock, aux trois largeurs et dans les deux langues.
const cloture = { period: "2026-11", date: "2026-11-30", opening: 9_800_000, closing: 1_250_000, variation: -8_550_000, frozen: 1_245_000, up_to_date: false, entry_id: null,
  lines: [{ account_id: "a1", code: "311000", name: "Marchandises en magasin central", opening: 9_800_000, closing: 1_250_000, variation: "603100 Variations des stocks de marchandises" }] };
const deprecies = [
  { item_id: "i1", code: "PEINT-20L", name: "Peinture façade blanche, bidon de 20 litres", unit: "BID", quantity: 100, book_value: 500_000, unit_value: 4250, basis: "manual", reason: "Offre écrite du client", previous: 50_000, required: 75_000 },
  { item_id: "i2", code: "COLLE", name: "Colle carrelage", unit: "SAC", quantity: 10, book_value: 30_000, unit_value: null, basis: null, reason: null, previous: 0, required: 0 },
];
const perte = { period: "2026-11", date: "2026-11-30", basis: "manual", required: 75_000, increase: 25_000, decrease: 0, up_to_date: false, unexplained: 12_000, entry_id: null,
  missing_accounts: ["Dotation pour dépréciation des stocks"], lines: deprecies };

for (const [width, langue] of [[1440, "fr"], [768, "en"], [390, "fr"]] as const) {
  test(`écritures de clôture du stock, ${langue}, ${width}px`, async ({ page }, info) => {
    const en = langue === "en";
    await page.setViewportSize({ width, height: 900 });
    if (en) await enAnglais(page);
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.valuation_close", "inventory.settings"] } }));
    await page.route("**/rest/v1/inventory_period_closes?*", (r) => list(r, closes));
    await page.route("**/rest/v1/inventory_settings?*", (r) => r.fulfill({ json: { auto_je_on_movement: false, realisable_basis: "selling_price", realisable_selling_cost_pct: 10 } }));
    await page.route("**/rest/v1/rpc/preview_stock_closing_entry", (r) => r.fulfill({ json: cloture }));
    await page.route("**/rest/v1/rpc/preview_stock_writedown", (r) => r.fulfill({ json: perte }));
    const envois: Record<string, unknown>[] = [];
    await page.route("**/rest/v1/rpc/save_item_realisable_values", (r) => { envois.push(r.request().postDataJSON()); return r.fulfill({ json: 1 }); });
    await page.route("**/rest/v1/rpc/post_stock_closing_entry", (r) => { envois.push(r.request().postDataJSON()); return r.fulfill({ json: { ...cloture, up_to_date: true } }); });
    await page.route("**/rest/v1/rpc/post_stock_writedown", (r) => r.fulfill({ status: 400, json: { code: "QG001", message: "Compte manquant : dotation" } }));
    await page.goto("/inventory/control", { waitUntil: "networkidle" });
    const carte = page.getByTestId("stock-closing-entries"), pertes = page.getByTestId("stock-writedown");
    await expect(carte).toContainText("603100");
    await expect(carte).toContainText(en ? "a movement changed after the stock close" : "un mouvement a changé après la clôture");
    await expect(pertes).toContainText(en ? "Settings → Posting" : "Paramètres → Comptabilisation");
    await expect(pertes).toContainText(en ? "does not come from this screen" : "ne vient pas de cet écran");
    await contained(page);
    await info.attach(`cloture-stock-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await carte.getByRole("button", { name: en ? "Post the stock entry" : "Passer l’écriture de stock" }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect.poll(() => envois.at(-1)).toEqual({ _period: "2026-11" });

    const passer = pertes.getByRole("button", { name: en ? "Post the adjustment" : "Passer l’ajustement" });
    const colle = pertes.getByLabel(en ? "Realisable value of COLLE" : "Valeur de réalisation de COLLE");
    await colle.fill("abc");
    await expect(pertes.getByRole("alert").filter({ hasText: "COLLE" })).toBeVisible();
    await colle.fill("2 500,5");
    await expect(passer).toBeDisabled();
    await pertes.getByLabel(en ? "Reason for the values" : "Justification des valeurs").fill("Tarif du concurrent");
    await contained(page);
    await info.attach(`cloture-stock-saisie-${langue}-${width}`, { body: await pertes.screenshot(), contentType: "image/png" });
    await pertes.getByRole("button", { name: en ? "Save values (1)" : "Enregistrer les valeurs (1)" }).click();
    await expect.poll(() => envois.at(-1)).toEqual({ _rows: [{ item_id: "i2", unit_value: "2500.5" }], _date: "2026-11-30", _reason: "Tarif du concurrent" });
    await passer.click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(pertes.getByText("Compte manquant : dotation", { exact: true })).toBeVisible();
    await expect(carte).not.toContainText(/\binventory[.:][a-z_.]+\b/);

    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    await expect(page.locator("#stock-selling-cost")).toHaveValue("10");
    await contained(page);
    await info.attach(`cloture-stock-reglages-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}

// Audit 74, lot E (V574) : écart de prix et motifs d'ajustement, aux trois largeurs et dans les deux langues.
const motifsStock = [
  { id: "r1", code: "CASSE", label: "Casse et marchandises abîmées pendant la manutention", direction: "out", account_id: "g1", analytic_value_id: "v1", is_active: true,
    account: { code: "658800", name: "Pertes sur marchandises" }, section: { code: "OUA", name: "Agence de Ouagadougou", axis_id: "x1" } },
  { id: "r2", code: "TROUVE", label: "Marchandise retrouvée", direction: "in", account_id: null, analytic_value_id: null, is_active: true, account: null, section: null },
  { id: "r3", code: "ECART", label: "Écart de comptage", direction: "both", account_id: null, analytic_value_id: null, is_active: true, account: null, section: null },
  { id: "r4", code: "ANCIEN", label: "Ancien motif", direction: "both", account_id: null, analytic_value_id: null, is_active: false, account: null, section: null },
];
for (const [width, langue] of [[1440, "fr"], [768, "en"], [390, "fr"]] as const) {
  test(`écart de prix et motifs d'ajustement, ${langue}, ${width}px`, async ({ page }, info) => {
    const en = langue === "en";
    await page.setViewportSize({ width, height: 900 });
    if (en) await enAnglais(page);
    const envois: Array<[string, unknown]> = [];
    await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Demo company", currency: "XOF" } }));
    await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.settings", "inventory.adjust"] } }));
    await page.route("**/rest/v1/inventory_settings?*", (r) => {
      if (r.request().method() === "GET") return r.fulfill({ json: { auto_je_on_movement: true, price_variance: "expense", adjustment_reason_from_list: true, adjustment_reason_required: true } });
      envois.push(["settings", r.request().postDataJSON()]);
      return r.fulfill({ status: 201, json: [] });
    });
    await page.route("**/rest/v1/stock_adjustment_reasons?*", (r) => {
      if (r.request().method() === "GET") return list(r, motifsStock);
      envois.push(["motif", r.request().postDataJSON()]);
      return r.fulfill({ status: 201, json: [{ id: "r5" }] });
    });
    await page.route("**/rest/v1/gl_accounts?*", (r) => list(r, [{ id: "g1", code: "658800", name: "Pertes sur marchandises", account_type: "expense", is_active: true, is_header: false, posting_mode: "manual" },
      { id: "g2", code: "311000", name: "Marchandises", account_type: "asset", is_active: true, is_header: false, posting_mode: "manual" }]));
    await page.route("**/rest/v1/analytic_axes?*", (r) => list(r, [{ id: "x1", code: "SITE", name: en ? "Site" : "Agence", sort_order: 1, is_active: true }]));
    await page.route("**/rest/v1/analytic_values?*", (r) => list(r, [{ id: "v1", axis_id: "x1", code: "OUA", name: "Agence de Ouagadougou", is_active: true }, { id: "v2", axis_id: "x1", code: "BOB", name: "Agence de Bobo", is_active: true }]));
    await page.route("**/rest/v1/items?*", (r) => list(r, [{ id: "i1", code: "CIM-50", name: "Ciment 50 kg", unit: "SAC", item_type: "stock", status: "active", quantity_on_hand: 40, average_cost: 5000 }]));
    await page.route("**/rest/v1/item_locations?*", (r) => list(r, []));

    await page.goto("/inventory/settings?tab=comptabilite", { waitUntil: "networkidle" });
    const carte = page.getByTestId("stock-reasons");
    await expect(carte.getByRole("row")).toHaveCount(5);
    await expect(carte).toContainText("658800 Pertes sur marchandises");
    await contained(page);
    await info.attach(`motifs-reglages-${langue}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByLabel(en ? "Invoice price different from the order" : "Prix de la facture différent de la commande").selectOption("stock");
    await page.locator("#stock-price-variance").locator("xpath=../following-sibling::button").click();
    await expect.poll(() => envois.at(-1)).toEqual(["settings", expect.objectContaining({ price_variance: "stock" })]);
    // Inventaires : seulement un motif valable dans les deux sens, et actif.
    await expect(page.locator("#stock-count-reason option")).toHaveCount(2);
    await expect(page.locator("#stock-scrap-reason option")).toHaveCount(3);

    await carte.getByRole("button", { name: en ? "Add a reason" : "Ajouter un motif" }).click();
    const fenetre = page.getByRole("dialog");
    await fenetre.locator("#reason-code").fill("vol");
    await expect(fenetre.getByRole("button", { name: en ? "Save" : "Enregistrer" })).toBeDisabled();
    await fenetre.locator("#reason-label").fill("Vol");
    await fenetre.locator("#reason-direction").selectOption("out");
    await expect(fenetre.locator("#reason-account option")).toHaveCount(2);
    await fenetre.locator("#reason-account").selectOption("g1");
    await fenetre.locator("#reason-section").selectOption("v2");
    await info.attach(`motif-fenetre-${langue}-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    await fenetre.getByRole("button", { name: en ? "Save" : "Enregistrer" }).click();
    await expect.poll(() => envois.at(-1)).toEqual(["motif", expect.objectContaining({ code: "VOL", label: "Vol", direction: "out", account_id: "g1", analytic_value_id: "v2", is_active: true })]);
    await expect(fenetre).toBeHidden();
    await expect(page.locator("main")).not.toContainText(/\b(inventory|common)[.:][a-z_.]+\b/);

    await page.route("**/rest/v1/rpc/create_stock_adjustment", (r) => { envois.push(["ajustement", r.request().postDataJSON()]); return r.fulfill({ json: "m1" }); });
    await page.goto("/inventory/transactions?tab=adjustments", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: en ? "Stock adjustment" : "Ajustement de stock" }).first().click();
    const saisie = page.getByRole("dialog"), motif = saisie.locator("#adj-reason-list");
    await saisie.locator("#adj-item").selectOption("i1");
    await saisie.locator("#adj-qty").fill("-3");
    await expect(motif.locator("option")).toHaveCount(3);
    await expect(saisie.getByRole("alert")).toContainText(en ? "Choose the reason from the list." : "Choisissez le motif dans la liste.");
    await motif.selectOption("r1");
    await expect(saisie).toContainText("658800 Pertes sur marchandises");
    await expect(saisie).toContainText("OUA Agence de Ouagadougou");
    await saisie.locator("#adj-axis-SITE").selectOption("v2");
    await info.attach(`ajustement-${langue}-${width}`, { body: await page.screenshot(), contentType: "image/png" });
    expect(await saisie.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await saisie.getByRole("button").filter({ hasText: en ? /Save/ : /Enregistrer/ }).click();
    await expect.poll(() => envois.at(-1)).toEqual(["ajustement", expect.objectContaining({ _quantity: -3, _reason: "", _reason_id: "r1", _analytic_values: ["v2"] })]);
  });
}
