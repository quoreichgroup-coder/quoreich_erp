import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

const permissions = [...ALL_PERMISSIONS, "procurement.requisition", "procurement.order", "procurement.receive", "ap.invoice", "ap.pay", "ar.invoice", "ar.receipt"];
const supplier = { id: "supplier-bp", name: "Fournisseur du parcours", status: "active" };
const customer = { id: "customer-bp", name: "Client du parcours", status: "active" };
const line = { id: "po-line-bp", description: "Matériel du parcours", quantity: 4, unit_cost: 1000, total: 4000 };
const order = { id: "po-bp", po_number: "BC-PARCOURS", supplier_id: supplier.id, supplier, tenant_id: "t-1", order_date: "2026-11-20", status: "approved", total: 4000, lines: [line] };
const request = { id: "pr-bp", pr_number: "DA-PARCOURS", description: "Achat de matériel", request_date: "2026-11-19", status: "approved", estimated_total: 4000, lines: [{ ...line, estimated_unit_cost: 1000 }], po_id: null };
const delivery = { id: "dn-bp", dn_number: "BL-PARCOURS", so_id: "so-bp", customer_id: customer.id, customer, sales_order: { so_number: "CC-PARCOURS" }, delivery_date: "2026-11-22", status: "completed", ar_invoice_id: "ar-bp" };
const invoice = { id: "ar-bp", invoice_number: "BROUILLON-PARCOURS", customer_id: customer.id, customer, invoice_date: "2026-11-22", due_date: "2026-12-22", status: "draft", subtotal: 4000, tax_amount: 0, total: 4000, amount_paid: 0 };

async function seed(page: Page, rows: Record<string, unknown> = {}, access = permissions) {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions: access } }));
  const tables = { suppliers: [supplier], customers: [customer], purchase_orders: [order], purchase_requisitions: [request], goods_receipts: [], ...rows };
  for (const [table, json] of Object.entries(tables)) await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET" ? route.fulfill({ json }) : route.fallback());
}

test("une demande approuvée présente la prochaine action en français hors du document", async ({ page }) => {
  await seed(page);
  await page.goto("/procurement/transactions");
  const row = page.getByRole("row").filter({ hasText: request.pr_number });
  await expect(row.getByRole("button", { name: "Créer la commande fournisseur", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Voir", exact: true }).click();
  const guide = page.getByRole("region", { name: "Parcours de la pièce", exact: true });
  await expect(guide).toContainText("Approuvée");
  await expect(guide.getByRole("button", { name: "Créer la commande fournisseur", exact: true })).toBeVisible();
  await expect(page.getByTestId("document-detail")).not.toContainText("Prochaine étape");
});

test("une demande convertie ouvre sa commande déjà autorisée et restitue le focus", async ({ page }) => {
  await seed(page, { purchase_requisitions: [{ ...request, status: "converted", po_id: order.id }] });
  await page.goto("/procurement/transactions");
  const trigger = page.getByRole("row").filter({ hasText: request.pr_number }).getByRole("button", { name: "Voir", exact: true });
  await trigger.click();
  await page.getByRole("region", { name: "Parcours de la pièce", exact: true }).getByRole("button", { name: /Ouvrir la commande/ }).click();
  await expect(page.getByRole("dialog", { name: `Bon de commande ${order.po_number}`, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("réceptionner une commande reprend le fournisseur et le restant sans ressaisie", async ({ page }) => {
  await seed(page, { goods_receipts: [{ id: "gr-existing", po_id: order.id, status: "completed", gr_number: "BR-EXISTANT", receipt_date: "2026-11-21", po: { po_number: order.po_number, supplier }, lines: [{ po_line_id: line.id, quantity_received: 1 }] }] });
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /^Commandes fournisseurs/ }).click();
  const trigger = page.getByRole("row").filter({ hasText: order.po_number }).getByRole("button", { name: "Réceptionner", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle réception de marchandises", exact: true });
  await expect(dialog.getByLabel("Fournisseur", { exact: true })).toHaveValue(supplier.id);
  await expect(dialog.getByLabel("Commande", { exact: true })).toHaveValue(order.id);
  await expect(dialog.getByLabel("Quantité reçue ligne 1", { exact: true })).toHaveValue("3");
  await dialog.getByLabel("Quantité reçue ligne 1", { exact: true }).fill("2");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByLabel("Quantité reçue ligne 1", { exact: true })).toHaveValue("2");
  // Le panneau ne perd pas une saisie sans prévenir.
  await page.keyboard.press("Escape");
  await page.getByRole("alertdialog", { name: "Confirmer l’action" }).getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(trigger).toBeFocused();
});

test("une facture préparée depuis une livraison s'ouvre comme brouillon avant émission", async ({ page }) => {
  await seed(page, { delivery_notes: [delivery], ar_invoices: [invoice] });
  await page.goto("/sales/transactions");
  await page.getByRole("tab", { name: /^Livraisons/ }).click();
  const row = page.getByRole("row").filter({ hasText: delivery.dn_number });
  await expect(row.getByText("Facturé", { exact: true })).toHaveCount(0);
  await row.getByRole("link", { name: "Ouvrir la facture", exact: true }).click();
  await expect(page.getByRole("dialog", { name: `Facture ${invoice.invoice_number}`, exact: true })).toBeVisible();
  const guide = page.getByRole("region", { name: "Parcours de la pièce", exact: true });
  await expect(guide).toContainText("Brouillon");
  await expect(page.getByRole("button", { name: "Émettre la facture", exact: true })).toBeVisible();
  await expect(guide).not.toContainText("Livraison terminée");
});

test("une référence absente de la liste autorisée ne déclenche pas une lecture par identifiant", async ({ page }) => {
  const reads: string[] = [];
  await seed(page, { ar_invoices: [invoice] });
  page.on("request", request => { if (request.url().includes("/rest/v1/ar_invoices")) reads.push(request.url()); });
  await page.goto("/receivables/transactions?invoice=invoice-inaccessible");
  await expect(page.getByRole("status").filter({ hasText: "Pièce associée indisponible dans la société active." })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every(url => !url.includes("invoice-inaccessible"))).toBe(true);
});

test("le guide explique l'attente d'un utilisateur sans droit de conversion", async ({ page }) => {
  await seed(page, {}, ["procurement.view"]);
  await page.goto("/procurement/transactions");
  await page.getByRole("row").filter({ hasText: request.pr_number }).getByRole("button", { name: "Voir", exact: true }).click();
  const guide = page.getByRole("region", { name: "Parcours de la pièce", exact: true });
  await expect(guide).toContainText("Un utilisateur habilité peut créer la commande fournisseur.");
  await expect(guide.getByRole("button", { name: "Créer la commande fournisseur", exact: true })).toHaveCount(0);
});

test("une facture fournisseur rejetée expose sa correction depuis son détail", async ({ page }) => {
  const ap = { ...invoice, id: "ap-bp", invoice_number: "FF-PARCOURS", supplier_id: supplier.id, supplier, status: "open", approval_status: "rejected" };
  await seed(page, { ap_invoices: [ap] });
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: ap.invoice_number, exact: true }).click();
  const guide = page.getByRole("region", { name: "Parcours de la pièce", exact: true });
  await expect(guide).toContainText("Rejetée");
  await guide.getByRole("button", { name: "Corriger la facture", exact: true }).click();
  await expect(page.getByRole("dialog", { name: `Modifier la facture ${ap.invoice_number}`, exact: true })).toBeVisible();
});

test("un devis annulé ne propose aucune progression vers une commande", async ({ page }) => {
  await seed(page, { quotations: [{ id: "quote-cancelled-bp", quote_number: "DEVIS-ANNULE", quote_date: "2026-11-22", customer_id: customer.id, customer, total: 4000, status: "cancelled", valid_until: "2026-12-31" }] });
  await page.goto("/sales/transactions");
  const row = page.getByRole("row").filter({ hasText: "DEVIS-ANNULE" });
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: /Créer la commande client|Convertir → SO/ })).toHaveCount(0);
  await row.getByRole("button", { name: "DEVIS-ANNULE", exact: true }).click();
  const guide = page.getByRole("region", { name: "Parcours de la pièce", exact: true });
  await expect(guide).toContainText("Aucune action de progression");
  await expect(guide.getByRole("button")).toHaveCount(0);
});
