import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// Tableaux et panneaux des écrans clients : tri et filtre par colonne, total qui suit, fiche en panneau, saisie protégée.
const customers = [
  { id: "c1", name: "Quincaillerie Moderne de Ouagadougou", email: "compta@quincaillerie.bf", status: "active", credit_limit: 5_000_000, payment_terms: 30, currency: "XOF" },
  { id: "c2", name: "Hôtel Laico", status: "active", credit_limit: 0, payment_terms: 0, currency: "XOF" },
];
const invoice = (n: number, total: number, customer = customers[0]) => ({
  id: `i${n}`, tenant_id: "t-1", invoice_number: `FAC-2026-000${n}`, customer_id: customer.id, customer, invoice_date: `2026-12-0${n}`, due_date: "2027-01-31",
  subtotal: total, tax_amount: 0, total, amount_paid: 0, status: "sent", currency: null, created_at: `2026-12-0${n}T08:00:00Z`,
});
const invoices = [invoice(1, 300_000), invoice(2, 100_000), invoice(3, 200_000, customers[1])];

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ar.invoice", "ar.receipt", "customers.manage"] } }));
  for (const [table, json] of [["ar_invoices", invoices], ["customers", customers]] as const)
    await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET" ? r.fulfill({ json }) : r.fallback());
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const width of [1440, 390]) {
  test(`factures : tri, filtre de colonne et total des lignes filtrées à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/receivables/transactions");
    const rows = page.getByTestId("ar-invoice-row"), total = page.getByTestId("ar-invoices-total");
    await expect(rows).toHaveCount(3);
    await expect(total).toContainText(/600\s000/);
    // Sur téléphone, les en-têtes de colonne restent au-dessus des fiches, avec le même menu.
    await page.getByTestId("grid-head-ar-invoices-total").click();
    await page.getByTestId("grid-menu-ar-invoices-total").getByRole("button", { name: "Croissant", exact: true }).first().click();
    await expect(rows.first()).toContainText("FAC-2026-0002");
    if (await page.getByTestId("grid-menu-ar-invoices-total").isVisible()) await page.keyboard.press("Escape");
    await page.getByTestId("grid-head-ar-invoices-client").click();
    await page.locator("#grid-filter-ar-invoices-client").fill("laico");
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("FAC-2026-0003");
    await expect(total).toContainText(/200\s000/);
    await expect(total).not.toContainText(/600\s000/);
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  });

  test(`fiche client en panneau, sans débordement, et saisie protégée à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/customers");
    await expect(page.getByTestId("customer-row")).toHaveCount(2);
    await page.getByRole("button", { name: "Ajouter un client" }).first().click();
    const panel = page.locator("[data-side-panel]");
    await expect(panel).toBeVisible();
    await panel.evaluate(async (e) => { await Promise.all(e.getAnimations().map((a) => a.finished.catch(() => {}))); });
    expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
    const name = panel.getByRole("textbox").first();
    await name.fill("Société en cours de saisie");
    await page.keyboard.press("Escape");
    const ask = page.getByRole("alertdialog");
    await expect(ask).toBeVisible();
    await ask.getByRole("button").first().click();
    await expect(name).toHaveValue("Société en cours de saisie");
    await page.keyboard.press("Escape");
    await ask.getByRole("button").last().click();
    await expect(panel).toHaveCount(0);
  });
}
