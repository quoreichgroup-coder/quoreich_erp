import { mkdirSync, copyFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { downloadDocumentPreview } from "./fixtures/document-preview";

// Impressions des pièces de vente : chaque PDF est téléchargé puis conservé dans
// output/ventes-impressions pour relecture humaine de sa mise en page.

const OUT = "output/ventes-impressions";
const company = {
  name: "QUOREICH TEST", legal_name: "Société burkinabè de distribution de matériels agricoles et industriels SARL",
  address: "Avenue Kwame Nkrumah, secteur 4, 01 BP 1234 Ouagadougou 01, Burkina Faso", phone: "+226 25 30 00 00", email: "contact@quoreich.bf",
  rccm: "BF-OUA-2019-B-12345", tax_id: "00012345A", tax_regime: "Réel normal d'imposition (RNI)", tax_office: "DGE Ouagadougou",
  bank_details: "Coris Bank International — BF042 01001 012345678901 23 — BIC CORIBFBF",
};
const customer = { id: "c1", name: "Mines et carrières du Sahel SA", credit_limit: 0, payment_terms: 30, address: "Zone industrielle de Kossodo, Ouagadougou", tax_id: "00098765B", phone: "+226 70 11 22 33", email: "achats@mcs.bf" };
const invoices = [
  { id: "i1", invoice_number: "FAC-2026-000987", customer_id: "c1", customer, invoice_date: "2026-11-09", due_date: "2026-12-09", status: "partially_paid", subtotal: 1_250_000, tax_amount: 207_000, total: 1_457_000, amount_paid: 400_000, journal_entry_id: null },
  { id: "i2", invoice_number: "FAC-2026-000988", customer_id: "c1", customer, invoice_date: "2026-11-10", due_date: "2026-12-10", status: "sent", subtotal: 743_672.5, tax_amount: 133_861.05, total: 877_533.55, amount_paid: 0, currency: "USD", exchange_rate: 602.5, fx_subtotal: 1234.32, fx_tax_amount: 222.17, fx_total: 1456.49, journal_entry_id: null },
  { id: "i3", invoice_number: "BROUILLON-1a2b3c4d", customer_id: "c1", customer, invoice_date: "2026-11-20", due_date: "2026-12-20", status: "draft", subtotal: 1_250_000, tax_amount: 207_000, total: 1_457_000, amount_paid: 0, journal_entry_id: null },
];
const linesXof = [
  { id: "l1", line_no: 1, description: "Groupe électrogène diesel 60 kVA insonorisé, livré et installé sur site, mise en service comprise", quantity: 1, unit_price: 950_000, discount_pct: 0, net_amount: 950_000, tax_amount: 171_000, tax_code_id: "t18", tax_code: { code: "TVA18", rate: 18 } },
  { id: "l2", line_no: 2, description: "Contrat de maintenance préventive (12 mois)", quantity: 12, unit_price: 25_000, discount_pct: 0, net_amount: 300_000, tax_amount: 36_000, tax_code_id: "t12", tax_code: { code: "TVA12", rate: 12 } },
];
const linesUsd = [
  { id: "u1", line_no: 1, description: "Pompe immergée", quantity: 2, unit_price: 371_836.25, fx_unit_price: 617.16, fx_net_amount: 1234.32, discount_pct: 0, net_amount: 743_672.5, tax_amount: 133_861.05, tax_code_id: "t18", tax_code: { code: "TVA18", rate: 18 } },
];

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ar.view", "ar.invoice", "ar.receipt", "ar.credit_note"] } }));
  await page.route("**/rest/v1/tenants?*", route => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? company : [company] }));
  await page.route("**/rest/v1/ar_invoices?*", route => route.fulfill({ json: invoices }));
  await page.route("**/rest/v1/customers?*", route => route.fulfill({ json: [customer] }));
  // V158 : mentions et signatures paramétrées par la société (texte ASCII pour pouvoir le retrouver dans le PDF).
  const object = (json: unknown) => (route: import("@playwright/test").Route) => route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? json : [json] });
  await page.route("**/rest/v1/ar_general_settings?*", object({ tenant_id: "t-1", late_payment_interest_pct: 1.5, grace_period_days: 5,
    print_invoice_terms: "Reserve de propriete jusqu au paiement integral", print_credit_note_terms: "Avoir imputable sur les prochaines factures" }));
  await page.route("**/rest/v1/sales_settings?*", object({ tenant_id: "t-1", print_signatures: false, print_quote_terms: "Prix fermes et non revisables",
    print_order_terms: "Commande ferme", print_delivery_terms: "Verifier la marchandise a la reception" }));
  await page.route("**/rest/v1/ar_invoice_lines?*", route => {
    const url = decodeURIComponent(route.request().url());
    return route.fulfill({ json: url.includes("i2") ? linesUsd : linesXof });
  });
}

async function download(page: Page, name: string) {
  const file = await downloadDocumentPreview(page, page.getByTestId("btn-document-pdf").first());
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  const bytes = (await import("node:fs")).readFileSync(path);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  return bytes.toString("latin1");
}

for (const width of [375, 1280]) {
  test(`aperçu PDF utilisable à ${width}px sans débordement`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    await page.goto("/receivables/transactions");
    await page.getByRole("button", { name: "FAC-2026-000987", exact: true }).click();
    const trigger = page.getByTestId("btn-document-pdf").first();
    await trigger.click();
    const preview = page.getByRole("dialog").filter({ has: page.getByRole("link", { name: "Télécharger le PDF", exact: true }) });
    await expect(preview.getByTitle(/^Aperçu PDF/)).toBeVisible();
    // L'animation d'ouverture (zoom et glissement) décale la fenêtre : on mesure la position finale.
    await preview.evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {}))); });
    const bounds = await preview.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(800);
    for (const action of await preview.getByRole("link").all()) {
      await expect(action).toBeVisible();
      if (width < 640) expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: testInfo.outputPath(`apercu-${width}.png`) });
    await preview.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(trigger).toBeFocused();
  });
}

for (const [id, name] of [["FAC-2026-000987", "facture-xof"], ["FAC-2026-000988", "facture-usd"], ["BROUILLON-1a2b3c4d", "facture-brouillon"]] as const) {
  test(`impression navigateur ${name}`, async ({ page }) => {
    await seed(page);
    await page.goto("/receivables/transactions");
    await page.getByRole("button", { name: id, exact: true }).click();
    await expect(page.getByTestId("document-detail")).toBeVisible();
    await expect(page.getByTestId("document-detail").getByText(/Groupe électrogène|Pompe immergée/)).toBeVisible();
    const pdf = await download(page, name);
    expect(pdf).toContain("Reserve de propriete jusqu au paiement integral");
    expect(pdf).toContain("1,5 %");
  });
}

const vente = (code: string, rate: number) => ({ code, rate });
const quoteLines = [
  { id: "ql1", description: "Groupe électrogène diesel 60 kVA insonorisé", quantity: 1, unit_price: 950_000, discount_pct: 5, total: 902_500, tax_amount: 162_450, tax_code: vente("TVA18", 18), quantity_ordered: 0 },
  { id: "ql2", description: "Câble armé 4 × 16 mm² (mètre)", quantity: 40, unit_price: 2_500, discount_pct: 0, total: 100_000, tax_amount: 18_000, tax_code: vente("TVA18", 18), quantity_ordered: 0 },
];
const sales = {
  quotations: [{ id: "q1", quote_number: "DEV-2026-000123", customer_id: "c1", customer, quote_date: "2026-11-02", valid_until: "2026-12-02", status: "sent", total: 1_002_500, tax_amount: 180_450, total_ttc: 1_182_950 }],
  sales_orders: [{ id: "o1", so_number: "CMD-2026-000045", customer_id: "c1", customer, quotation: { quote_number: "DEV-2026-000123" }, order_date: "2026-11-05", status: "confirmed", currency: "EUR", exchange_rate: 655.957, total: 950_000, tax_amount: 171_000, total_ttc: 1_121_000 }],
  delivery_notes: [{ id: "d1", dn_number: "BL-2026-000031", customer_id: "c1", customer, sales_order: { so_number: "CMD-2026-000045" }, so_id: "o1", delivery_date: "2026-11-08", status: "completed", ar_invoice_id: null }],
  quote_lines: quoteLines,
  so_lines: [{ id: "sl1", description: "Groupe électrogène diesel 60 kVA insonorisé", quantity: 1, unit_price: 950_000, fx_unit_price: 1448.28, discount_pct: 0, total: 950_000, fx_total: 1448.28, tax_amount: 171_000, fx_tax_amount: 260.69, tax_code: vente("TVA18", 18), quantity_delivered: 1 }],
  dn_lines: [{ id: "dl1", description: "Groupe électrogène diesel 60 kVA insonorisé", quantity: 1, unit_price: 950_000, total: 950_000, tax_amount: 171_000, quantity_returned: 0 },
    { id: "dl2", description: "Câble armé 4 × 16 mm² (mètre)", quantity: 40, unit_price: 2_500, total: 100_000, tax_amount: 18_000, quantity_returned: 5 }],
};

for (const [tab, number, name] of [["Devis", "DEV-2026-000123", "devis"], ["Commandes", "CMD-2026-000045", "commande-eur"], ["Livraisons", "BL-2026-000031", "bon-de-livraison"]] as const) {
  test(`impression navigateur ${name}`, async ({ page }) => {
    await seed(page);
    for (const [table, json] of Object.entries(sales)) await page.route(`**/rest/v1/${table}?*`, route => route.fulfill({ json }));
    await page.goto("/sales/transactions");
    await page.getByRole("tab", { name: new RegExp(`^${tab}`) }).click();
    await page.getByRole("tabpanel").getByText(number, { exact: true }).first().click();
    await expect(page.getByTestId("document-detail")).toBeVisible();
    await expect(page.getByTestId("document-detail").getByText(/Groupe électrogène/)).toBeVisible();
    const pdf = await download(page, name);
    expect(pdf).toContain({ devis: "Prix fermes et non revisables", "commande-eur": "Commande ferme", "bon-de-livraison": "Verifier la marchandise a la reception" }[name]);
    expect(pdf, "cadres de signature désactivés par la société").not.toContain("Date et signature");
  });
}

const creditNote = { id: "cn1", credit_note_number: "AV-2026-0001", invoice_id: "i1", customer_id: "c1", invoice: { invoice_number: "FAC-2026-000987" }, customer,
  credit_date: "2026-11-16", reason: "Câble endommagé à la livraison", subtotal: 12_500, tax_amount: 2_250, total: 14_750, amount_allocated: 14_750,
  lines: [{ line_no: 1, description: "Câble armé 4 × 16 mm² (mètre)", quantity: 5, unit_price: 2_500, discount_pct: 0, net_amount: 12_500, tax_amount: 2_250, tax_code: vente("TVA18", 18) }] };
const customerReturn = { id: "r1", return_number: "RET-2026-0001", customer, delivery: { dn_number: "BL-2026-000031", ar_invoice_id: "i1" }, credit_note: { credit_note_number: "AV-2026-0001" },
  return_date: "2026-11-15", reason: "Câble endommagé à la livraison", status: "completed",
  lines: [{ description: "Câble armé 4 × 16 mm² (mètre)", quantity: 5, unit_price: 2_500, unit_cost: 1_700 }] };

test("impression navigateur avoir", async ({ page }) => {
  await seed(page);
  await page.route("**/rest/v1/ar_credit_notes?*", route => route.fulfill({ json: [creditNote] }));
  await page.goto("/receivables/transactions?tab=credit-notes");
  await page.getByText("AV-2026-0001", { exact: true }).first().click();
  await expect(page.getByTestId("document-detail")).toBeVisible();
  await download(page, "avoir");
});

test("impression navigateur retour client", async ({ page }) => {
  await seed(page);
  await page.route("**/rest/v1/customer_returns?*", route => route.fulfill({ json: [customerReturn] }));
  await page.goto("/sales/transactions");
  await page.getByRole("tab", { name: /^Retours/ }).click();
  await page.getByText("RET-2026-0001", { exact: true }).first().click();
  await expect(page.getByTestId("document-detail")).toBeVisible();
  await expect(page.getByTestId("document-detail")).not.toContainText("Coût de rentrée");
  await download(page, "retour-client");
});
