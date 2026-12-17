import { test, expect, ALL_PERMISSIONS, E2E_TENANT_ID, type Route } from "./fixtures/test";

const asset = { id: "asset-followup", tenant_id: E2E_TENANT_ID, asset_code: "IMM-RESP-001", name: "Équipement de maintenance avec une désignation particulièrement longue pour contrôler la fiche sur téléphone",
  category_id: "cat", category: { name: "Matériel informatique" }, acquisition_date: "2026-01-01", in_service_date: "2026-01-01",
  acquisition_cost: 1200, salvage_value: 0, accumulated_depreciation: 100, net_book_value: 1100, useful_life_months: 12,
  depreciation_method: "straight_line", status: "active", location: "Siège", opening_accumulated: 0, opening_date: null };
const rows = (items: unknown[]) => (route: Route) => route.fulfill({ json: items, headers: { "content-range": `0-${Math.max(0, items.length - 1)}/${items.length}`, "access-control-expose-headers": "content-range" } });

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "assets.manage", "assets.settings", "assets.depreciate", "assets.view", "assets.view_sensitive"] } }));
  await page.route("**/rest/v1/tenants?*", r => r.fulfill({ json: { name: "Société test", currency: "XOF" } }));
  await page.route("**/rest/v1/asset_read_view?*", rows([asset]));
  await page.route("**/rest/v1/asset_categories?*", rows([{ id: "cat", name: "Matériel informatique", depreciation_method: "straight_line", useful_life_years: 1 }]));
  await page.route("**/rest/v1/gl_accounts?*", rows([
    { id: "header", code: "28", name: "Regroupement", is_active: true, is_header: true },
    ...[["2441", "Matériel"], ["2844", "Amortissements"], ["6813", "Dotations"]].map(([code, name]) => ({ id: code, code, name: `${name} avec un libellé très long pour contrôler la largeur du sélecteur`, is_active: true, is_header: false })),
  ]));
  await page.route("**/rest/v1/asset_settings?*", r => r.fulfill({ json: { declining_coef_short: 1.5, declining_coef_mid: 2, declining_coef_long: 2.5, first_month_prorata: true } }));
  await page.route("**/rest/v1/rpc/list_asset_locations", r => r.fulfill({ json: { tenant_id: E2E_TENANT_ID, locations: ["Atelier", "Siège"], managed_asset_ids: [] } }));
  await page.route("**/rest/v1/rpc/get_asset_depreciation_plan", r => r.fulfill({ json: [
    { period: "2026-01", openingNBV: 1200, depreciationCharge: 100, accumulatedDep: 100, closingNBV: 1100, origin: "posted" },
    { period: "2026-02", openingNBV: 1100, depreciationCharge: 100, accumulatedDep: 200, closingNBV: 1000, origin: "forecast" },
  ] }));
});

for (const width of [320, 390, 768, 1440]) test(`catégories, création et fiche restent utilisables à ${width}px`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/assets/settings");
  await page.getByRole("button", { name: "Nouvelle catégorie" }).click();
  const account = page.getByLabel("Compte d'amortissements (28x)");
  await expect(account.locator('option[value="2844"]')).toBeEnabled();
  await expect(account.locator('option[value="header"]')).toBeDisabled();
  expect(await page.locator("main").evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`categories-${width}.png`), fullPage: true });

  await page.goto("/assets/master-data");
  const trigger = page.getByRole("button", { name: "Créer une fiche immobilisation" });
  await trigger.click();
  const creation = page.getByRole("dialog");
  await creation.getByLabel("Localisation", { exact: true }).selectOption("Atelier");
  await expect(creation.getByLabel("Localisation", { exact: true })).toHaveValue("Atelier");
  expect(await creation.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await creation.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(trigger).toBeFocused();

  await page.getByRole("button", { name: asset.asset_code, exact: true }).click();
  const detail = page.getByRole("dialog");
  await expect(detail.getByText("Suivi de la valeur")).toBeVisible();
  await detail.getByRole("radio", { name: "Année civile", exact: true }).click();
  await expect(detail.getByRole("table", { name: /Plan d’amortissement annuel/ })).toBeVisible();
  await expect(detail.getByText("Enregistrée", { exact: true })).toBeVisible();
  await expect(detail.getByText("Prévision", { exact: true })).toBeVisible();
  expect(await detail.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  expect(await detail.evaluate(e => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1; })).toBe(true);
  await page.screenshot({ path: info.outputPath(`fiche-annuelle-${width}.png`), fullPage: true });
  await detail.getByRole("button", { name: "Fermer la fenêtre" }).click();
  await expect(page.getByRole("button", { name: asset.asset_code, exact: true })).toBeFocused();
});
