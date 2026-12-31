import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 5 des achats : fiche d'un fournisseur, coût rendu avant commande, alertes ouvertes par la cloche (V623, V624). */
const suppliers = [
  { id: "s1", name: "Shanghai Pumps", legal_name: "Shanghai Pumps Co", country: "CN", city: "Shanghai", currency: "XOF", status: "active", payment_terms: 45, default_incoterm: "FOB", lead_time_days: 60, bank_account: "•••• 4321", bank_verified: false, bank_name: "ICBC" },
  { id: "s2", name: "COMAFRIQUE", country: "BF", status: "active" }];
const overview = {
  supplier_id: "s1",
  purchasing: { ordered_12m: 4000000, open_orders: 1, open_value: 1500000, late_orders: 1, average_lead_days: 62.5, on_time_rate: 80, orders_total: 120, files_total: 1,
    orders: [{ id: "po1", po_number: "PO-2026-00001", order_date: "2026-10-05", promised_date: "2026-11-20", status: "approved", total: 1500000, value_remaining: 1500000, followup_state: "late", days_late: 12 }],
    files: [{ id: "f1", file_number: "IMP-2026-0001", status: "in_transit", eta: "2026-12-20", departure_date: "2026-11-10", tracking_state: "delayed", as_supplier: true }] },
  payables: { invoices_due: 1100000, overdue: 600000, overdue_count: 1, credit_notes: 0, advances: 100000, net_balance: 1000000, to_approve: 2, last_payment: "2026-11-02", invoices_total: 1, payments_total: 1,
    invoices: [{ id: "i1", invoice_number: "FF-001", invoice_date: "2026-10-01", due_date: "2026-10-31", status: "partially_paid", approval_status: "approved", total: 1000000, outstanding: 600000 }],
    payments: [{ id: "p1", paid_date: "2026-11-02", kind: "payment", document_number: "FF-001", invoice_id: "i1", amount: 400000, payment_method: "bank_transfer", reference: "VIR-7", reversal: false }] },
  documents: { total: 1, rows: [{ id: "d1", doc_type: "ap_invoice", doc_id: "i1", number: "FF-001", file_name: "facture-001.pdf", storage_path: "x", uploaded_at: "2026-11-01T10:00:00Z", category_label: "Facture" }] },
};
const cost = (o: object) => ({ base_currency: "XOF", currency: "XOF", rate: 1, transport_mode: "sea", incoterm: "FOB", country: "BF", supply_type: "import", goods_value: 10000, cif_value: 11600, landed_value: 13700, expensed_value: 0, recoverable_tax: 2340,
  costs: [["FRET", "Fret", 1500], ["ASSUR", "Assurance", 100], ["MANUT", "Manutention", 500], ["DD", "Droit de douane", 1400], ["TRANSIT", "Transit", 200]].map(([code, label, amount]) => ({ code, label, amount, source: code === "DD" ? "tariff" : "rule", rate: code === "DD" ? 12 : amount, tec: code === "DD" ? 10 : null, included: false, capitalize: true, is_validated: code !== "DD" })),
  lines: [{ n: 1, label: "Pompe", quantity: 10, goods_value: 10000, costs: 3700, landed_value: 13700, unit_cost: 1000, landed_unit_cost: 1370 }], gaps: [], complete: true, ...o });
const order = { id: "po1", po_number: "PO-2026-00001", supplier_id: "s1", supplier: { name: "Shanghai Pumps" }, order_date: "2026-12-05", status: "approved", supply_type: "import", incoterm: "FOB", total: 10000,
  lines: [{ id: "l1", po_id: "po1", description: "Pompe", quantity: 10, unit_cost: 1000, total: 10000 }], import_file_orders: [] };

test.beforeEach(async ({ page }) => {
  const rows: Record<string, unknown> = { suppliers,
    supplier_items: [{ id: "si1", supplier_id: "s1", item: { code: "PMP-01", name: "Pompe centrifuge" }, supplier_ref: "SP-9", unit_price: 1250.5, currency: "USD", lead_time_days: 60, min_order_qty: 5, is_preferred: true }, { id: "si2", supplier_id: "s2", item: { code: "X", name: "Autre fournisseur" }, unit_price: 1 }],
    supplier_change_log: [{ id: 1, supplier_id: "s1", field: "payment_terms", old_value: "30", new_value: "45", changed_at: "2026-11-01T10:00:00Z" }], purchase_orders: [order], import_files: [], ap_invoices: [{ id: "i1", invoice_number: "FF-001", supplier_id: "s1", supplier: { name: "Shanghai Pumps" }, invoice_date: "2026-10-01", due_date: "2026-10-31", status: "open", approval_status: "approved", subtotal: 1000000, tax_amount: 0, total: 1000000, amount_paid: 400000 }] };
  for (const [table, json] of Object.entries(rows)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET" ? r.fulfill({ json, headers: { "content-range": `0-${(json as unknown[]).length - 1}/${(json as unknown[]).length}`, "access-control-expose-headers": "content-range" } }) : r.fallback());
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "suppliers.manage", "suppliers.verify_bank", "procurement.order", "procurement.import", "procurement.settings", "ap.invoice"] } }));
  await page.route("**/rest/v1/rpc/supplier_overview", (r) => r.fulfill({ json: overview }));
  await page.route("**/rest/v1/rpc/landed_cost_estimate", (r) => r.fulfill({ json: cost({}) }));
});

const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page) => expect((await new AxeBuilder({ page }).include('[role="dialog"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].target}`)).toEqual([]);

for (const width of [390, 768, 1440]) test(`fiche fournisseur à ${width}px : soldes, onglets, liens et adresse`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Shanghai Pumps", exact: true }).click();
  await expect(page).toHaveURL(/supplier=s1$/);
  const sheet = page.getByTestId("supplier-sheet");
  await expect(sheet).toBeVisible();
  // Standard EAM : le bouton Retour ferme la pièce, un clic ailleurs sur la ligne l'ouvre aussi.
  await sheet.getByRole("tab", { name: "Historique" }).click();
  await sheet.getByRole("tab", { name: "Articles et prix" }).click();
  await expect(page).toHaveURL(/section=items/);
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/suppliers$/);
  await page.getByTestId("supplier-row").filter({ hasText: "Shanghai Pumps" }).getByText(/45/).click();
  await expect(sheet.getByTestId("supplier-payables")).toContainText(/1[\s\u202f]000[\s\u202f]000 XOF/);
  await expect(sheet.getByTestId("supplier-facts")).toContainText("•••• 4321 À valider");
  await page.screenshot({ path: info.outputPath(`resume-${width}.png`) });
  await accessible(page);
  await sheet.getByRole("tab", { name: "Commandes (120)" }).click();
  await expect(sheet.getByRole("status")).toContainText("1 lignes les plus récentes affichées sur 120");
  await expect(sheet.getByTestId("supplier-order-row")).toContainText("12 jours de retard");
  await page.screenshot({ path: info.outputPath(`commandes-${width}.png`) });
  await sheet.getByRole("tab", { name: "Articles et prix" }).click();
  await expect(sheet.getByTestId("supplier-price-row")).toHaveCount(1);
  await expect(sheet.getByTestId("supplier-price-row")).toContainText("1 250,5 USD".replace(" ", "\u202f"));
  await sheet.getByRole("tab", { name: "Historique" }).click();
  await expect(sheet.getByTestId("supplier-history-row")).toContainText("45");
  await sheet.getByRole("tab", { name: "Documents (1)" }).click();
  await expect(sheet.getByRole("button", { name: "facture-001.pdf" })).toBeVisible();
  await sheet.getByRole("tab", { name: "Factures (1)" }).click();
  await expect(page).toHaveURL(/supplier=s1&section=invoices/);
  await expect(sheet.getByTestId("supplier-invoice-row")).toContainText("En retard");
  await accessible(page);
  await sansDebordement(page);
  await page.reload();
  await sheet.getByRole("link", { name: "FF-001" }).click();
  await expect(page).toHaveURL(/payables\/transactions\?invoice=i1$/);
  await expect(page.getByRole("dialog", { name: "Facture FF-001" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/payables\/transactions$/);
});

test("fiche : une partie sans droit le dit, la modification s'ouvre depuis la fiche, une adresse inconnue est signalée", async ({ page }) => {
  await page.route("**/rest/v1/rpc/supplier_overview", (r) => r.fulfill({ json: { ...overview, payables: null } }));
  await page.goto("/suppliers?supplier=s1&section=invoices");
  await expect(page.getByTestId("supplier-sheet").getByText(/Vos droits ou les modules/)).toBeVisible();
  await expect(page.getByTestId("supplier-sheet").getByRole("tab", { name: /Factures|Règlements/ })).toHaveCount(0);
  await page.getByTestId("supplier-sheet").getByRole("button", { name: "Modifier la fiche" }).click();
  await expect(page.getByLabel("Nom du fournisseur *")).toHaveValue("Shanghai Pumps");
  await expect(page.getByTestId("supplier-sheet")).toHaveCount(0);
  await page.goto("/suppliers?supplier=inconnu");
  await expect(page.getByText("Pièce associée indisponible dans la société active.")).toBeVisible();
  await page.goto("/payables/transactions?invoice=inconnue");
  await expect(page.getByText("Pièce associée indisponible dans la société active.")).toBeVisible();
});

for (const width of [390, 768, 1440]) test(`nouvelle commande à ${width}px : coût rendu estimé avant l'enregistrement`, async ({ page }, info) => {
  const sent: any[] = [];
  let reply = cost({});
  await page.route("**/rest/v1/rpc/landed_cost_estimate", (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: reply }); });
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/procurement/transactions?tab=po");
  await page.getByRole("button", { name: /Nouvelle commande/ }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Estimer le coût rendu" }).click();
  await expect(dialog.getByTestId("landed-cost")).toContainText("Choisissez un fournisseur");
  expect(sent).toHaveLength(0);
  await dialog.locator("#po-supplier").selectOption("s1");
  await dialog.getByLabel("Libellé ligne 1").fill("Pompe");
  await dialog.getByLabel("Quantité ligne 1").fill("10");
  await dialog.getByLabel(/Prix unitaire.*ligne 1|Coût unitaire.*ligne 1/).fill("1000");
  await expect(dialog.getByTestId("landed-cost-total")).toHaveText(/13[\s\u202f]700/);
  await expect(dialog.getByTestId("landed-cost-lines")).toContainText(/1[\s\u202f]370/);
  await expect(dialog.getByTestId("landed-cost-costs")).toContainText("taux à confirmer");
  expect(sent.at(-1)._lines).toEqual([{ item_id: null, description: "Pompe", quantity: 10, unit_cost: 1000 }]);
  expect(sent.length, "la frappe est regroupée").toBeLessThan(8);
  await dialog.getByTestId("landed-cost").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath(`cout-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  reply = cost({ complete: false, gaps: [{ code: "unclassified", detail: "Pompe" }, { code: "no_incoterm", detail: null }] });
  await dialog.getByLabel("Transport", { exact: true }).selectOption("air");
  await expect(dialog.getByTestId("landed-cost-gaps")).toContainText("Article sans catégorie TEC : Pompe");
  expect(sent.at(-1)._transport_mode).toBe("air");
  await dialog.locator("#po-supply-type").selectOption("local");
  await expect(dialog.getByTestId("landed-cost")).toHaveCount(0);
});

test("commande enregistrée : estimation sans dossier, lien vers le dossier ensuite", async ({ page }) => {
  await page.goto("/procurement/transactions?tab=po&po=po1");
  await page.getByRole("dialog").getByRole("button", { name: "Estimer le coût rendu" }).click();
  await expect(page.getByTestId("landed-cost-total")).toHaveText(/13[\s\u202f]700/);
  await page.route("**/rest/v1/import_files?*", (r) => r.fulfill({ json: [{ id: "f1", file_number: "IMP-2026-0001", supplier_id: "s1", orders: [{ po_id: "po1" }], status: "open" }] }));
  await page.reload();
  await expect(page.getByTestId("po-import-file")).toContainText("IMP-2026-0001");
  await expect(page.getByTestId("landed-cost")).toHaveCount(0);
});

for (const width of [390, 1440]) test(`réglages à ${width}px : les alertes s'enregistrent, un délai vide les coupe`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  let saved: any;
  await page.route("**/rest/v1/procurement_settings*", (r) => {
    if (r.request().method() === "PATCH") { saved = r.request().postDataJSON(); return r.fulfill({ json: [{ id: "ps1" }] }); }
    const row = { id: "ps1", bank_control_methods: ["bank_transfer"], alert_late_orders: true, alert_late_shipments: true, alert_missing_document_days: 7, alert_contract_days: 30, alert_contract_pct: 90 };
    return r.fulfill({ json: r.request().headers().accept?.includes("object") ? row : [row] });
  });
  await page.goto("/procurement/settings?tab=controls");
  const card = page.getByTestId("alert-settings");
  await expect(card.getByLabel(/Pièce obligatoire manquante/)).toHaveValue("7");
  await card.getByLabel(/Pièce obligatoire manquante/).fill("366");
  await expect(card.getByRole("alert")).toContainText("de 0 à 365 jours");
  await expect(card.getByRole("button", { name: "Enregistrer les alertes" })).toBeDisabled();
  await card.getByLabel(/Pièce obligatoire manquante/).fill("");
  await card.getByLabel(/Contrat : prévenir quand il est consommé/).fill("0");
  await expect(card.getByRole("button", { name: "Enregistrer les alertes" })).toBeDisabled();
  await card.getByLabel(/Contrat : prévenir quand il est consommé/).fill("");
  await card.getByRole("switch", { name: "Commande en retard" }).click();
  await sansDebordement(page);
  await page.screenshot({ path: info.outputPath("alertes.png"), fullPage: true });
  await card.getByRole("button", { name: "Enregistrer les alertes" }).click();
  // La carte n'enregistre que ses propres réglages.
  await expect.poll(() => saved).toEqual({ alert_late_orders: false, alert_late_shipments: true, alert_missing_document_days: null, alert_contract_days: 30, alert_contract_pct: null });
});

const values = (language: string) => ["payables", "procurement"].flatMap((ns) => {
  const all = JSON.parse(readFileSync(`src/i18n/locales/${language}/${ns}.json`, "utf8"));
  return Object.values({ ...all.supplier_sheet, ...all.landed_cost }) as string[];
});

test("fiche et coût rendu en anglais", async ({ page }) => {
  const english = new Set(values("en"));
  const french = values("fr").filter((v) => !english.has(v) && !v.includes("{{"));
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  for (const path of [...["summary", "items", "history", "orders", "files", "invoices", "payments", "documents"].map((s) => `/suppliers?supplier=s1&section=${s}`), "/procurement/transactions?tab=po&po=po1"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    const dialog = page.getByRole("dialog");
    if (path.includes("po=po1")) { await dialog.getByRole("button", { name: "Estimate landed cost" }).click(); await expect(page.getByTestId("landed-cost-total")).toBeVisible(); }
    else await expect(dialog.getByRole("tab", { selected: true })).toBeVisible();
    const seen = await dialog.innerText();
    expect.soft(french.filter((v) => seen.split("\n").includes(v)), path).toEqual([]);
    expect.soft(seen).not.toMatch(/(supplier_sheet|landed_cost)\.[a-z]/);
  }
});
