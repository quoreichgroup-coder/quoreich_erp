import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

// Tableaux et panneaux des écrans fournisseurs : tri et filtre par colonne, total qui suit, fiche en panneau sans champs
// qui se chevauchent, saisie protégée.
const suppliers = [
  { id: "s1", name: "Compagnie ouest-africaine d'importation de pièces détachées et de matériels miniers", status: "active", payment_terms: 45, currency: "EUR", country: "CI", default_incoterm: "CIF", bank_verified: false },
  { id: "s2", name: "Garage du Faso", status: "active", payment_terms: 0, currency: "XOF" },
];
const invoice = (n: number, total: number, supplier = suppliers[0]) => ({
  id: `f${n}`, tenant_id: "t-1", invoice_number: `FF-2026-000${n}`, supplier_id: supplier.id, supplier, invoice_date: `2026-12-0${n}`, due_date: "2027-01-31",
  subtotal: total, tax_amount: 0, total, amount_paid: 0, status: "open", approval_status: "approved", currency: null, created_at: `2026-12-0${n}T08:00:00Z`,
});
const invoices = [invoice(1, 300_000), invoice(2, 100_000), invoice(3, 200_000, suppliers[1])];

async function seed(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "ap.invoice", "ap.pay", "suppliers.manage", "suppliers.delete", "suppliers.verify_bank"] } }));
  for (const [table, json] of [["ap_invoices", invoices], ["suppliers", suppliers]] as const)
    await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET" ? r.fulfill({ json }) : r.fallback());
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const width of [1440, 768, 390]) {
  test(`factures : tri, filtre de colonne et total des lignes filtrées à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/payables/transactions");
    const rows = page.getByTestId("ap-invoice-row"), total = page.getByTestId("ap-invoices-total");
    await expect(rows).toHaveCount(3);
    await expect(total).toContainText(/600\s000/);
    await page.getByTestId("grid-head-ap-invoices-total").click();
    await page.getByTestId("grid-menu-ap-invoices-total").getByRole("button", { name: "Croissant", exact: true }).first().click();
    await expect(rows.first()).toContainText("FF-2026-0002");
    if (await page.getByTestId("grid-menu-ap-invoices-total").isVisible()) await page.keyboard.press("Escape");
    await page.getByTestId("grid-head-ap-invoices-supplier").click();
    await page.locator("#grid-filter-ap-invoices-supplier").fill("garage");
    await page.keyboard.press("Escape");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("FF-2026-0003");
    await expect(total).toContainText(/200\s000/);
    await expect(total).not.toContainText(/600\s000/);
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
  });

  test(`fiche fournisseur en panneau, champs séparés et saisie protégée à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    await page.goto("/suppliers");
    await expect(page.getByTestId("supplier-row")).toHaveCount(2);
    await page.getByRole("button", { name: "Ajouter un fournisseur" }).first().click();
    const panel = page.locator("[data-side-panel]");
    await expect(panel).toBeVisible();
    await panel.evaluate(async (e) => { await Promise.all(e.getAnimations().map((a) => a.finished.catch(() => {}))); });
    expect(await panel.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(await noOverflow(page)).toBeLessThanOrEqual(1);
    const fields = await panel.evaluate((root) => {
      const all = [...root.querySelectorAll('input:not([type="checkbox"]):not([type="hidden"]), select, textarea')].filter((e) => e.getClientRects().length)
        .map((e) => ({ name: e.id || e.getAttribute("aria-label") || e.tagName, r: e.getBoundingClientRect() }));
      const overlaps = all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1)
        .map((b) => `${a.name} / ${b.name}`));
      return { count: all.length, overlaps };
    });
    // Garde-fou : sans champ trouvé, l'absence de chevauchement ne prouverait rien.
    expect(fields.count).toBeGreaterThan(10);
    expect(fields.overlaps).toEqual([]);
    const name = panel.getByLabel("Nom du fournisseur *");
    await name.fill("Fournisseur en cours de saisie");
    await page.keyboard.press("Escape");
    const ask = page.getByRole("alertdialog");
    await expect(ask).toBeVisible();
    await ask.getByRole("button").first().click();
    await expect(name).toHaveValue("Fournisseur en cours de saisie");
    await page.keyboard.press("Escape");
    await ask.getByRole("button").last().click();
    await expect(panel).toHaveCount(0);
  });
}
