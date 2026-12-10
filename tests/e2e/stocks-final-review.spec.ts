import { readFile } from "node:fs/promises";
import { test, expect, ALL_PERMISSIONS, type Page, type Route } from "./fixtures/test";

const a = "10000000-0000-4000-8000-000000000001", b = "10000000-0000-4000-8000-000000000002";
const item = "20000000-0000-4000-8000-000000000001";
const warehouses = [{ id: a, code: "A", name: "Dépôt principal de marchandises", status: "active", kind: "standard" }, { id: b, code: "B", name: "Marchandises en transit", status: "active", kind: "transit", country: "CI" }];
const articles = [{ id: item, code: "ST-001", name: "Pièce de maintenance avec une description longue pour la lecture sur téléphone", status: "active", item_type: "stock", unit: "kg", quantity_on_hand: 10.75, average_cost: 12.345, reorder_level: 4 }];
const today = new Date().toISOString().slice(0, 10);
const movements = [1, 2, 3].map((index) => ({ id: `m-${index}`, item_id: item, movement_date: today, created_at: `${today}T08:00:00Z`,
  warehouse_id: index === 2 ? b : a, movement_type: index === 1 ? "receipt" : index === 2 ? "transfer_in" : "transfer_out",
  reference_type: index === 1 ? "goods_receipt" : "stock_transfer", reference_id: index === 1 ? "receipt" : "shared-transfer",
  quantity: index === 3 ? -2.25 : 2.25, unit_cost: 12.345, total_value: 27.77625, item: articles[0], warehouse: index === 2 ? warehouses[1] : warehouses[0], reason: "Contrôle après réception" }));
const closes = Array.from({ length: 16 }, (_, index) => {
  const period = `${2025 + Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`;
  return { id: `close-${index}`, period, closed_at: `${period}-28T10:00:00Z`, closed_by: "contrôleur", total_qty: 2.25, total_value: 27.77625, items_count: 1,
    snapshot: { currency: "USD", basis: "month_end_movement_history", as_of: `${period}-28`, lines: [{ item_id: item, code: "ST-001", name: articles[0].name, unit: "kg", qty: 2.25, unit_cost: 12.345, value: 27.77625 }] } };
});
const rows: Record<string, unknown[]> = {
  warehouses, items: articles, stock_movements: movements, item_locations: [{ id: "loc", item_id: item, warehouse_id: a, quantity_on_hand: 8.5 }],
  stock_valuation_view: warehouses.map((warehouse, index) => ({ item_id: item, code: "ST-001", name: articles[0].name, unit: "kg", warehouse_id: warehouse.id, warehouse_code: warehouse.code, warehouse_name: warehouse.name, quantity_on_hand: index ? 2.25 : 8.5, average_cost: 12.345, stock_value: index ? 27.77625 : 104.9325 })),
  inventory_period_closes: closes, inventory_counts: [], inventory_variance_view: [], low_stock_alerts_view: [],
  inventory_valuation_by_category_view: [{ category: "Pièces", items_count: 1, total_qty: 10.75, fifo_value: 132.70875, avg_cost_value: 132.70875, variance: 0 }],
  inventory_turnover_view: [], stock_aging_view: [], inventory_slow_moving_view: [], inventory_role_audit: [],
};
async function list(route: Route, data: unknown[]) {
  const url = new URL(route.request().url()), offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 500);
  const page = data.slice(offset, offset + limit);
  await route.fulfill({ json: page, headers: { "content-range": `${offset}-${Math.max(offset, offset + page.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } });
}
test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/inventory_campaign_catalog", (route) => route.fulfill({ json: { campaigns: [], next: null } }));
  await page.route("**/rest/v1/rpc/inventory_cycle_prepare", (route) => route.fulfill({ json: { lines: [], due_total: 0, active_campaign: null, basis: "stock_value" } }));
  await page.route("**/rest/v1/rpc/inventory_campaign_preview", (route) => route.fulfill({ json: { item_scope: "warehouse", articles: 0 } }));
  await page.route(/\/rest\/v1\/(?!rpc\/)/, async (route) => {
    const table = new URL(route.request().url()).pathname.split("/").at(-1)!;
    if (table === "tenants") return route.fulfill({ json: { id: "t-1", name: "Entreprise de recette", currency: "EUR" } });
    if (table === "inventory_settings") return route.fulfill({ json: { default_warehouse_id: a, valuation_method: "CMP", adjustment_reason_required: true } });
    if (!(table in rows)) return route.fallback();
    if (table === "items" && new URL(route.request().url()).searchParams.has("id")) return list(route, []);
    return list(route, rows[table]);
  });
});
async function contained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator("main").evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}
for (const width of [320, 390, 768, 1440]) for (const path of ["/inventory", "/inventory/master-data", "/inventory/transactions", "/inventory/control", "/inventory/reporting", "/inventory/settings"]) {
  test(`${path} à ${width}px`, async ({ page }, info) => {
    const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width, height: 900 }); await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    await page.getByRole("status", { name: "Chargement des stocks" }).waitFor({ state: "hidden" });
    const tabs = page.locator('main [role="tablist"]').first();
    if (await tabs.count()) for (const tab of await tabs.getByRole("tab").all()) { await tab.click(); expect(errors).toEqual([]); await contained(page); }
    await contained(page);
    if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath("page.png"), fullPage: true });
    expect(errors).toEqual([]);
  });
}
test("le dépôt filtre les indicateurs, les listes et conserve les décimales EUR", async ({ page }) => {
  await page.goto("/inventory"); await expect(page.getByText("132,7088", { exact: true })).toBeVisible();
  await expect(page.locator(".recharts-pie-sector path").first()).toBeVisible();
  await page.getByRole("combobox", { name: "Dépôt" }).click(); await page.getByRole("option", { name: /B · Marchandises/ }).click();
  await expect(page.getByText("27,7763", { exact: true })).toBeVisible(); await expect(page.getByText("EUR", { exact: true }).first()).toBeVisible();
});
test("la récupération des indicateurs est explicite après une erreur", async ({ page }) => {
  let fail = true, calls = 0;
  await page.route("**/rest/v1/stock_valuation_view?*", async (route) => { calls++; return fail ? route.fulfill({ status: 500, json: { message: "Lecture indisponible" } }) : list(route, rows.stock_valuation_view); });
  await page.goto("/inventory"); await expect(page.getByRole("alert").getByText(/indicateurs ne peuvent/)).toBeVisible();
  expect(calls).toBe(1); fail = false; await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByText("132,7088", { exact: true })).toBeVisible(); expect(calls).toBe(2);
});
test("les clôtures filtrent le jeu complet avant pagination et exportent la devise figée", async ({ page }) => {
  await page.goto("/inventory/reporting?tab=clotures&q=2026&ps=1");
  await expect(page.getByTestId("close-history-table")).toContainText("2026");
  await expect(page.getByText(/4 résultat\(s\)/)).toBeVisible();
  const download = page.waitForEvent("download"); await page.getByTestId("export-csv").click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv).toContain("2026-04"); expect(csv).toContain("2026-01"); expect(csv).not.toContain("2025-"); expect(csv).toContain("USD");
});
test("les bons gardent unités, devise et référence et le dialogue rend le focus", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 900 }); await page.goto("/inventory/transactions");
  const transfer = page.getByRole("button", { name: "Transfert", exact: true }); await transfer.click();
  await contained(page); await page.keyboard.press("Escape"); await expect(transfer).toBeFocused();
  await page.getByRole("tab", { name: "Transferts", exact: true }).click();
  await page.getByRole("checkbox", { name: /Sélectionner les mouvements de la page/ }).check();
  await page.getByTestId("stock-slip-print").getByRole("button", { name: "Exporter" }).click();
  const downloaded = page.waitForEvent("download"); await page.getByTestId("btn-document-pdf-download").click();
  await (await downloaded).saveAs(info.outputPath("bon-transfert.pdf"));
});
test("un lecteur ne voit aucun export ni impression des mouvements", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", (route) => route.fulfill({ json: { roles: ["inventory_clerk"], permissions: ALL_PERMISSIONS.filter((permission) => permission !== "inventory.export") } }));
  await page.goto("/inventory/transactions"); await expect(page.getByTestId("btn-export-csv")).toHaveCount(0);
  await page.getByRole("checkbox", { name: /Sélectionner les mouvements de la page/ }).check(); await expect(page.getByTestId("stock-slip-print")).toHaveCount(0);
});
test("la clôture imprimée conserve sa devise et son tableau sur plusieurs pages", async ({ page }, info) => {
  const snapshotLines = Array.from({ length: 60 }, (_, index) => ({ item_id: `${item}-${index}`, code: `ST-${index + 1}`, name: `${articles[0].name} ${index + 1}`, unit: "kg", qty: 2.25, unit_cost: 12.345, value: 27.77625 }));
  const close = { ...closes[15], items_count: 60, total_qty: 135, total_value: 1666.575, snapshot: { ...closes[15].snapshot, lines: snapshotLines } };
  await page.route("**/rest/v1/inventory_period_closes?*", (route) => list(route, [close]));
  await page.setViewportSize({ width: 390, height: 900 }); await page.goto("/inventory/reporting?tab=clotures");
  await page.getByRole("button", { name: /Voir le détail de/ }).click();
  await expect(page.getByRole("dialog")).toContainText("USD"); await contained(page);
  await page.getByTestId("stock-close-print").getByRole("button", { name: "Exporter" }).click();
  const downloaded = page.waitForEvent("download"); await page.getByTestId("btn-document-pdf-download").click();
  await (await downloaded).saveAs(info.outputPath("cloture-stock.pdf"));
});
