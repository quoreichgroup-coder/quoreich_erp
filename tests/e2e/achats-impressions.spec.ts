import { mkdirSync, copyFileSync, readFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { downloadDocumentPreview } from "./fixtures/document-preview";

// Impressions des pièces d'achat : chaque PDF est téléchargé, relu (texte non compressé de jsPDF)
// puis conservé dans output/achats-impressions pour relecture humaine de sa mise en page.

const OUT = "output/achats-impressions";
const company = {
  name: "QUOREICH TEST", legal_name: "Société burkinabè de distribution de matériels agricoles et industriels SARL",
  address: "Avenue Kwame Nkrumah, 01 BP 1234 Ouagadougou 01, Burkina Faso", phone: "+226 25 30 00 00", email: "contact@quoreich.bf",
  rccm: "BF-OUA-2019-B-12345", tax_id: "00012345A", bank_details: "Coris Bank International — BF042 01001 012345678901 23",
};
const supplier = { id: "s1", name: "COMAFRIQUE", legal_name: "Compagnie africaine d'importation SA", address: "Rue du Commerce", city: "Abidjan", country: "CI",
  tax_id: "CI-1234567", rccm: "CI-ABJ-2015-B-123456", payment_terms: 45, status: "active", currency: "EUR" };
const poLines = [
  { id: "pl1", po_id: "po1", description: "Roulement a rouleaux coniques 32222", quantity: 4, unit_cost: 655_957, fx_unit_cost: 1000, total: 2_623_828 },
  { id: "pl2", po_id: "po1", description: "Joint torique NBR 70", quantity: 10, unit_cost: 6_559.57, fx_unit_cost: 10, total: 65_595.7 },
];
const orders = [
  { id: "po1", po_number: "BC-2026-000045", supplier_id: "s1", supplier: { name: "COMAFRIQUE" }, order_date: "2026-11-05", expected_date: "2026-12-20", incoterm: "CIF",
    status: "approved", currency: "EUR", exchange_rate: 655.957, total: 2_689_423.7, lines: poLines },
  { id: "po2", po_number: "BC-2026-000046", supplier_id: "s1", supplier: { name: "COMAFRIQUE" }, order_date: "2026-11-06", status: "draft", total: 65_595.7,
    lines: [{ id: "pl3", po_id: "po2", description: "Joint torique NBR 70", quantity: 10, unit_cost: 6_559.57, total: 65_595.7 }] },
];
const receipts = [{ id: "gr1", gr_number: "BR-2026-000031", po_id: "po1", po: { po_number: "BC-2026-000045", supplier: { name: "COMAFRIQUE" } }, receipt_date: "2026-11-20",
  status: "completed", lines: [{ id: "gl1", po_line_id: "pl1", quantity_received: 2, quantity_rejected: 0 }] }];
const requisitions = [{ id: "pr1", pr_number: "DA-2026-000123", description: "Pieces concasseur primaire", request_date: "2026-11-02", status: "pending_approval", estimated_total: 2_623_828,
  lines: [{ id: "rl1", description: "Roulement a rouleaux coniques 32222", quantity: 4, estimated_unit_cost: 655_957, total: 2_623_828 }] }];

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.requisition", "procurement.order", "procurement.receive", "procurement.rfq", "procurement.return", "ap.invoice", "ap.pay", "ap.credit_note", "procurement.settings", "ap.settings"] } }));
  await page.route("**/rest/v1/tenants?*", route => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? company : [company] }));
  const rows: Record<string, unknown> = { suppliers: [supplier], purchase_orders: orders, goods_receipts: receipts, purchase_requisitions: requisitions };
  for (const [table, json] of Object.entries(rows)) await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET" ? route.fulfill({ json }) : route.fallback());
}

async function download(page: Page, name: string, testId = "btn-document-pdf") {
  const file = await downloadDocumentPreview(page, page.getByTestId(testId).first());
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  const text = readFileSync(path).toString("latin1");
  expect(text.slice(0, 4)).toBe("%PDF");
  return text;
}

async function openDoc(page: Page, tab: RegExp, number: string) {
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: tab }).first().click();
  const row = page.getByRole("tabpanel").getByRole("row").filter({ hasText: number }).first();
  await row.getByRole("button", { name: "Voir" }).click();
  await expect(page.getByTestId("document-detail")).toBeVisible();
}

test("bon de commande en devise : identité fournisseur, prix en EUR, sans suivi interne", async ({ page }) => {
  await seed(page);
  await openDoc(page, /^Commandes/, "BC-2026-000045");
  const detail = page.getByTestId("document-detail");
  await expect(detail).toContainText("Compagnie africaine d'importation SA");
  await expect(detail).toContainText("CI-1234567");
  await expect(detail).toContainText("Prix unitaire HT (EUR)");
  await expect(detail).toContainText("45 jours");
  await expect(detail).not.toContainText("Reste à recevoir");
  await expect(page.getByTestId("po-reception-progress")).toContainText("reste à recevoir");
  const pdf = await download(page, "bon-de-commande-eur");
  expect(pdf).toContain("BC-2026-000045");
  expect(pdf).toContain("CIF");
  expect(pdf).not.toContain("SANS VALEUR");
});

test("bon de commande brouillon : filigrane sans valeur", async ({ page }) => {
  await seed(page);
  await openDoc(page, /^Commandes/, "BC-2026-000046");
  const pdf = await download(page, "bon-de-commande-brouillon");
  expect(pdf).toMatch(/BROUILLON|Brouillon/);
});

test("demande d'achat en approbation : statut en français", async ({ page }) => {
  await seed(page);
  await openDoc(page, /^Demandes/, "DA-2026-000123");
  await expect(page.getByTestId("document-detail")).toContainText("En approbation");
  await expect(page.getByTestId("document-detail")).not.toContainText("pending_approval");
  await download(page, "demande-achat");
});

test("bon de réception : date au format français", async ({ page }) => {
  await seed(page);
  await openDoc(page, /^Réceptions/, "BR-2026-000031");
  await expect(page.getByTestId("document-detail")).toContainText("20/11/2026");
  await expect(page.getByTestId("document-detail")).toContainText("Terminée");
  await download(page, "bon-de-reception");
});

test("demande de prix : une lettre par fournisseur, sans les offres des autres", async ({ page }) => {
  await seed(page);
  const rfq = { id: "rfq1", rfq_number: "DP-2026-0001", title: "Roulements concasseur", status: "sent", response_due: "2026-11-30", sent_at: "2026-11-20T09:00:00Z",
    requisition: null, lines: [{ id: "x1" }], suppliers: [{ status: "responded" }, { status: "invited" }] };
  const routes: Record<string, unknown> = {
    rfqs: [rfq], rfq_lines: [{ id: "x1", rfq_id: "rfq1", line_no: 1, description: "Roulement a rouleaux coniques 32222", quantity: 4 }],
    rfq_suppliers: [{ id: "rs1", rfq_id: "rfq1", supplier_id: "s1", status: "responded", supplier: { name: "COMAFRIQUE" } },
      { id: "rs2", rfq_id: "rfq1", supplier_id: "s2", status: "invited", supplier: { name: "CONCURRENT SARL" } }],
    rfq_comparison: [{ rfq_id: "rfq1", rfq_line_id: "x1", line_no: 1, supplier_id: "s1", supplier_name: "COMAFRIQUE", unit_price: 987654, price_xof: 987654, amount_xof: 3950616, price_rank: 1, expired: false }],
    rfq_awards: [], rfq_settings: [],
  };
  for (const [table, json] of Object.entries(routes)) await page.route(`**/rest/v1/${table}?*`, route => route.fulfill({ json: table === "rfq_settings" ? null : json }));
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Demandes de prix" }).click();
  await page.getByTestId("rfq-row").first().click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Imprimer la demande de prix pour CONCURRENT SARL" }).click()]);
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/demande-de-prix.pdf`);
  const pdf = readFileSync(path).toString("latin1");
  expect(pdf).toContain("DP-2026-0001");
  expect(pdf).toContain("CONCURRENT SARL");
  // Confidentialité de la consultation : ni le nom ni le prix d'un autre fournisseur.
  expect(pdf).not.toContain("COMAFRIQUE");
  expect(pdf).not.toMatch(/987.654|3.950.616/);
});

test("facture fournisseur en devise : montants en EUR et en XOF", async ({ page }) => {
  await seed(page);
  const inv = { id: "ai1", invoice_number: "FF-CI-2026-0042", supplier_id: "s1", supplier, invoice_date: "2026-11-21", due_date: "2027-01-05", status: "open", approval_status: "approved",
    subtotal: 655_957, tax_amount: 118_072.26, total: 774_029.26, amount_paid: 0, currency: "EUR", exchange_rate: 655.957, fx_total: 1180, journal_entry_id: null };
  await page.route("**/rest/v1/ap_invoices?*", route => route.fulfill({ json: [inv] }));
  await page.route("**/rest/v1/ap_invoice_lines?*", route => route.fulfill({ json: [{ id: "al1", invoice_id: "ai1", line_no: 1, description: "Roulement a rouleaux coniques 32222",
    quantity: 1, unit_price: 655_957, fx_unit_price: 1000, fx_net_amount: 1000, net_amount: 655_957, tax_amount: 118_072.26 }] }));
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "FF-CI-2026-0042" }).first().click();
  await expect(page.getByTestId("document-detail")).toContainText("Prix unitaire (EUR)");
  const pdf = await download(page, "facture-fournisseur-eur");
  expect(pdf).toContain("FF-CI-2026-0042");
});

test("circuit d'approbation : niveaux paramétrés par la société, devise de la société", async ({ page }) => {
  await seed(page);
  // Société en XAF : aucune pièce ni aucun écran d'achat ne doit afficher « XOF » écrit en dur.
  await page.route("**/rest/v1/tenants?*", route => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? { ...company, currency: "XAF" } : [{ ...company, currency: "XAF" }] }));
  await page.route("**/rest/v1/procurement_approval_thresholds?*", route => route.fulfill({ json: [
    { id: "t1", doc_type: "PO", level: "L1", max_amount: 5_000_000, approver: "Chef des achats", sla_hours: 24 },
    { id: "t2", doc_type: "PO", level: "L2", max_amount: null, approver: "Directeur général", sla_hours: 48 },
  ] }));
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Circuit d'approbation" }).click();
  const levels = page.getByTestId("workflow-level");
  await expect(levels).toHaveCount(2);
  await expect(levels.first()).toContainText("Chef des achats · jusqu'à 5 000 000 XAF");
  await expect(levels.nth(1)).toContainText("sans plafond");
  await expect(page.getByRole("tabpanel")).not.toContainText("Manager Direct");
  await openDoc(page, /^Commandes/, "BC-2026-000046");
  await expect(page.getByTestId("document-detail")).toContainText("Prix unitaire HT (XAF)");
  await expect(page.getByTestId("document-detail")).not.toContainText("XOF");
});

async function pdfText(file: import("@playwright/test").Download, name: string) {
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  const text = readFileSync(path).toString("latin1");
  expect(text.slice(0, 4)).toBe("%PDF");
  return text;
}

test("avis de paiement : un règlement = ses factures, retenue et net décaissé", async ({ page }) => {
  await seed(page);
  const pay = (id: string, inv: string, amount: number, wht: number) => ({ id, payment_date: "2026-11-25", amount, cash_amount: amount - wht, withholding_amount: wht,
    payment_method: "bank_transfer", reference: "VIR-2026-0099", reversal_of: null, ap_invoice_id: `i-${id}`,
    invoice: { invoice_number: inv, invoice_date: "2026-11-10", supplier: { name: "COMAFRIQUE", legal_name: "Compagnie africaine d'importation SA" } } });
  await page.route("**/rest/v1/payments?*", route => route.request().method() === "GET"
    ? route.fulfill({ json: [pay("p1", "FF-CI-2026-0042", 500_000, 25_000), pay("p2", "FF-CI-2026-0043", 300_000, 0)] }) : route.fallback());
  await page.goto("/payables/transactions");
  await page.getByRole("tab", { name: "Règlements" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ap-payment-advice").first().click()]);
  const pdf = await pdfText(file, "avis-de-paiement");
  expect(pdf).toContain("VIR-2026-0099");
  expect(pdf).toContain("FF-CI-2026-0042");
  expect(pdf).toContain("FF-CI-2026-0043");
  expect(pdf).toMatch(/775.000/); // net décaissé : 800 000 − 25 000
});

test("avance fournisseur : pièce versé / imputé / disponible", async ({ page }) => {
  await seed(page);
  await page.route("**/rest/v1/ap_supplier_advances?*", route => route.fulfill({ json: [{ id: "a1", advance_number: "ACF-2026-0007", supplier_id: "s1",
    supplier: { name: "COMAFRIQUE" }, paid_date: "2026-11-15", amount: 1_000_000, amount_applied: 400_000, amount_refunded: 0, currency: null, fx_amount: null, reference: "VIR-AV-12" }] }));
  await page.goto("/payables/transactions");
  await page.getByRole("tab", { name: "Règlements" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("supplier-advance-print").click()]);
  const pdf = await pdfText(file, "avance-fournisseur");
  expect(pdf).toContain("ACF-2026-0007");
  expect(pdf).toMatch(/600.000/); // disponible
});

test("dossier d'import : en-tête, frais (estimés / réels) et coût de revient", async ({ page }) => {
  await seed(page);
  await page.route("**/rest/v1/import_files?*", route => route.request().method() === "GET" ? route.fulfill({ json: [{ id: "f1", tenant_id: "t-1",
    file_number: "IMP-2026-0011", supplier_id: "s1", supplier: { name: "COMAFRIQUE" }, orders: [{ po_id: "po1" }], status: "arrived", incoterm: "FOB",
    transport_mode: "sea", bill_of_lading: "MSCU1234567", destination_country: "BF", tec_category: 10, created_at: "2026-11-01T00:00:00Z" }] }) : route.fallback());
  await page.route("**/rest/v1/rpc/import_file_received_lines", route => route.fulfill({ json: [{ po_line_id: "pl1", value: 2_000_000, quantity: 4 }] }));
  await page.route("**/rest/v1/import_file_costs?*", route => route.fulfill({ json: [
    { id: "c1", amount: 300_000, description: "Fret maritime", is_estimate: false, type: { code: "FRET", label: "Fret", capitalize: true }, ap: { invoice_number: "FT-88" } },
    { id: "c2", amount: 50_000, description: "Frais bancaires", is_estimate: true, type: { code: "BANQ", label: "Frais bancaires", capitalize: false }, ap: null }] }));
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Dossiers d'import" }).click();
  await page.getByTestId("import-file-row").first().getByRole("button", { name: /IMP-2026-0011/ }).click();
  const file = await downloadDocumentPreview(page, page.getByTestId("import-file-print-preview"));
  const pdf = await pdfText(file, "dossier-import");
  expect(pdf).toContain("IMP-2026-0011");
  expect(pdf).toContain("MSCU1234567");
  expect(pdf).toContain("FT-88");
  expect(pdf).toMatch(/2.300.000/); // coût de revient : 2 000 000 + fret incorporé
});

test("comparatif des offres : pièce interne, proposition et filigrane avant attribution", async ({ page }) => {
  await seed(page);
  const rfq = { id: "rfq1", rfq_number: "DP-2026-0001", title: "Roulements concasseur", status: "sent", response_due: "2026-11-30", sent_at: "2026-11-20T09:00:00Z",
    requisition: null, lines: [{ id: "x1" }], suppliers: [{ status: "responded" }, { status: "responded" }] };
  const routes: Record<string, unknown> = {
    rfqs: [rfq], rfq_lines: [{ id: "x1", rfq_id: "rfq1", line_no: 1, description: "Roulement a rouleaux coniques 32222", quantity: 4 }],
    rfq_suppliers: [{ id: "rs1", rfq_id: "rfq1", supplier_id: "s1", status: "responded", supplier: { name: "COMAFRIQUE" } },
      { id: "rs2", rfq_id: "rfq1", supplier_id: "s2", status: "responded", supplier: { name: "CONCURRENT SARL" } }],
    rfq_comparison: [
      { rfq_id: "rfq1", rfq_line_id: "x1", line_no: 1, supplier_id: "s1", supplier_name: "COMAFRIQUE", unit_price: 1000, currency: "EUR", unit_price_base: 655957, amount_base: 2623828, price_rank: 2, expired: false, lead_time_days: 30 },
      { rfq_id: "rfq1", rfq_line_id: "x1", line_no: 1, supplier_id: "s2", supplier_name: "CONCURRENT SARL", unit_price: 600000, currency: null, unit_price_base: 600000, amount_base: 2400000, price_rank: 1, expired: false, lead_time_days: 45 }],
    rfq_awards: [], rfq_settings: [],
  };
  for (const [table, json] of Object.entries(routes)) await page.route(`**/rest/v1/${table}?*`, route => route.fulfill({ json: table === "rfq_settings" ? null : json }));
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Demandes de prix" }).click();
  await page.getByTestId("rfq-row").first().click();
  const file = await downloadDocumentPreview(page, page.getByTestId("rfq-comparison-print-preview"));
  const pdf = await pdfText(file, "comparatif-offres");
  expect(pdf).toContain("DP-2026-0001");
  expect(pdf).toContain("COMAFRIQUE");
  expect(pdf).toContain("CONCURRENT SARL");
  expect(pdf).toContain("Propos"); // le moins-disant est proposé
  expect(pdf).toMatch(/BROUILLON|Brouillon/);
});

test("impression paramétrée (V160) : mentions et signatures de la société sur le bon de commande", async ({ page }) => {
  await seed(page);
  const settings = { id: "ps1", tenant_id: "t-1", print_signatures: true, po_signatures: ["Acheteur principal", "Directeur général"],
    print_po_terms: "Livraison au magasin central, du lundi au vendredi." };
  await page.route("**/rest/v1/procurement_settings?*", route => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? settings : [settings] }));
  await openDoc(page, /^Commandes/, "BC-2026-000045");
  const pdf = await download(page, "bon-de-commande-parametre");
  expect(pdf).toContain("Acheteur principal");
  expect(pdf).toContain("Livraison au magasin central");
  expect(pdf).not.toContain("mis par"); // « Émis par », libellé par défaut remplacé
});

test("impression paramétrée (V160) : signatures désactivées, aucun cadre", async ({ page }) => {
  await seed(page);
  const settings = { id: "ps1", tenant_id: "t-1", print_signatures: false, po_signatures: ["Acheteur principal"] };
  await page.route("**/rest/v1/procurement_settings?*", route => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? settings : [settings] }));
  await openDoc(page, /^Commandes/, "BC-2026-000045");
  const pdf = await download(page, "bon-de-commande-sans-signature");
  expect(pdf).not.toContain("Acheteur principal");
  expect(pdf).not.toContain("Date et signature");
});

test("paramètres d'impression des achats : saisie, contrôle des libellés, enregistrement", async ({ page }) => {
  await seed(page);
  const settings = { id: "ps1", tenant_id: "t-1", print_signatures: true };
  let patched: Record<string, unknown> | null = null;
  await page.route("**/rest/v1/procurement_settings?*", route => {
    if (route.request().method() === "PATCH") { patched = route.request().postDataJSON(); return route.fulfill({ json: [{ id: "ps1" }] }); }
    return route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? settings : [settings] });
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/procurement/settings");
  await page.getByRole("tab", { name: "Impression" }).click();
  const panel = page.getByTestId("purchase-print-settings-procurement");
  await expect(panel.getByLabel("Signatures — Bon de commande, case 1")).toHaveValue("Émis par");
  await panel.getByLabel("Mentions — Bon de commande").fill("Pénalité de retard : 1 % par semaine.");
  await panel.getByLabel("Signatures — Bon de commande, case 2").fill("");
  await expect(panel.getByRole("alert")).toContainText("vide");
  await expect(page.getByTestId("purchase-print-save-procurement")).toBeDisabled();
  await panel.getByLabel("Signatures — Bon de commande, case 2").fill("Directeur général");
  const box = await panel.getByLabel("Signatures — Bon de commande, case 2").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByTestId("purchase-print-save-procurement").click();
  await expect.poll(() => patched).not.toBeNull();
  expect(patched).toMatchObject({ print_po_terms: "Pénalité de retard : 1 % par semaine.", po_signatures: ["Émis par", "Directeur général"], print_signatures: true });
});
