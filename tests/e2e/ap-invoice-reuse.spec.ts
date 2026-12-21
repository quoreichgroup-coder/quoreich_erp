import { test, expect, ALL_PERMISSIONS, E2E_TENANT_ID, type Page } from "./fixtures/test";

const sourceLine = (po: string) => ({ po_line_id: `line-${po}`, description: `Matériel ${po}`, unit_cost: 1000, base_unit_cost_text: "1000", ordered: 5, received: 3, invoiced: 0, remaining: 3,
  currency: "XOF", item_id: null, price_amount: "1000", price_currency: "XOF", price_source: "manual" });
test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ap.invoice", "ap.settings", "ap.pay"] } }));
  await page.route("**/rest/v1/tenants?*", r => r.fulfill({ json: { id: E2E_TENANT_ID, name: "Société test", currency: "XOF" } }));
  await page.route("**/rest/v1/suppliers?*", r => r.fulfill({ json: [
    { id: "supplier-a", tenant_id: E2E_TENANT_ID, name: "Fournisseur 45 jours", payment_terms: 45, status: "active" },
    { id: "supplier-cash", tenant_id: E2E_TENANT_ID, name: "Fournisseur comptant", payment_terms: 0, status: "active" },
  ] }));
  await page.route("**/rest/v1/purchase_orders?*", r => r.fulfill({ json: ["A", "B"].map(id => ({ id, tenant_id: E2E_TENANT_ID, supplier_id: "supplier-a", po_number: `BC-${id}`, order_date: "2026-12-01", status: "received", currency: "XOF", total: 5000 })) }));
  await page.route("**/rest/v1/ap_invoices?*", r => r.fulfill({ json: [] }));
  await page.route("**/rest/v1/rpc/document_item_page", r => r.fulfill({ json: r.request().postDataJSON()._after ? [] : [{ id: "item-1", code: "ART-1", name: "Service référencé", unit: "u", item_type: "service" }] }));
  await page.route("**/rest/v1/rpc/resolve_item_price", r => r.fulfill({ json: { matched: true, amount: "25000", currency: "XOF", unit: "u", source: "supplier_item", supplier_item_id: "supplier-price" } }));
  await page.route("**/rest/v1/rpc/ap_po_lines_to_invoice", r => r.fulfill({ json: [sourceLine(r.request().postDataJSON()._po)] }));
});

async function create(page: Page) {
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Fournisseur *", { exact: true }).selectOption("supplier-a");
  return dialog;
}

test("l’article reprend son libellé et son prix fournisseur", async ({ page }) => {
  const dialog = await create(page);
  await dialog.getByLabel("Article ligne 1").selectOption("item-1");
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Service référencé");
  await expect(dialog.getByLabel("Prix unitaire ligne 1")).toHaveValue("25000");
});

test("l’échéance suit la date et les conditions du fournisseur, avec dérogation conservée", async ({ page }) => {
  const dialog = await create(page);
  await dialog.locator("#ap-invoice-field-3").fill("2026-12-05");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2027-01-19");
  await dialog.locator("#ap-invoice-field-4").fill("2027-02-01");
  await dialog.locator("#ap-invoice-field-3").fill("2026-12-10");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2027-02-01");
  await dialog.getByRole("button", { name: "Reprendre le délai fournisseur" }).click();
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2027-01-24");
  await dialog.getByLabel("Fournisseur *", { exact: true }).selectOption("supplier-cash");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2026-12-10");
});

test("la commande remplit une facture vide et transmet les références sans ressaisie", async ({ page }) => {
  let payload: any;
  await page.route("**/rest/v1/rpc/save_document_draft", r => { payload = r.request().postDataJSON(); return r.fulfill({ json: { id: "created" } }); });
  const dialog = await create(page);
  await dialog.locator("#ap-invoice-field-3").fill("2026-12-05");
  await dialog.getByLabel("Commande d'origine").selectOption("A");
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Matériel A");
  await expect(dialog.getByLabel("Quantité ligne 1")).toHaveValue("3");
  await expect(dialog.getByLabel("Prix unitaire ligne 1")).toHaveValue("1000");
  await dialog.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]")).toContainText("Saisissez le numéro inscrit sur la facture du fournisseur");
  expect(payload, "aucun numéro inventé : rien n'est enregistré").toBeUndefined();
  await dialog.getByLabel("N° Facture").fill(" F-2026-118 ");
  await dialog.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(payload._expected_tenant).toBe(E2E_TENANT_ID);
  expect(payload._header).toMatchObject({ supplier_id: "supplier-a", po_id: "A", invoice_number: "F-2026-118", due_date: "2027-01-19" });
  expect(payload._lines[0]).toMatchObject({ description: "Matériel A", quantity: 3, unit_price: "1000", price_amount: "1000", price_currency: "XOF", po_line_id: "line-A" });
});

test("une commande ne remplace pas les lignes déjà modifiées", async ({ page }) => {
  const dialog = await create(page);
  await dialog.getByLabel("Libellé ligne 1").fill("Saisie à conserver");
  await dialog.getByLabel("Prix unitaire ligne 1").fill("1250");
  await dialog.getByLabel("Commande d'origine").selectOption("A");
  await expect(dialog.getByText(/Matériel A.*à facturer/)).toBeVisible();
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Saisie à conserver");
  await expect(dialog.getByLabel("Prix unitaire ligne 1")).toHaveValue("1250");
  await dialog.getByRole("button", { name: "Reprendre les lignes reçues non facturées" }).click();
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Matériel A");
});

test("une réponse de l’ancienne commande ne remplace pas la nouvelle sélection", async ({ page }) => {
  let releaseA: (() => void) | undefined;
  await page.route("**/rest/v1/rpc/ap_po_lines_to_invoice", async r => {
    const po = r.request().postDataJSON()._po;
    if (po === "A") await new Promise<void>(resolve => { releaseA = resolve; });
    await r.fulfill({ json: [sourceLine(po)] });
  });
  const dialog = await create(page);
  await dialog.getByLabel("Commande d'origine").selectOption("A");
  await expect.poll(() => Boolean(releaseA)).toBe(true);
  await dialog.getByLabel("Commande d'origine").selectOption("B");
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Matériel B");
  releaseA!();
  await expect(dialog.getByLabel("Commande d'origine")).toHaveValue("B");
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Matériel B");
});

test("l’échec des lignes est visible et la reprise reste explicite", async ({ page }) => {
  let reads = 0;
  await page.route("**/rest/v1/rpc/ap_po_lines_to_invoice", r => ++reads === 1
    ? r.fulfill({ status: 503, json: { message: "Lecture temporairement indisponible", code: "XX000" } })
    : r.fulfill({ json: [sourceLine("A")] }));
  const dialog = await create(page);
  await dialog.getByLabel("Commande d'origine").selectOption("A");
  await expect(dialog.getByRole("alert")).toContainText("Lignes de commande indisponibles");
  await expect(dialog.getByRole("button", { name: "Créer", exact: true })).toBeDisabled();
  expect(reads).toBe(1);
  await dialog.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Matériel A");
  expect(reads).toBe(2);
});

test("l’échec fournisseur reste visible jusqu’à la reprise explicite", async ({ page }) => {
  let reads = 0;
  await page.route("**/rest/v1/suppliers?*", r => ++reads === 1
    ? r.fulfill({ status: 503, json: { message: "Référentiel temporairement indisponible", code: "XX000" } })
    : r.fulfill({ json: [{ id: "supplier-a", tenant_id: E2E_TENANT_ID, name: "Fournisseur 45 jours", payment_terms: 45, status: "active" }] }));
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("Fournisseurs indisponibles");
  await expect(dialog.getByLabel("Fournisseur *", { exact: true })).toBeDisabled();
  expect(reads).toBe(1);
  await dialog.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(dialog.getByLabel("Fournisseur *", { exact: true })).toBeEnabled();
  expect(reads).toBe(2);
});

test("un brouillon existant conserve son échéance et ses lignes", async ({ page }) => {
  await page.route("**/rest/v1/ap_invoices?*", r => r.fulfill({ json: [{ id: "draft", tenant_id: E2E_TENANT_ID, supplier_id: "supplier-a", supplier: { name: "Fournisseur 45 jours" },
    invoice_number: "FF-DRAFT", invoice_date: "2026-12-01", due_date: "2027-02-15", subtotal: 1000, tax_amount: 0, total: 1000, amount_paid: 0, status: "draft", approval_status: "draft" }] }));
  await page.route("**/rest/v1/ap_invoice_lines?*", r => r.fulfill({ json: [{ id: "line-draft", invoice_id: "draft", line_no: 1, description: "Service existant", quantity: 1, unit_price: 1000, discount_pct: 0, tax_code_id: null }] }));
  await page.goto("/payables/transactions");
  await page.locator("tr").filter({ hasText: "FF-DRAFT" }).getByRole("button", { name: "Modifier", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2027-02-15");
  await expect(dialog.getByLabel("Libellé ligne 1")).toHaveValue("Service existant");
});

test("une ligne peut être imputée sur un compte d’immobilisation, transmis à l’enregistrement", async ({ page }) => {
  let payload: any;
  await page.route("**/rest/v1/gl_accounts?*", r => r.fulfill({ json: [
    { id: "acc-6011", tenant_id: E2E_TENANT_ID, code: "6011", name: "Achats de marchandises", account_type: "expense", is_active: true },
    { id: "acc-2441", tenant_id: E2E_TENANT_ID, code: "2441", name: "Matériel de bureau", account_type: "asset", is_active: true },
    { id: "acc-2844", tenant_id: E2E_TENANT_ID, code: "2844", name: "Amortissements du matériel", account_type: "asset", is_active: true },
  ] }));
  await page.route("**/rest/v1/rpc/save_document_draft", r => { payload = r.request().postDataJSON(); return r.fulfill({ json: { id: "created" } }); });
  const dialog = await create(page);
  await dialog.getByLabel("Libellé ligne 1").fill("Ordinateur portable");
  await dialog.getByLabel("Prix unitaire ligne 1").fill("750000");
  await dialog.getByText("Imputer certaines lignes sur un autre compte").click();
  const account = dialog.getByLabel("Compte d'imputation ligne 1");
  await expect(account.locator("option", { hasText: "2844" })).toHaveCount(0);
  await account.selectOption("acc-2441");
  await dialog.getByLabel("Montant TTC de la facture").fill("750000");
  await dialog.getByLabel("N° Facture").fill("F-2026-119");
  await dialog.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(payload._lines[0]).toMatchObject({ description: "Ordinateur portable", expense_account_id: "acc-2441" });
});
