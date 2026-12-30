import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 8 des achats : contrats-cadres (V653, V654) et évaluation des fournisseurs (V655). */
const suppliers = [{ id: "s1", name: "Ciments du Faso", currency: "XOF", status: "active" }, { id: "s2", name: "COMAFRIQUE", status: "active" }];
const contract = (o: object = {}) => ({ id: "c1", contract_number: "CTF-2026-0001", supplier_id: "s1", supplier_name: "Ciments du Faso", title: "Ciment 2026", currency: "XOF", valid_from: "2020-01-01", valid_to: "2099-12-31", amount_limit: 1000000, conditions: "Livré sur chantier",
  status: "active", state: "active", version: 1, pending_change: null, pending_reason: null, pending_by: null, created_by: "autre", edited_by: [], line_count: 2, ordered_amount: 250000, pending_amount: 0, remaining_amount: 750000, used_pct: 25, ...o });
const lines = [{ id: "l1", contract_id: "c1", line_no: 1, item_id: "i1", description: "Ciment 50 kg", unit_id: null, unit_code: "SAC", unit_price: 5000, target_quantity: 200, ordered_quantity: 50, pending_quantity: 0, remaining_quantity: 150, ordered_amount: 250000, used_pct: 25 },
  { id: "l2", contract_id: "c1", line_no: 2, item_id: null, description: "Transport", unit_id: null, unit_code: null, unit_price: 20000, target_quantity: null, ordered_quantity: 0, pending_quantity: 0, remaining_quantity: null, ordered_amount: 0, used_pct: null }];
const change = { supplier_id: "s1", title: "Ciment 2026", currency: "XOF", valid_from: "2020-01-01", valid_to: "2099-12-31", amount_limit: "1000000", conditions: "Livré sur chantier",
  lines: [{ id: "l1", item_id: "i1", description: "Ciment 50 kg", unit_id: null, unit_price: "5400", target_quantity: "200" }, { id: "l2", item_id: null, description: "Transport", unit_id: null, unit_price: "20000", target_quantity: null }] };
const score = { supplier_id: "s1", supplier_name: "Ciments du Faso", period_from: "2025-12-31", period_to: "2026-12-30", receipts: 6, enough: true, score: 78, level: "fair", delay_rate: 50, lines_due: 6, lines_on_time: 3, quantity_rate: 100, lines_settled: 6, lines_complete: 6,
  quality_rate: 100, received_value: 900000, returned_value: 0, price_rate: null, invoiced_value: 0, overcharged_value: 0, opinion: 4, opinions: 1 };
const purchaseOrder = { id: "po1", po_number: "PO-2026-00007", supplier_id: "s1", supplier: { name: "Ciments du Faso" }, order_date: "2026-12-05", status: "pending_approval", total: 1200000, contract_warning: "Hors contrat : contrat CTF-2026-0001 : 1200000 XOF demandés, reste 750000",
  lines: [{ id: "p1", po_id: "po1", description: "Ciment 50 kg", quantity: 240, unit_cost: 5000, total: 1200000, contract_line: { contract: { id: "c1", contract_number: "CTF-2026-0001" } } }], import_file_orders: [] };

async function prepare(page: Page, contracts: object[] = [contract()]) {
  const rows: Record<string, unknown[]> = { suppliers, purchase_contract_usage: contracts, purchase_contract_line_usage: lines, purchase_contract_orders: [{ contract_id: "c1", po_line_id: "p0", po_id: "po0", po_number: "PO-2026-00002", order_date: "2026-11-02", status: "received", description: "Ciment 50 kg", unit_code: "SAC", quantity: 50, amount: 250000 }],
    purchase_contract_events: [{ id: 2, event: "approved", version: 1, reason: null, previous: null, created_by: "u9", created_at: "2026-01-02T08:00:00Z" }, { id: 1, event: "created", version: 1, reason: null, previous: null, created_by: "u9", created_at: "2026-01-01T08:00:00Z" }],
    purchase_orders: [purchaseOrder], purchase_supplier_opinions: [{ id: "o1", supplier_id: "s1", rating: 4, comment: "Livreur ponctuel", author_name: "Awa", created_at: "2026-12-01T10:00:00Z" }], purchase_order_delivery: [] };
  for (const [table, json] of Object.entries(rows)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET" ? r.fulfill({ json, headers: { "content-range": `0-${json.length - 1}/${json.length}`, "access-control-expose-headers": "content-range" } }) : r.fallback());
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.contract", "procurement.contract_approve", "procurement.order", "procurement.settings", "suppliers.manage"] } }));
  await page.route("**/rest/v1/rpc/document_item_page", (r) => r.fulfill({ json: r.request().postDataJSON()._after ? [] : [{ id: "i1", code: "CIM-50", name: "Ciment 50 kg", unit: "KG", unit_precision: 0, item_type: "stock", units: [{ id: "u1", code: "SAC", numerator: 50, denominator: 1, purchase_default: true }] }] }));
  await page.route("**/rest/v1/rpc/purchase_supplier_scores", (r) => r.fulfill({ json: [score] }));
}
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page, zone = '[role="dialog"]') => expect((await new AxeBuilder({ page }).include(zone).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].target}`)).toEqual([]);

for (const width of [390, 768, 1440]) test(`contrat à ${width}px : liste, fiche, consommation, adresse`, async ({ page }, info) => {
  await prepare(page);
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/procurement/transactions?tab=contracts");
  const row = page.getByTestId("contract-row");
  await expect(row).toContainText("En vigueur");
  await accessible(page, '[data-testid="contracts-panel"]');
  await row.getByRole("button", { name: "CTF-2026-0001" }).click();
  await expect(page).toHaveURL(/contract=c1/);
  const sheet = page.getByTestId("contract-detail");
  await expect(sheet.getByTestId("contract-usage")).toContainText(/750[\s\u202f]000 XOF/);
  await expect(sheet.getByTestId("contract-usage-row").first()).toContainText("150");
  await expect(sheet.getByTestId("contract-order-row")).toContainText("PO-2026-00002");
  await expect(sheet.getByTestId("contract-history")).toContainText("Approuvé");
  await page.screenshot({ path: info.outputPath(`contrat-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await page.reload();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/tab=contracts$/);
});

for (const width of [390, 1440]) test(`nouveau contrat à ${width}px : saisie contrôlée puis enregistrée`, async ({ page }, info) => {
  await prepare(page, []);
  let sent: any;
  await page.route("**/rest/v1/rpc/purchase_contract_save", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: "c1" }); });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/procurement/transactions?tab=contracts");
  await page.getByRole("button", { name: "Nouveau contrat" }).click();
  const editor = page.getByTestId("contract-editor");
  await editor.getByRole("button", { name: "Enregistrer" }).click();
  await expect(editor.getByRole("alert")).toContainText("Choisissez le fournisseur");
  await editor.getByLabel("Fournisseur", { exact: true }).selectOption("s1");
  await editor.getByLabel("Objet du contrat").fill("Ciment 2027");
  await editor.getByLabel(/Montant plafond/).fill("1 500 000");
  // L'article apporte son libellé et son unité d'achat.
  await editor.getByLabel("Article ligne 1").selectOption("i1");
  await expect(editor.getByLabel("Libellé ligne 1")).toHaveValue("Ciment 50 kg");
  await editor.getByLabel(/Prix ligne 1/).fill("5000");
  await editor.getByLabel("Quantité prévue ligne 1").fill("200");
  await editor.getByRole("button", { name: /Ajouter une ligne/ }).click();
  await editor.getByLabel("Libellé ligne 2").fill("Transport");
  await editor.getByLabel(/Prix ligne 2/).fill("20000,5");
  await page.screenshot({ path: info.outputPath(`saisie-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await editor.getByRole("button", { name: "Enregistrer" }).click();
  await expect(editor).toHaveCount(0);
  expect(sent._id).toBeNull();
  expect(sent._data).toMatchObject({ supplier_id: "s1", title: "Ciment 2027", currency: "XOF", amount_limit: "1500000", lines: [{ item_id: "i1", description: "Ciment 50 kg", unit_id: "u1", unit_price: "5000", target_quantity: "200" }, { item_id: null, description: "Transport", unit_price: "20000.5", target_quantity: null }] });
});

test("avenant : l'approbateur lit ce qui change, rejette avec un motif ; l'auteur ne décide pas", async ({ page }, info) => {
  await prepare(page, [contract({ pending_change: change, pending_by: "autre", pending_reason: "Hausse du ciment" })]);
  const sent: any[] = [];
  await page.route("**/rest/v1/rpc/purchase_contract_decide", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: null }); });
  await page.goto("/procurement/transactions?tab=contracts&contract=c1");
  const pending = page.getByTestId("contract-pending");
  await expect(pending).toContainText("Hausse du ciment");
  await expect(pending.getByTestId("contract-change")).toHaveCount(1);
  await expect(pending.getByTestId("contract-change")).toContainText(/Prix : Ciment 50 kg.*5[\s\u202f]000.*5[\s\u202f]400/);
  await page.screenshot({ path: info.outputPath("avenant.png") });
  await page.getByRole("button", { name: "Rejeter" }).click();
  const reason = page.getByRole("dialog", { name: "Rejeter CTF-2026-0001" });
  await expect(reason.getByRole("button", { name: "Rejeter" })).toBeDisabled();
  await reason.getByLabel(/Motif/).fill("Trop cher");
  await reason.getByRole("button", { name: "Rejeter" }).click();
  await expect(reason).toHaveCount(0);
  expect(sent).toEqual([{ _id: "c1", _approve: false, _comment: "Trop cher" }]);
});

test("commande : les lignes du contrat se reprennent d'un clic ; un dépassement se lit sur la pièce", async ({ page }, info) => {
  await prepare(page);
  await page.goto("/procurement/transactions?tab=po");
  await page.getByRole("button", { name: /Nouvelle commande/ }).first().click();
  const d = page.getByRole("dialog");
  await d.locator("#po-supplier").selectOption("s1");
  await d.getByText("1 contrat en vigueur avec ce fournisseur").click();
  await expect(d.getByTestId("po-contracts")).toContainText(/reste 150 SAC/);
  await d.getByRole("button", { name: "Ajouter Transport à la commande" }).click();
  await expect(d.getByLabel("Libellé ligne 1")).toHaveValue("Transport");
  await expect(d.getByLabel(/Prix unitaire ligne 1/)).toHaveValue("20000");
  await page.screenshot({ path: info.outputPath("commande.png") });
  await accessible(page);
  await page.goto("/procurement/transactions?tab=po&po=po1");
  await expect(page.getByTestId("po-contract-warning")).toContainText("Hors contrat");
  await page.getByTestId("po-contracts-cited").getByRole("link", { name: "CTF-2026-0001" }).click();
  await expect(page.getByTestId("contract-detail")).toBeVisible();
});

for (const width of [390, 1440]) test(`évaluation à ${width}px : note expliquée, avis, rapport`, async ({ page }, info) => {
  await prepare(page);
  let sent: any;
  await page.route("**/rest/v1/rpc/purchase_supplier_opinion_add", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ json: "o2" }); });
  await page.route("**/rest/v1/rpc/supplier_overview", (r) => r.fulfill({ json: { supplier_id: "s1", purchasing: { ordered_12m: 0, open_orders: 0, open_value: 0, late_orders: 0, average_lead_days: null, on_time_rate: null, orders_total: 0, files_total: 0, orders: [], files: [] }, payables: null, documents: { total: 0, rows: [] } } }));
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/procurement/reporting");
  await expect(page.getByTestId("supplier-score-row")).toContainText("À surveiller");
  await sansDebordement(page);
  await page.getByTestId("supplier-score-row").getByRole("link", { name: "Ciments du Faso" }).click();
  const sheet = page.getByTestId("supplier-evaluation");
  await expect(sheet.getByTestId("supplier-score")).toHaveText("78 / 100");
  await expect(sheet.getByTestId("score-delay")).toContainText("3 lignes livrées à l'heure sur 6");
  await expect(sheet.getByTestId("score-price")).toContainText("Pas de donnée");
  await expect(sheet.getByTestId("supplier-opinion")).toContainText("Livreur ponctuel");
  await page.screenshot({ path: info.outputPath(`evaluation-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await sheet.getByLabel("Votre avis").selectOption("5");
  await sheet.getByLabel("Commentaire").fill("Parfait");
  await sheet.getByRole("button", { name: "Donner mon avis" }).click();
  await expect(sheet.getByLabel("Commentaire")).toHaveValue("");
  expect(sent).toEqual({ _supplier: "s1", _rating: 5, _comment: "Parfait" });
});

test("réglages : dépassement du contrat et poids de la note, chacun enregistré seul ; écran en anglais", async ({ page }) => {
  await prepare(page);
  const saved: any[] = [];
  const settings = { id: "ps1", contract_control: "warn", score_weight_delay: 40, score_weight_quantity: 20, score_weight_quality: 30, score_weight_price: 10, score_good: 80, score_fair: 60, score_min_receipts: 3, alert_contract_days: 30, alert_contract_pct: 90, alert_missing_document_days: 5 };
  await page.route("**/rest/v1/procurement_settings*", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: r.request().headers().accept?.includes("object") ? settings : [settings] });
    saved.push(r.request().postDataJSON()); return r.fulfill({ json: [settings] });
  });
  await page.goto("/procurement/settings?tab=controls");
  const contracts = page.getByTestId("contract-settings"), weights = page.getByTestId("score-settings");
  await contracts.getByLabel("Commande au-delà du contrat").selectOption("block");
  await contracts.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toMatchObject({ contract_control: "block" });
  await weights.getByLabel("À surveiller à partir de").fill("90");
  await expect(weights.getByRole("alert")).toContainText("plus élevé");
  await weights.getByLabel("À surveiller à partir de").fill("50");
  await weights.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => saved.length).toBe(2);
  expect(saved[1]).toMatchObject({ score_fair: 50, score_weight_delay: 40 });
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
    tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.goto("/procurement/transactions?tab=contracts&contract=c1");
  await expect(page.getByTestId("contract-detail")).toContainText("In force");
  await expect(page.getByTestId("contract-detail")).toContainText("Left to order");
});
