import { test, expect, E2E_TENANT_ID } from "./fixtures/test";

// Grand livre → Contrôle → Concordance : bloc « Maintenance : coût des ordres et grand livre » (V478, audit 65 D8).
// Le calcul est prouvé par GrandLivreMaintenanceIT ; ce parcours prouve l'écran, en bureau et en mobile.

const rows = [
  { order_id: "o1", order_number: "OTM-2041-0001", nature: "labour", order_amount: 20000, gl_amount: 5000, pending_amount: 5000, other_period_amount: 0, unvalued_hours: 1, reason: "labour_awaiting_close" },
  { order_id: "o1", order_number: "OTM-2041-0001", nature: "parts", order_amount: 300, gl_amount: 200, pending_amount: 0, other_period_amount: 0, unvalued_hours: 0, reason: "periodic_inventory" },
  { order_id: "o2", order_number: "OTM-2041-0002", nature: "parts", order_amount: 150, gl_amount: 150, pending_amount: 0, other_period_amount: 0, unvalued_hours: 0, reason: null },
  { order_id: "o3", order_number: "OTM-2041-0003", nature: "parts", order_amount: 80, gl_amount: 0, pending_amount: 0, other_period_amount: 0, unvalued_hours: 0, reason: "no_entry" },
  { order_id: "o4", order_number: "OTM-2041-0004", nature: "labour", order_amount: 10000, gl_amount: 0, pending_amount: 0, other_period_amount: 10000, unvalued_hours: 0, reason: "entry_other_period" },
];

for (const width of [1440, 390]) {
  test(`concordance de la maintenance à ${width} px`, async ({ page, context }) => {
    const calls: unknown[] = [];
    await context.route(/\/rest\/v1\/rpc\/maintenance_gl_reconciliation/, (r) => {
      calls.push(r.request().postDataJSON());
      return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rows) });
    });
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/journal/control?tab=reconciliation");

    const block = page.getByTestId("maintenance-gl-concordance");
    await expect(block).toBeVisible();
    expect(calls.length).toBeGreaterThan(0);
    expect(Object.keys(calls[0] as object).sort()).toEqual(["_from", "_to"]);

    // Totaux par nature : pièces 530 / 350, écart 180 ; main-d'œuvre 30 000 / 5 000 / 5 000 en attente / 10 000 hors période.
    const parts = block.getByTestId("maintenance-gl-total-parts");
    await expect(parts).toContainText("530");
    await expect(parts).toContainText("350");
    await expect(parts).toContainText("180");
    const labour = block.getByTestId("maintenance-gl-total-labour");
    await expect(labour).toContainText(/30\s000/);
    await expect(labour).toContainText(/20\s000/);
    await expect(labour).toContainText("sans taux");

    // Seules les lignes à expliquer sont listées, l'anomalie d'abord ; l'ordre concordant n'y est pas.
    const detail = block.getByTestId("maintenance-gl-row");
    await expect(detail).toHaveCount(4);
    await expect(detail.first()).toContainText("OTM-2041-0003");
    await expect(detail.first()).toContainText("À examiner");
    await expect(block.getByTestId("maintenance-gl-detail")).not.toContainText("OTM-2041-0002");
    await expect(block).toContainText("Inventaire intermittent");
    await expect(block).toContainText("datées hors de la période");

    // Une période inversée est refusée à l'écran, sans appel.
    const before = calls.length;
    await page.locator("#maint-recon-from").fill("2041-12-31");
    await page.locator("#maint-recon-to").fill("2041-01-01");
    await expect(block.getByRole("alert")).toContainText("après la date de fin");
    expect(calls.length).toBe(before);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("le bloc est absent quand le module Maintenance n'est pas actif", async ({ page, context }) => {
  let called = false;
  await context.route(/\/rest\/v1\/rpc\/maintenance_gl_reconciliation/, (r) => { called = true; return r.fulfill({ status: 200, contentType: "application/json", body: "[]" }); });
  await context.route(/\/rest\/v1\/tenant_modules/, (r) => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify([{ id: "m-gl", tenant_id: E2E_TENANT_ID, module_name: "GL", status: "active" }]) }));
  await page.goto("/journal/control?tab=reconciliation");
  await expect(page.getByTestId("gl-reconciliation").or(page.getByRole("alert")).first()).toBeVisible();
  await expect(page.getByTestId("maintenance-gl-concordance")).toHaveCount(0);
  expect(called).toBe(false);
});
