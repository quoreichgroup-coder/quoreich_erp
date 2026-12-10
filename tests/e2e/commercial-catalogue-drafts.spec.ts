import { ALL_PERMISSIONS, expect, test, type Locator, type Page } from "./fixtures/test";

const company = "t-1";
const item = { id: "article-devis", code: "CAT-017", name: "Roulement calibré", unit: "kg", item_type: "stock" };
const noTariff = { id: "sans-tarif", name: "Fournisseur sans tarif", currency: "EUR" };
const priced = { id: "avec-tarif", name: "Fournisseur avec tarif", currency: "EUR" };
const buyer = { id: "client", name: "Client de recette", currency: "EUR", status: "active" };
const supplierPrice = "12345678901234.9876";
const salePrice = "90071992547409.91";
type JsonObject = Record<string, unknown>;
type DocumentLine = JsonObject & { quantity: string | number; unit_cost?: string; unit_price?: string };
type DraftRequest = JsonObject & { _lines: DocumentLine[] };
type PriceRequest = { _item_id: string; _side: string; _supplier_id: string | null; _currency: string; _quantity: string };

async function mockCatalogue(page: Page) {
  const lookups: PriceRequest[] = [];
  await page.route("**/rest/v1/rpc/my_access", (route) => route.fulfill({
    json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.order", "procurement.requisition"] },
  }));
  await page.route("**/rest/v1/tenants?*", (route) => route.fulfill({
    json: { id: company, name: "Société de recette", currency: "XOF" },
  }));
  await page.route("**/rest/v1/rpc/document_item_page", (route) => {
    const args = route.request().postDataJSON();
    expect(args._expected_tenant).toBe(company);
    return route.fulfill({ json: args._after ? [] : [item] });
  });
  await page.route("**/rest/v1/rpc/resolve_item_price", (route) => {
    const args: PriceRequest = route.request().postDataJSON();
    lookups.push(args);
    if (args._side === "purchase" && args._supplier_id !== priced.id) {
      return route.fulfill({ json: { matched: false, amount: null, currency: null, unit: null, source: null, supplier_item_id: null, reason: "missing_price" } });
    }
    const purchase = args._side === "purchase";
    return route.fulfill({ json: { matched: true, amount: purchase ? supplierPrice : salePrice, currency: "EUR", unit: item.unit,
      source: purchase ? "supplier_item" : "sales_default", supplier_item_id: purchase ? "tarif-017" : null, reason: null } });
  });
  return lookups;
}

async function chooseArticle(form: Locator) {
  const article = form.getByLabel("Article ligne 1");
  await expect(article.getByRole("option", { name: /CAT-017/ })).toHaveCount(1);
  await article.selectOption(item.id);
}

const purchaseLine = {
  item_id: item.id, description: item.name, unit_cost: supplierPrice, price_amount: supplierPrice,
  price_currency: "EUR", price_unit: item.unit, price_source: "supplier_item", supplier_item_id: "tarif-017",
};
const salesLine = {
  item_id: item.id, description: item.name, unit_price: salePrice, price_amount: salePrice,
  price_currency: "EUR", price_unit: item.unit, price_source: "sales_default", supplier_item_id: null,
};

test("une commande fournisseur garde le tarif accepté après reprise du brouillon", async ({ page }, info) => {
  const lookups = await mockCatalogue(page);
  const saves: DraftRequest[] = [];
  await page.route("**/rest/v1/suppliers?*", (route) => route.fulfill({ json: [noTariff, priced] }));
  await page.route("**/rest/v1/rpc/save_document_draft", (route) => {
    saves.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: "commande", status: "draft" } });
  });
  await page.route("**/rest/v1/purchase_orders?*", (route) => {
    const created = saves[0];
    if (!created) return route.fulfill({ json: [] });
    const line = created._lines[0];
    return route.fulfill({ json: [{ ...(created._header as JsonObject), id: "commande", po_number: "BC-RECETTE",
      status: "draft", supplier: { name: priced.name }, lines: [{ ...line, id: "ligne-commande",
        quantity: Number(line.quantity), quantity_text: String(line.quantity), unit_cost: Number(line.unit_cost),
        fx_unit_cost: Number(line.unit_cost), currency_price_text: line.unit_cost }] }] });
  });

  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Nouvelle commande fournisseur" });
  const supplier = form.getByLabel("Fournisseur", { exact: true });
  await supplier.selectOption(noTariff.id);
  await chooseArticle(form);
  const unitPrice = form.getByLabel("Prix unitaire ligne 1");
  await expect(form.getByText("Aucun tarif renseigné")).toBeVisible();
  await expect(unitPrice).toHaveValue("");
  await form.getByRole("button", { name: "Créer la commande" }).click();
  await expect(form.getByRole("alert")).toContainText("prix unitaire requis");
  expect(saves).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("achat-prix-absent.png") });

  await supplier.selectOption(priced.id);
  await form.getByLabel(/Cours/).fill("1");
  await form.getByRole("button", { name: "Consulter le prix" }).click();
  await expect(unitPrice).toHaveValue("");
  await form.getByRole("button", { name: "Appliquer " + supplierPrice + " EUR / kg" }).click();
  await expect(unitPrice).toHaveValue(supplierPrice);
  expect(lookups).toEqual(expect.arrayContaining([
    expect.objectContaining({ _item_id: item.id, _side: "purchase", _supplier_id: noTariff.id, _currency: "EUR" }),
    expect.objectContaining({ _item_id: item.id, _side: "purchase", _supplier_id: priced.id, _currency: "EUR" }),
  ]));
  await form.getByRole("button", { name: "Créer la commande" }).click();
  await expect(form).toBeHidden();
  expect(saves[0]).toMatchObject({ _kind: "PO", _id: null, _expected_tenant: company,
    _header: { supplier_id: priced.id, currency: "EUR" }, _lines: [purchaseLine] });

  await page.getByRole("tab", { name: /^Commandes/ }).first().click();
  await page.getByRole("row").filter({ hasText: "BC-RECETTE" }).getByRole("button", { name: "Modifier" }).click();
  const edit = page.getByRole("dialog", { name: "Modifier la commande BC-RECETTE" });
  await expect(edit.getByLabel("Article ligne 1")).toHaveValue(item.id);
  await expect(edit.getByLabel("Prix unitaire ligne 1")).toHaveValue(supplierPrice);
  await expect(edit.getByLabel("Devise", { exact: true })).toHaveValue("EUR");
  await page.screenshot({ path: info.outputPath("achat-brouillon-repris.png") });
  await edit.getByRole("button", { name: "Enregistrer" }).click();
  await expect(edit).toBeHidden();
  expect(saves[1]).toMatchObject({ _kind: "PO", _id: "commande", _header: { currency: "EUR" }, _lines: [purchaseLine] });
});

test("un devis garde le prix de vente accepté après reprise du brouillon", async ({ page }, info) => {
  const lookups = await mockCatalogue(page);
  const saves: DraftRequest[] = [];
  await page.route("**/rest/v1/customers?*", (route) => route.fulfill({ json: [buyer] }));
  await page.route(/\/rest\/v1\/rpc\/(create|update)_sales_quotation$/, (route) => {
    saves.push(route.request().postDataJSON());
    return route.fulfill({ json: "devis" });
  });
  await page.route("**/rest/v1/quotations?*", (route) => {
    const created = saves[0];
    return route.fulfill({ json: created ? [{ id: "devis", quote_number: "DV-RECETTE", status: "draft",
      customer_id: buyer.id, customer: buyer, currency: "EUR", exchange_rate: 1, total: Number(salePrice),
      quote_date: created._quote_date, valid_until: created._valid_until }] : [] });
  });
  await page.route("**/rest/v1/quote_lines?*", (route) => {
    const line = saves[0]._lines[0];
    return route.fulfill({ json: [{ ...line, id: "ligne-devis", quantity: Number(line.quantity),
      quantity_text: String(line.quantity), unit_price: Number(line.unit_price), currency_price_text: line.unit_price }] });
  });

  await page.goto("/sales/transactions");
  await page.getByRole("button", { name: "Nouveau devis" }).click();
  const form = page.getByRole("dialog", { name: "Nouveau devis" });
  await form.getByLabel("Client *").selectOption(buyer.id);
  const unitPrice = form.getByLabel("Prix unitaire ligne 1");
  await unitPrice.fill("1");
  await chooseArticle(form);
  const apply = form.getByRole("button", { name: "Appliquer " + salePrice + " EUR / kg" });
  await expect(apply).toBeVisible();
  await expect(unitPrice).toHaveValue("1");
  await apply.click();
  await expect(unitPrice).toHaveValue(salePrice);
  expect(lookups).toContainEqual(expect.objectContaining({ _item_id: item.id, _side: "sale", _currency: "EUR" }));
  await form.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(form).toBeHidden();
  expect(saves[0]).toMatchObject({ _customer_id: buyer.id, _lines: [salesLine] });

  await page.getByRole("row").filter({ hasText: "DV-RECETTE" }).getByRole("button", { name: "Modifier" }).click();
  const edit = page.getByRole("dialog", { name: "Modifier le devis DV-RECETTE" });
  await expect(edit.getByLabel("Article ligne 1")).toHaveValue(item.id);
  await expect(edit.getByLabel("Prix unitaire ligne 1")).toHaveValue(salePrice);
  await expect(edit.getByText("kg EUR", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("vente-brouillon-repris.png") });
  await edit.getByRole("button", { name: "Enregistrer" }).click();
  await expect(edit).toBeHidden();
  expect(saves[1]).toMatchObject({ _quote_id: "devis", _customer_id: buyer.id, _lines: [salesLine] });
});
