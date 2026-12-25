import { test, expect, type Page, type Route } from "./fixtures/test";
import { seedGl, accounts } from "./fixtures/gl";

// Audit 66, corrections L0, base simulée : ouvrir un lot, voir ses écritures en attente, transférer depuis les
// Transactions du module, émettre une sélection dans l'ordre des dates de facture.

const line = (debit: number, credit: number, i: number) => ({ debit, credit, description: null, account: { code: accounts[i].code, name: accounts[i].name } });
const entry = (id: string, source: string, status: string, amount: number, lot = "LOT-OD-2026-12") => ({
  id, entry_number: `JE-${id}`, piece_number: status === "pending" ? `ATT-OD-${id}` : `OD-2026-${id}`, journal_code: "OD", entry_date: "2026-12-10",
  description: `Écriture ${id}`, source, status, batch: { batch_number: lot }, lines: [line(amount, 0, 3), line(0, amount, 2)],
});
const entries = [
  entry("000001", "consolidation", "posted", 1500), entry("000002", "stock_movement", "consolidated", 1000),
  entry("000003", "stock_movement", "consolidated", 500), entry("000004", "manual", "posted", 40),
  entry("000005", "stock_movement", "pending", 700), entry("000006", "ar_invoice", "posted", 9999, "LOT-VT-2026-12"),
];
const batch = (journal: string, booked: number, debit: number, pending: number) => ({
  id: journal, batch_number: `LOT-${journal}-2026-12`, journal_code: journal, journal_label: journal, period: "2026-12", entry_count: booked,
  total_debit: debit, total_credit: debit, pending_count: pending, pending_debit: pending * 700,
  first_piece: booked ? `${journal}-2026-000001` : null, last_piece: booked ? `${journal}-2026-000004` : null, status: "open",
});

async function contained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}
const rows = (route: Route, data: unknown[]) => route.request().method() === "GET"
  ? route.fulfill({ json: data, headers: { "content-range": `0-${Math.max(0, data.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } })
  : route.fallback();

async function seed(page: Page) {
  await seedGl(page);
  await page.route("**/rest/v1/journal_entries?*", (r) => rows(r, entries));
  await page.route("**/rest/v1/journal_batch_summary?*", (r) => rows(r, [batch("OD", 2, 1540, 1), batch("VT", 0, 0, 4)]));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"],
    permissions: ["accounting.transfer", "ar.invoice", "ar.receipt", "ar.settings", "accounting.controls"] } }));
  await page.route("**/rest/v1/rpc/gl_transfer_configuration", (r) => r.fulfill({ json: {
    module_code: r.request().postDataJSON()._module, timing: "on_request", batch_mode: "append", consolidation: "account_period" } }));
}

for (const width of [1440, 390, 320]) {
  test(`ouvrir un lot montre toutes ses écritures à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/journal/transactions?lot=LOT-OD-2026-12");
    const banner = page.getByTestId("gl-lot-banner");
    // Une écriture regroupée et ses deux origines ne comptent qu'une fois.
    await expect(banner).toContainText("2 écritures comptabilisées");
    await expect(banner).toContainText("1 en attente de transfert");
    // Le lot OD mêle auxiliaires et saisie manuelle : les cinq écritures sont là, pas celle du lot VT.
    await expect(page.getByTestId("gl-entry-row")).toHaveCount(5);
    await contained(page);
    await info.attach(`lot-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await banner.getByRole("button", { name: "Voir toutes les écritures" }).click();
    await expect(banner).toHaveCount(0);
    await expect(page).not.toHaveURL(/lot=/);
  });

  test(`comptes clients : lot en attente et transfert dans Transactions à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/receivables/transactions?tab=posting");
    await expect(page.getByRole("row").filter({ hasText: "LOT-VT-2026-12" }).getByTestId("batch-pending")).toHaveText("4");
    const transfer = page.getByTestId("gl-transfer-AR");
    await expect(transfer.getByRole("button", { name: "Simuler le transfert" })).toBeVisible();
    await expect(transfer.getByRole("button", { name: "Enregistrer les réglages" })).toHaveCount(0);
    await contained(page);
    await info.attach(`transfert-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("link", { name: "Ouvrir le lot LOT-VT-2026-12" }).click();
    await expect(page).toHaveURL(/\/journal\/transactions\?lot=LOT-VT-2026-12/);
    await expect(page.getByTestId("gl-entry-row")).toHaveCount(1);
  });
}

for (const width of [1440, 390, 320]) {
  test(`grand livre : liste des lots, période, contenu et retour à ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/journal/transactions");
    await page.getByRole("tab", { name: "Lots" }).click();
    const lot = page.getByRole("table", { name: "Lots comptables" }).getByRole("row").filter({ hasText: "LOT-OD-2026-12" });
    await expect(lot).toContainText("2026-12");
    await contained(page);
    await info.attach(`lots-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.getByRole("link", { name: "Ouvrir le lot LOT-OD-2026-12" }).click();
    await expect(page.getByTestId("gl-lot-banner")).toContainText("période 2026-12");
    await expect(page.getByTestId("gl-entry-row")).toHaveCount(5);
    await contained(page);
    await page.getByRole("button", { name: "Retour aux lots" }).click();
    await expect(page.getByRole("link", { name: "Ouvrir le lot LOT-VT-2026-12" })).toBeVisible();
  });
}

test("le numéro de lot d'une écriture ouvre le lot", async ({ page }) => {
  await seed(page);
  await page.goto("/journal/transactions");
  await page.getByRole("link", { name: "Ouvrir le lot LOT-VT-2026-12" }).click();
  await expect(page.getByTestId("gl-entry-row")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("l'émission groupée suit la date des factures, pas l'ordre de la liste", async ({ page }) => {
  await seed(page);
  const facture = (id: string, invoice_date: string, created_at: string) => ({ id, tenant_id: "t-1", invoice_number: `BROUILLON-${id}`, customer_id: "c1",
    invoice_date, due_date: invoice_date, subtotal: 100, tax_amount: 0, total: 100, amount_paid: 0, status: "draft", created_by: "u", created_at,
    customer: { id: "c1", name: "Client A", credit_limit: 0, payment_terms: 30 } });
  // La base renvoie la saisie la plus récente d'abord.
  await page.route("**/rest/v1/ar_invoices?*", (r) => rows(r, [facture("c", "2026-12-21", "2026-12-21T09:00:00Z"),
    facture("a", "2026-12-03", "2026-12-20T09:00:00Z"), facture("b", "2026-12-08", "2026-12-08T09:00:00Z")]));
  const emis: string[] = [];
  await page.route("**/rest/v1/ar_invoices?*", (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    const id = new URL(r.request().url()).searchParams.get("id")!.replace("eq.", "");
    emis.push(id);
    return r.fulfill({ json: r.request().headers()["accept"]?.includes("vnd.pgrst.object") ? { id } : [{ id }] });
  });
  await page.goto("/receivables/transactions");
  await page.getByRole("checkbox").first().click();
  await page.getByRole("button", { name: "Émettre les brouillons (3)" }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect.poll(() => emis).toEqual(["a", "b", "c"]);
});
