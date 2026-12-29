import AxeBuilder from "@axe-core/playwright";
import { ALL_PERMISSIONS, E2E_TENANT_ID, test, expect, type Page, type Route } from "./fixtures/test";

/*
 * Audit 74, lot F : tout le module Stocks en anglais, aux trois largeurs. Les données simulées n'ont ni accent ni mot
 * français : tout accent lu dans la page est donc un texte resté en français. Chaque onglet est aussi contrôlé pour
 * les clés techniques affichées et le débordement horizontal.
 */
const contexteAnglais = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
  tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
const depots = [{ id: "w1", code: "OUA", name: "Ouagadougou central warehouse", status: "active", kind: "standard", purpose: "stock", is_default: true, site_id: null },
  { id: "w2", code: "BOB", name: "Bobo transit", status: "active", kind: "transit", purpose: "stock", country: "BF", site_id: null }];
const articles = Array.from({ length: 24 }, (_, i) => ({ id: `i${i}`, code: `PUMP-${String(i + 1).padStart(3, "0")}`, name: `Submersible pump ${i + 1} HP, stainless steel, with float switch`,
  unit: "unit", item_type: "stock", status: "active", category: "Pumps", quantity_on_hand: 12 + i, average_cost: 185_000 + i, reorder_level: 10, selling_price: 240_000 }));
const mouvements = Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, item_id: `i${i % 24}`, warehouse_id: "w1", movement_date: "2026-12-15", created_at: "2026-12-15T08:00:00Z",
  movement_type: ["receipt", "delivery", "adjustment", "transfer_out", "transfer_in"][i % 5], quantity: i % 5 === 1 ? -3 : 4, unit_cost: 185_000, total_value: (i % 5 === 1 ? -3 : 4) * 185_000,
  item: articles[i % 24], warehouse: depots[0], reason: "Checked on arrival", entry: { piece_number: `OD-2026-${String(i).padStart(6, "0")}` } }));
const regles = [{ id: "r1", item_id: "i0", warehouse_id: "w1", item: articles[0], warehouse: depots[0], method: "min_max", reorder_point: 20, safety_stock: 5, max_qty: 50, order_qty: 0, active: true },
  { id: "r2", item_id: "i1", warehouse_id: null, item: articles[1], warehouse: null, method: "reorder_point", reorder_point: 5, safety_stock: 1, max_qty: 0, order_qty: 8, active: false }];
const portee = [{ rule_id: "r1", item_id: "i0", warehouse_id: "w1", on_hand: 12, available_on_hand: 12, on_order: 4, on_order_production: 3, overdue_on_order: 2, reserved: 1, projected: 15, available_scope: true, scope_conflict: false,
  procurement_mode: "purchased", item_status: "active" }];
const valorisation = articles.map((a) => ({ item_id: a.id, code: a.code, name: a.name, unit: a.unit, category: a.category, warehouse_id: "w1", warehouse_code: "OUA", warehouse_name: depots[0].name,
  quantity_on_hand: a.quantity_on_hand, average_cost: a.average_cost, stock_value: a.quantity_on_hand * a.average_cost }));
const tables: Record<string, unknown[]> = {
  items: articles, warehouses: depots, stock_movements: mouvements, item_replenishment_rules: regles, replenishment_rule_scope_view: portee, stock_valuation_view: valorisation,
  sites: [{ id: "s1", code: "HQ", name: "Head office", city: "Ouagadougou", active: true }],
  inventory_period_closes: [{ id: "c1", period: "2026-11", closed_at: "2026-11-30T18:00:00Z", closed_by: "controller", total_qty: 12, total_value: 1_250_000, items_count: 3,
    snapshot: { currency: "XOF", basis: "month_end_movement_history", as_of: "2026-11-30", lines: [] } }],
  inventory_slow_moving_view: articles.slice(0, 20).map((a, i) => ({ item_id: a.id, code: a.code, name: a.name, category: a.category, quantity_on_hand: 5, stock_value: 925_000, days_since_last_movement: 90 + i,
    last_movement_date: "2026-08-01", movement_class: ["Lent", "Dormant", "Mort"][i % 3] })),
};
const campagne = { id: "k1", reference: "INV-0001", warehouse_id: "w1", item_scope: "warehouse", state: "counting", can_cancel: true,
  lines: articles.map((a, i) => ({ item_id: a.id, code: a.code, name: a.name, unit: a.unit, counted: i < 3 ? i : null, is_counted: i < 3, can_edit: true })) };

async function list(route: Route, data: unknown[]) {
  const url = new URL(route.request().url()), offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 500);
  const page = url.searchParams.get("id")?.startsWith("gt.") ? [] : data.slice(offset, offset + limit); // lecture par curseur : tout tient dans la première page
  await route.fulfill({ json: page, headers: { "content-range": `${offset}-${Math.max(offset, offset + page.length - 1)}/${data.length}`, "access-control-expose-headers": "content-range" } });
}
const rpc = (page: Page, name: string, json: unknown) => page.route(`**/rest/v1/rpc/${name}`, (r) => r.fulfill({ json }));

async function preparer(page: Page, anglais: boolean) {
  if (anglais) {
    await rpc(page, "my_language_context", contexteAnglais);
    await page.route(/\/rest\/v1\/languages/, (r) => r.fulfill({ json: [{ code: "fr", label: "French", direction: "ltr", default_locale: "fr-FR", is_source: true },
      { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  }
  await rpc(page, "my_access", { roles: ["admin"], permissions: [...new Set([...ALL_PERMISSIONS, "inventory.settings", "inventory.view", "inventory.count", "inventory.post_count", "inventory.export", "inventory.adjust",
    "inventory.move", "inventory.transfer", "inventory.import", "inventory.manage_catalog", "procurement.replenish"])] });
  await page.route("**/rest/v1/tenants?*", (r) => r.fulfill({ json: { id: E2E_TENANT_ID, name: "Demo company", currency: "XOF" } }));
  for (const [table, data] of Object.entries(tables)) await page.route(`**/rest/v1/${table}?*`, (r) => list(r, data));
  await page.route("**/rest/v1/inventory_settings?*", (r) => r.fulfill({ json: { default_warehouse_id: "w1", auto_je_on_movement: false, adjustment_reason_required: true } }));
  await rpc(page, "inventory_catalog", { units: [{ id: "u1", code: "unit", name: "Unit", active: true, precision: 0 }], categories: [{ id: "g1", code: "PUMPS", name: "Pumps", active: true, default_unit_id: "u1", default_item_type: "stock", series_id: "n1", default_warehouse_id: "w1" }],
    series: [{ id: "n1", code: "GENERAL", name: "General series", active: true, prefix: "PUMP-", width: 3, next_number: 25, is_default: true }],
    permissions: { "inventory.manage_catalog": true, "inventory.manage_prices": true, "inventory.export": true, "inventory.import": true, "inventory.settings": true } });
  await rpc(page, "inventory_campaign", campagne);
  await rpc(page, "inventory_campaign_preview", { item_scope: "warehouse", articles: 24 });
  await rpc(page, "inventory_campaign_policy", { percent: 2, value: 50_000 });
  await rpc(page, "inventory_campaign_numbering", { prefix: "INV-", width: 4, next: 2 });
  await rpc(page, "inventory_cycle_policy", { configured: false });
  await rpc(page, "inventory_campaign_timeline", [{ event: "opened", date: "2026-12-15T08:00:00Z", actor: "Awa Kone", reason: null }]);
  await rpc(page, "inventory_campaign_catalog", { next: null, campaigns: (["counting", "submitted", "validated"] as const).map((state, i) => ({ id: `k${i}`, reference: `INV-000${i + 1}`, warehouse_id: "w1", warehouse_code: "OUA",
    warehouse_name: depots[0].name, item_scope: "warehouse", state, opened_at: "2026-12-15T08:00:00Z", updated_at: "2026-12-15T09:00:00Z", total_lines: 24, counted_lines: 3, recount_lines: 2, recounted_lines: 1 })) });
  await rpc(page, "inventory_cycle_prepare", { active_campaign: null, signature: "sig", due_total: 40, basis: "stock_value", batch_size: 24,
    lines: articles.map((a, i) => ({ item_id: a.id, code: a.code, name: a.name, unit: a.unit, class: ["A", "B", "C", "N"][i % 4], last_validated: i % 2 ? "2026-06-30" : null, due_date: i % 2 ? "2026-12-31" : null })) });
  await rpc(page, "inventory_campaign_control", { id: "k1", reference: "INV-0001", state: "submitted", percent: 2, value: null,
    lines: articles.slice(0, 6).map((a, i) => ({ item_id: a.id, code: a.code, name: a.name, unit: a.unit, expected: 12, first_count: 12 - i, second_count: i > 3 ? 12 - i : null, effective_count: 12 - i, variance: -i,
      requires_recount: i > 1, recount_requested: i > 2, opening_unit_cost: 185_000 })) });
}

/** Rien ne dépasse, et aucun texte d'un même en-tête de tableau ne recouvre son voisin. */
async function contenu(page: Page, ou: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), ou).toBeLessThanOrEqual(1);
  expect(await page.locator("main").evaluate((e) => e.scrollWidth - e.clientWidth), ou).toBeLessThanOrEqual(1);
  const chevauchements = await page.locator("main tr").evaluateAll((lignes) => lignes.flatMap((ligne) => {
    const boites = [...ligne.children].map((c) => ({ c, r: c.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.height > 0);
    return boites.flatMap(({ c, r }, i) => boites.slice(i + 1).filter(({ r: s }) => Math.min(r.right, s.right) - Math.max(r.left, s.left) > 2 && Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 2)
      .map((autre) => `${c.textContent} / ${autre.c.textContent}`));
  }));
  expect(chevauchements, ou).toEqual([]);
}
async function sansFrancais(page: Page, ou: string) {
  const texte = await page.locator("main").evaluate((main) => {
    const attributs = [...main.querySelectorAll("*")].flatMap((e) => ["aria-label", "placeholder", "title"].map((a) => e.getAttribute(a) ?? ""));
    return [main.textContent ?? "", ...attributs].join("\n");
  });
  expect([...texte.matchAll(/\S*[àâçéèêëîïôùûœÀÉÈÊÎÔ]\S*/g)].map((m) => m[0]), `${ou} : français`).toEqual([]);
  expect([...texte.matchAll(/\b(?:inventory|common|maintenance)[.:][a-z_]+(?:\.\w+)?/g)].map((m) => m[0]), `${ou} : clé affichée`).toEqual([]);
}

const PAGES = {
  "/inventory/transactions": ["movements", "transfers", "adjustments", "campaign-catalog", "campaigns", "inventory-cycle", "campaign-control", "stock-types", "reservations", "equipment", "opening", "posting"],
  "/inventory/master-data": ["items", "warehouses", "replenishment", "sites", "bins", "batches", "serials"],
  "/inventory": [""], "/inventory/control": [""],
  "/inventory/reporting": ["valorisation", "rotation", "abc", "clotures", "exports"],
  "/inventory/settings": ["traitement", "catalogue", "inventaires", "documents", "comptabilite", "droits"],
} as const;

for (const width of [1440, 768, 390]) for (const [chemin, onglets] of Object.entries(PAGES)) {
  test(`stocks en anglais à ${width}px : ${chemin}`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await preparer(page, true);
    for (const onglet of onglets) {
      const depot = ["campaigns", "inventory-cycle"].includes(onglet) ? "&depot=w1" : onglet === "campaign-control" ? "&campaign=k1" : "";
      await page.goto(`${chemin}?tab=${onglet}${depot}`, { waitUntil: "networkidle" });
      await expect(page.locator("html")).toHaveAttribute("lang", /^en/);
      await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
      if (onglet === "campaign-control") await page.getByRole("button", { name: "View variances" }).click();
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator(onglet ? 'main [role="tabpanel"]:visible' : "main").first()).not.toBeEmpty();
      await info.attach(`${onglet || chemin.split("/").pop()}-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await sansFrancais(page, onglet);
      await contenu(page, onglet);
      const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect.soft(axe.violations.map((v) => `${v.id} : ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), `accessibilité, ${onglet}`).toEqual([]);
    }
  });
}

test("mouvements : recherche, tri par colonne et total de la sélection affichée", async ({ page }) => {
  await preparer(page, false);
  await page.goto("/inventory/transactions", { waitUntil: "networkidle" });
  const table = page.getByRole("tabpanel").locator("table").first();
  await expect(table).toContainText("15/12/2026");
  await page.getByPlaceholder(/pièce, motif/).fill("PUMP-007");
  await expect(table.locator("tbody tr").filter({ hasText: "PUMP-007" }).first()).toBeVisible();
  await expect(table.locator("tbody tr").filter({ hasText: "PUMP-001" })).toHaveCount(0);
  await expect(page.getByTestId("stock-movements-total")).toBeVisible();
  await table.locator("tbody tr").first().click();
  await expect(page).toHaveURL(/movement=m6/);
  await page.reload();
  await expect(page.getByRole("dialog")).toContainText("PUMP-007");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/movement=/);
});
