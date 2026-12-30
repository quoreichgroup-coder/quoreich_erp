import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// BL-PRC-09 / BL-PRC-10 (V240), backend simulated: aged balance at a date and payment planning, at 320, 390,
// 768 and 1440 px. Checks that the page does not overflow, that the figures come from the data (treasury =
// active accounts, approved invoices only) and that the settlement offers only the configured methods.
const today = () => new Date().toISOString().slice(0, 10);
const plus = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const fournisseur = "Fournisseur international de pièces détachées avec une raison sociale très longue";

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ap.pay"] } }));
  await page.route("**/rest/v1/tenants?*", r => r.fulfill({ json: { name: "Société de démonstration", currency: "XOF" } }));
  await page.route("**/rest/v1/rpc/ap_aging_at*", async r => {
    const asOf = JSON.parse(r.request().postData() ?? "{}")._as_of;
    const rows = asOf < "2010-01-01" ? [] : [
      { kind: "invoice", document_id: "i1", document_number: "FF-1", supplier_id: "s1", supplier_name: fournisseur, document_date: plus(-50), due_date: plus(-40), total: 118000, settled: 18000, outstanding: 100000, days_overdue: 40, currency: null, fx_total: null },
      { kind: "invoice", document_id: "i2", document_number: "FF-2", supplier_id: "s1", supplier_name: fournisseur, document_date: plus(-5), due_date: plus(25), total: 50000, settled: 0, outstanding: 50000, days_overdue: 0, currency: null, fx_total: null },
      { kind: "credit_note", document_id: "c1", document_number: "AVF-1", supplier_id: "s1", supplier_name: fournisseur, document_date: plus(-3), due_date: plus(-3), total: -10000, settled: 0, outstanding: -10000, days_overdue: 0, currency: null, fx_total: null },
      { kind: "invoice", document_id: "i3", document_number: "FF-3", supplier_id: "s2", supplier_name: "Transitaire", document_date: plus(-200), due_date: plus(-120), total: 20000, settled: 0, outstanding: 20000, days_overdue: 120, currency: null, fx_total: null },
    ];
    return r.fulfill({ json: rows });
  });
  await page.route("**/rest/v1/rpc/ap_ledger_at", async r => {
    const asOf = JSON.parse(r.request().postData() ?? "{}")._as_of;
    return r.fulfill({ json: [{ payable: asOf < "2010-01-01" ? 0 : 160000, payable_pending: 0, advances: 0, advances_pending: 0 }] });
  });
  await page.route("**/rest/v1/rpc/seed_ap_defaults", r => r.fulfill({ json: null }));
  await page.route("**/rest/v1/ap_payment_methods?*", r => r.fulfill({ json: [
    { code: "CHECK", label: "Chèque", is_default: false, is_active: true },
    { code: "WIRE", label: "Virement bancaire", is_default: true, is_active: true },
    { code: "CASH", label: "Espèces", is_default: false, is_active: false },
  ] }));
  await page.route("**/rest/v1/bank_accounts?*", r => r.fulfill({ json: [
    { id: "b1", name: "Banque principale", currency: "XOF", account_type: "bank", balance: 1200000, opening_balance: 0, is_active: true, is_default: true },
    { id: "b2", name: "Caisse fermée", currency: "XOF", account_type: "cash", balance: 999999, opening_balance: 0, is_active: false, is_default: false },
    { id: "b3", name: "Compte en euros", currency: "EUR", account_type: "bank", balance: 5000, opening_balance: 0, is_active: true, is_default: false },
  ] }));
  await page.route("**/rest/v1/suppliers?*", r => r.fulfill({ json: [{ id: "s1", name: fournisseur }, { id: "s2", name: "Transitaire" }] }));
  const inv = (o: Record<string, unknown>) => ({ supplier_id: "s1", supplier: { id: "s1", name: fournisseur }, total: 100, amount_paid: 0,
    status: "open", approval_status: "approved", invoice_date: plus(-10), created_at: `${today()}T08:00:00Z`, currency: null, ...o });
  await page.route("**/rest/v1/ap_invoices?*", r => r.fulfill({ json: [
    inv({ id: "i1", invoice_number: "FF-1", total: 118000, amount_paid: 18000, due_date: plus(-40) }),
    inv({ id: "i2", invoice_number: "FF-2", total: 50000, due_date: plus(3) }),
    inv({ id: "i4", invoice_number: "FF-BROUILLON", total: 777777, due_date: plus(2), status: "draft", approval_status: "draft" }),
  ] }));
  // V625 : la planification lit les échéances des factures approuvées, chacune à sa date.
  const echeance = (o: Record<string, unknown>) => ({ supplier_id: "s1", installment_no: 1, settled: 0, currency: null, status: "open", approval_status: "approved", ...o });
  await page.route("**/rest/v1/ap_installment_status?*", r => {
    expect(new URL(r.request().url()).searchParams.get("approval_status"), "les brouillons ne sont pas demandés").toBe("eq.approved");
    return r.fulfill({ json: [
      echeance({ invoice_id: "i1", invoice_number: "FF-1", amount: 118000, settled: 18000, outstanding: 100000, due_date: plus(-40) }),
      echeance({ invoice_id: "i2", invoice_number: "FF-2", amount: 50000, outstanding: 50000, due_date: plus(3) }),
    ] });
  });
});

async function contained(page: Page) {
  expect(await page.locator("main").evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}
const WIDTHS = [320, 390, 768, 1440];

test("balance âgée à date : tranches, rapprochement 401, date sans dette, sans débordement", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.goto("/payables/reporting");
  const tableau = page.getByRole("table", { name: "Balance âgée par fournisseur" });
  await expect(page.getByTestId("ap-aging-total")).toHaveText("160 000");
  await expect(page.getByTestId("ap-aging-reconciliation")).toContainText("Écart 0 XOF (concordant)");
  // Non échu 50 000 − avoir 10 000 = 40 000 ; 31-60 j : 100 000 ; +90 j : 20 000.
  await expect(tableau.locator("tfoot")).toContainText("40 000");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await contained(page);
    await info.attach(`balance-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  }
  await page.getByLabel("Tranches de retard (jours)").fill("15 45");
  await expect(tableau.locator("thead")).toContainText("16-45 j");
  await page.getByLabel("Date de la balance").fill("2000-01-31");
  await expect(tableau).toContainText("Aucune dette ouverte à cette date");
});

test("planification : trésorerie réelle, factures approuvées, modes paramétrés, sans débordement", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.goto("/payables/payment-planning");
  await expect(page.getByTestId("ap-planning-cash")).toContainText("1 200 000 XOF");
  await expect(page.getByTestId("ap-planning-cash")).toContainText("1 compte actif en XOF · 1 compte en devise non additionné");
  const lignes = page.getByRole("table", { name: "Échéancier de paiement" }).locator("tbody tr");
  await expect(lignes).toHaveCount(2);
  await expect(page.getByRole("table", { name: "Échéancier de paiement" })).not.toContainText("FF-BROUILLON");
  await expect(page.getByTestId("ap-planning-week")).toContainText("150 000 XOF");
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await contained(page);
    await info.attach(`planification-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  }
  await page.getByRole("button", { name: "Payer" }).first().click();
  const modes = await page.getByRole("dialog").locator("#st-method option").allInnerTexts();
  expect(modes).toEqual(["Virement bancaire", "Chèque"]);
});

const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };

async function enAnglais(page: Page) {
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexteAnglais }));
  await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
}

// Planification et paramètres traduits : aucun texte français ni clé brute, sans débordement à 390 px.
const CLE_BRUTE = /\bpayables[.:][a-z_.]+\b/;
for (const width of [1440, 390]) {
  test(`transactions, planification, rapports et paramètres fournisseurs en anglais à ${width}px`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 900 });
    await enAnglais(page);
    await page.goto("/payables/payment-planning", { waitUntil: "networkidle" });
    await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
    await expect(page.getByRole("heading", { name: "Payment planning" }).first()).toBeVisible();
    await expect(page.getByTestId("ap-planning-cash")).toContainText("1 active account in XOF · 1 foreign-currency account not added");
    await expect(page.getByRole("table", { name: "Payment schedule" }).locator("tbody tr")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Pay invoice FF-1" })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(CLE_BRUTE);
    await contained(page);
    await info.attach(`planning-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.goto("/payables/transactions", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Accounts payable: transactions" }).first()).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Invoices \(\d+\)$/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pay", exact: true }).first()).toBeVisible();
    await expect(page.locator("main")).not.toContainText(CLE_BRUTE);
    await contained(page);
    await info.attach(`transactions-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("tab", { name: "Payments", exact: true }).click();
    await expect(page.getByRole("table", { name: "Supplier payments" })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(CLE_BRUTE);

    await page.goto("/payables/reporting", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Supplier reports" }).first()).toBeVisible();
    const balance = page.getByRole("table", { name: "Aged payables by supplier" });
    await expect(balance.locator("thead")).toContainText("Current");
    await expect(balance.locator("thead")).toContainText("1-30 d");
    await expect(page.getByTestId("ap-aging-reconciliation")).toContainText(/Aged balance|Computing/);
    await page.getByRole("tab", { name: "Supplier performance" }).click();
    await expect(page.getByRole("table", { name: "Supplier performance" })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(CLE_BRUTE);
    await contained(page);
    await info.attach(`reporting-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.goto("/payables/settings", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: "Accounts payable settings" }).first()).toBeVisible();
    await expect(page.getByLabel("Purchase order required")).toBeVisible();
    await expect(page.getByLabel("Payment terms start")).toContainText("Invoice date");
    await page.getByRole("tab", { name: "Approval" }).click();
    const seuils = page.getByTestId("approval-thresholds-ap");
    await expect(seuils.getByRole("heading", { name: "Approval thresholds" })).toBeVisible();
    await expect(seuils).toContainText(/Add the level|Changes require the right “ap\.settings”/);
    await expect(page.locator("main")).not.toContainText(/\bsettings[.:][a-z_.]+\b/);
    // V614 : l'onglet Numérotation, sans effet, est retiré ; le registre transverse le remplace.
    await expect(page.getByRole("tab", { name: "Numbering" })).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(CLE_BRUTE);
    await contained(page);
    await info.attach(`settings-en-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  });
}
