import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// BL-PRC-11 (V330), backend simulated: the « Reprise des dettes » tab at 320, 390, 768 and 1440 px.
// Checks that the page does not overflow, that the batches come from the data and that the
// reconciliation shows the aged balance against the supplier account at the cut-off date.
const fournisseur = "Fournisseur international de pièces détachées avec une raison sociale très longue";

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ap.opening_import"] } }));
  await page.route("**/rest/v1/ap_opening_batches?*", r => r.fulfill({ json: [
    { id: "b1", batch_number: "REPF-20261216-1", cutoff_date: "2026-12-16", file_name: "dettes-fournisseurs-reprise-initiale-tres-longue.csv", status: "imported", item_count: 2, total_amount: 190000.5, created_at: "2026-12-16T08:00:00Z", cancelled_at: null },
    { id: "b2", batch_number: "REPF-20261216-2", cutoff_date: "2026-12-16", file_name: "complement.csv", status: "cancelled", item_count: 1, total_amount: 7000, created_at: "2026-12-16T09:00:00Z", cancelled_at: "2026-12-16T10:00:00Z" },
  ] }));
  await page.route("**/rest/v1/ap_invoices?*", r => r.fulfill({ json: [
    { opening_batch_id: "b1", total: 150000, amount_paid: 0, invoice_number: "FR-1", supplier: { name: fournisseur } },
    { opening_batch_id: "b1", total: 40000.5, amount_paid: 0, invoice_number: "FR-2", supplier: { name: fournisseur } },
  ] }));
  await page.route("**/rest/v1/rpc/ap_aging_at*", r => r.fulfill({ json: [
    { kind: "invoice", document_id: "i1", document_number: "FR-1", supplier_id: "s1", supplier_name: fournisseur, document_date: "2026-10-15", due_date: "2026-11-14", total: 150000, settled: 0, outstanding: 150000, days_overdue: 32, currency: null, fx_total: null },
    { kind: "invoice", document_id: "i2", document_number: "FR-2", supplier_id: "s1", supplier_name: fournisseur, document_date: "2026-12-10", due_date: "2027-01-09", total: 40000.5, settled: 0, outstanding: 40000.5, days_overdue: 0, currency: null, fx_total: null },
  ] }));
  await page.route("**/rest/v1/rpc/ap_payable_ledger_at", r => r.fulfill({ json: 0 }));
});

async function contained(page: Page) {
  expect(await page.locator("main").evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test("reprise des dettes : lots, rapprochement à la date de reprise, sans débordement", async ({ page }, info) => {
  test.setTimeout(90_000);
  await page.goto("/payables/transactions?tab=opening");
  const ecran = page.getByTestId("ap-opening");
  await expect(ecran).toContainText("REPF-20261216-1");
  await expect(ecran).toContainText("Annulée");
  await expect(page.getByTestId("ap-opening-reconciliation")).toContainText(/190\s000,5/);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await contained(page);
    await info.attach(`reprise-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  }
});
