import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 7 des achats : douane par article, unité du fournisseur, bon de commande par courriel (V650 à V652). */
const RIGHTS = [...ALL_PERMISSIONS, "procurement.order", "procurement.requisition", "procurement.receive", "procurement.import", "procurement.settings", "procurement.replenish", "procurement.email"];
const units = [{ id: "ct", code: "CT", numerator: 12, denominator: 1, precision: 0, purchase_default: true }];
const item = { id: "eau", code: "EAU", name: "Eau 1,5 L", unit: "U", unit_precision: 0, item_type: "stock", units };
const supplier = { id: "s1", name: "Brasserie du Faso", country: "BF", status: "active", email: "ventes@fournisseur.test" };
const line = { id: "l1", po_id: "po1", item_id: "eau", description: "Eau 1,5 L", quantity: 60, unit_cost: 583.333333333333, total: 34999.99999999998, entry_unit_id: "ct", entry_unit_code: "CT", base_unit_code: "U", entry_quantity: 5, entry_unit_price: 7000 };
const order = { id: "po1", po_number: "PO-2026-00007", supplier_id: "s1", supplier: { name: supplier.name }, order_date: "2026-12-15", status: "approved", supply_type: "local", total: 35000, created_by: "u2", lines: [line], import_file_orders: [] };
const edition = { id: "e1", reference: "PO-2026-00007/ED-1", status: "ready", outdated: false };
const texts = { subject_fr: "Bon de commande PO-2026-00007 - Sahel", message_fr: "Bonjour,\n\nCi-joint notre commande.", subject_en: "Purchase order PO-2026-00007 - Sahel", message_en: "Hello,\n\nPlease find our order." };
const draft = (o: object = {}) => ({ enabled: true, language: "fr", texts, recipient: supplier.email, copy_to: null, reply_to: "achats@sahel.test", edition, history: [], ...o });
const sent = { id: "m1", edition_id: "e1", recipient: supplier.email, copy_to: null, subject: texts.subject_fr, message: texts.message_fr, reference: edition.reference, status: "sent", error: null, created_at: "2026-12-30T09:00:00Z", sender: "Awa" };

async function stub(page: Page, rows: Record<string, unknown> = {}, permissions = RIGHTS) {
  const all: Record<string, unknown> = { suppliers: [supplier], purchase_orders: [order], goods_receipts: [], warehouses: [{ id: "w1", code: "DEP", name: "Dépôt", is_active: true, kind: "standard" }], issued_documents: [], ...rows };
  for (const [table, json] of Object.entries(all)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET"
    ? r.fulfill({ json, headers: { "content-range": `0-${(json as unknown[]).length - 1}/${(json as unknown[]).length}`, "access-control-expose-headers": "content-range" } }) : r.fallback());
  await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: "t-1", name: "Sahel", currency: "XOF" } }));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions } }));
  await page.route("**/rest/v1/rpc/document_item_page", (r) => r.fulfill({ json: r.request().postDataJSON()._after ? [] : [item] }));
}
async function calls(page: Page, url: string, reply: (body: any) => unknown) {
  const got: any[] = [];
  await page.route(url, (r) => { const body = r.request().postDataJSON(); got.push(body); return r.fulfill({ json: reply(body) }); });
  return got;
}
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page, where: string) => expect((await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].html}`)).toEqual([]);

test("commander en cartons : tarif du carton, équivalent en unités, unité transmise", async ({ page }) => {
  await stub(page, { purchase_orders: [] });
  const prices = await calls(page, "**/rest/v1/rpc/resolve_item_price", (b) => ({ matched: true, amount: b._unit_id ? "7000" : "583.333333333333", currency: "XOF", unit: b._unit_id ? "CT" : "U", source: "supplier_item", supplier_item_id: "si1", reason: null }));
  const saves = await calls(page, "**/rest/v1/rpc/save_document_draft", () => ({ id: "po1", status: "draft" }));
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Nouvelle commande fournisseur" });
  await form.getByLabel("Fournisseur", { exact: true }).selectOption("s1");
  await expect(form.getByLabel("Article ligne 1").getByRole("option", { name: /EAU/ })).toHaveCount(1);
  await form.getByLabel(/^Quantité ligne 1|^Qté ligne 1/).fill("5");
  await form.getByLabel("Article ligne 1").selectOption("eau");
  await expect(form.getByLabel("Unité ligne 1")).toHaveValue("ct");
  await expect(form.getByLabel("Prix unitaire ligne 1")).toHaveValue("7000");
  await expect(form.getByText("soit 60 U")).toBeVisible();
  await accessible(page, '[role="dialog"]');
  await form.getByRole("button", { name: "Créer la commande" }).click();
  await expect(form).toBeHidden();
  expect(prices.at(-1)).toMatchObject({ _unit_id: "ct" });
  expect(saves[0]._lines[0]).toMatchObject({ item_id: "eau", entry_unit_id: "ct", quantity: 5, unit_cost: "7000" });
});

for (const width of [390, 1440]) test(`recevoir en cartons ou à l'unité à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await stub(page);
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle réception", exact: true }).first().click();
  const form = page.getByRole("dialog", { name: /réception/i });
  await form.getByLabel("Fournisseur", { exact: true }).selectOption("s1");
  await form.getByLabel("Commande", { exact: true }).selectOption("po1");
  await expect(form.getByText("5 CT (60 U)").first()).toBeVisible();
  const quantity = form.getByLabel("Quantité reçue ligne 1");
  await expect(quantity).toHaveValue("5");
  await form.getByLabel("Unité reçue ligne 1").selectOption("base");
  await quantity.fill("61");
  const inserts: any[] = [];
  await page.route("**/rest/v1/goods_receipts*", (r) => r.request().method() === "GET" ? r.fallback() : r.fulfill({ json: { id: "gr1", gr_number: "GR-1" } }));
  await page.route("**/rest/v1/gr_lines*", (r) => { if (r.request().method() === "GET") return r.fallback(); inserts.push(r.request().postDataJSON()); return r.fulfill({ json: [] }); });
  await form.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(form.getByRole("alert")).toBeVisible();
  expect(inserts).toHaveLength(0);
  await form.getByLabel("Unité reçue ligne 1").selectOption("entry");
  await quantity.fill("3");
  await sansDebordement(page);
  await form.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect.poll(() => inserts.length).toBe(1);
  expect([inserts[0]].flat()[0]).toMatchObject({ po_line_id: "l1", quantity_received: 36, entry_unit_id: "ct", entry_quantity: 3 });
});

for (const width of [390, 768, 1440]) test(`envoyer la commande au fournisseur à ${width}px : relire, envoyer, ne pas répéter sans confirmer`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await stub(page);
  let history: object[] = [];
  await page.route("**/rest/v1/rpc/purchase_order_email_draft", (r) => r.fulfill({ json: draft({ history }) }));
  const mails = await calls(page, "**/functions/v1/purchase-email", (b) => { if (b.action === "status") return { configured: true }; history = [sent]; return sent; });
  await page.goto("/procurement/transactions?tab=po&po=po1");
  const panel = page.getByTestId("order-email");
  await expect(page.getByRole("dialog").getByText("5 CT (60 U)")).toBeVisible();
  await panel.getByRole("button", { name: "Préparer l’envoi" }).click();
  await expect(panel.getByLabel("Destinataire")).toHaveValue(supplier.email);
  await expect(panel.getByLabel("Objet")).toHaveValue(texts.subject_fr);
  await expect(panel).toContainText("Les réponses arriveront à achats@sahel.test");
  await panel.getByLabel("Langue du message").selectOption("en");
  await expect(panel.getByLabel("Message", { exact: true })).toHaveValue(texts.message_en);
  await panel.getByLabel("Destinataire").fill("pas une adresse");
  await expect(panel.getByRole("button", { name: "Envoyer", exact: true })).toBeDisabled();
  await panel.getByLabel("Destinataire").fill(supplier.email);
  await accessible(page, '[data-testid="order-email"]');
  await sansDebordement(page);
  await page.screenshot({ path: info.outputPath(`courriel-${width}.png`) });
  expect(mails.filter((m) => m.action === "send")).toHaveLength(0);
  await panel.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(panel.getByTestId("order-email-result")).toContainText("Commande envoyée à ventes@fournisseur.test");
  await expect(panel.getByTestId("order-email-row")).toContainText("Envoyé");
  expect(mails.find((m) => m.action === "send")).toMatchObject({ po_id: "po1", edition_id: "e1", recipient: supplier.email, subject: texts.subject_en, again: false });
  await panel.getByRole("button", { name: "Préparer l’envoi" }).click();
  await expect(panel.getByRole("button", { name: "Envoyer", exact: true })).toBeDisabled();
  await panel.getByRole("checkbox").click();
  await expect(panel.getByRole("button", { name: "Envoyer", exact: true })).toBeEnabled();
});

test("courriel : fonction coupée, serveur non réglé et droit absent", async ({ page }) => {
  await stub(page);
  let current = draft({ enabled: false });
  await page.route("**/rest/v1/rpc/purchase_order_email_draft", (r) => r.fulfill({ json: current }));
  await page.route("**/functions/v1/purchase-email", (r) => r.fulfill({ json: { configured: false } }));
  await page.goto("/procurement/transactions?tab=po&po=po1");
  await expect(page.getByTestId("order-email-off")).toContainText("est coupé");
  current = draft();
  await page.reload();
  await page.getByTestId("order-email").getByRole("button", { name: "Préparer l’envoi" }).click();
  await expect(page.getByTestId("order-email").getByRole("alert")).toContainText("n’est pas encore réglé");
  await stub(page, {}, RIGHTS.filter((r) => r !== "procurement.email"));
  await page.reload();
  await expect(page.getByRole("dialog").getByText("5 CT (60 U)")).toBeVisible();
  await expect(page.getByTestId("order-email")).toHaveCount(0);
});

test("régler les courriels : activation, textes et adresse de réponse", async ({ page }) => {
  await stub(page);
  const settings = { enabled: false, reply_to: null, copy_to: null, default_language: "fr", company_email: null, company_name: "Sahel", ...texts };
  await page.route("**/rest/v1/rpc/purchase_email_settings_read", (r) => r.fulfill({ json: settings }));
  await page.route("**/functions/v1/purchase-email", (r) => r.fulfill({ json: { configured: true } }));
  const saves = await calls(page, "**/rest/v1/rpc/purchase_email_settings_save", (b) => ({ ...settings, ...b._data }));
  await page.goto("/procurement/settings?tab=email");
  const card = page.getByTestId("purchase-email-settings");
  await card.getByRole("switch").click();
  await expect(card.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await card.getByLabel("Adresse qui reçoit les réponses").fill("achats@sahel.test");
  await accessible(page, '[data-testid="purchase-email-settings"]');
  await card.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => saves.length).toBe(1);
  expect(saves[0]._data).toMatchObject({ enabled: true, reply_to: "achats@sahel.test", default_language: "fr" });
});

test("douane du dossier : une catégorie par article, manques nommés, droits estimés", async ({ page }) => {
  await stub(page, { import_files: [{ id: "f1", tenant_id: "t-1", file_number: "IMP-2026-0011", supplier_id: "s1", supplier: { name: supplier.name }, orders: [{ po_id: "po1", role: "goods" }], status: "arrived", incoterm: "FOB", transport_mode: "sea", destination_country: "BF", tec_category: null, created_at: "2026-11-01T00:00:00Z" }] });
  const customs = (l: object, gaps: object[]) => ({ country: "BF", basis: "received", customs_value: 1000000, gaps,
    lines: [{ po_line_id: "l1", po_number: "PO-2026-00007", item_id: "eau", label: "Eau 1,5 L", quantity: 60, goods_value: 900000, customs_value: 1000000, tec_category: null, tec_source: null, item_tec: null, duty_rate: null, ...l }],
    duties: gaps.length ? [] : [{ tec: 20, code: "DD", label: "Droit de douane (catégorie 20 %)", base_amount: 1000000, rate: 20, amount: 200000, capitalize: true, is_validated: false }] });
  let current = customs({}, [{ code: "unclassified", detail: "Eau 1,5 L" }]);
  await page.route("**/rest/v1/rpc/import_file_customs", (r) => r.fulfill({ json: current }));
  const set = await calls(page, "**/rest/v1/rpc/set_import_line_customs", () => { current = customs({ tec_category: 20, tec_source: "line", duty_rate: 20 }, []); return null; });
  await page.goto("/procurement/transactions?tab=imports&file=f1");
  await page.getByRole("tab", { name: "Coûts et douane" }).click();
  const panel = page.getByTestId("import-customs");
  await expect(panel.getByTestId("import-customs-gaps")).toContainText("Eau 1,5 L");
  await panel.getByLabel("Catégorie TEC de Eau 1,5 L").selectOption("20");
  await expect.poll(() => set.length).toBe(1);
  await expect(panel.getByTestId("customs-estimate")).toContainText(/200[\s\u202f]000/);
  await accessible(page, '[data-testid="import-customs"]');
});
