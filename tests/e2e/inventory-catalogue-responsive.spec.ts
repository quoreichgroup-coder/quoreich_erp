import { readFile } from "node:fs/promises";
import { test, expect, E2E_TENANT_ID, type Page, type Route } from "./fixtures/test";

const longName = "Article de démonstration " + "ConditionnementEtApprovisionnementIndustriel".repeat(4);
const longReason = "Comptage en réserve " + "Les quantités ont été rapprochées du registre physique. ".repeat(12) + "Dernière remarque conservée.";
const depot = { id: "wh-stock", code: "DEP-01", name: "Réserve principale " + "LogistiqueInternationale".repeat(4),
  kind: "standard", purpose: "equipment_custody", status: "active", country: "BF", address: "Zone industrielle" };
const item = { id: "article-long", code: "ART-000001", name: longName, unit: "mW", unit_id: "mill", category: "Électricité",
  category_id: "elec", item_type: "stock", status: "active", series_id: "general", quantity_on_hand: 3.25, average_cost: 15,
  selling_price: 0, selling_price_exact: "0.00", sales_price_currency: "EUR", default_warehouse_id: depot.id };
const itemRows = [item, ...Array.from({ length: 16 }, (_, index) => ({
  ...item, id: `article-${index}`, name: index === 15 ? "=Hyperlink()" : `Composant ${index}`,
  code: `ART-000${String(index + 2).padStart(3, "0")}`,
}))];
const catalogue = {
  units: [{ id: "mill", code: "mW", name: "mW", active: true, precision: 3 }, { id: "mega", code: "MW", name: "MW", active: true, precision: 6 }],
  categories: [{ id: "elec", code: "ELEC", name: "Électricité", active: true, default_unit_id: "mill", default_item_type: "stock", series_id: "general", default_warehouse_id: depot.id, account_set_id: "account-stock" }],
  series: [{ id: "general", code: "GENERAL", name: "Série générale", active: true, prefix: "ART-", width: 6, next_number: 18, is_default: true }],
  permissions: { "inventory.manage_catalog": true, "inventory.manage_prices": true, "inventory.export": true, "inventory.import": true, "inventory.settings": true },
};

function list(route: Route, rows: unknown[]) {
  const query = new URL(route.request().url()).searchParams;
  const offset = Number(query.get("offset") ?? 0);
  const limit = Number(query.get("limit") ?? 500);
  const page = rows.slice(offset, offset + limit);
  return route.fulfill({ json: page, headers: {
    "content-range": `${offset}-${Math.max(offset, offset + page.length - 1)}/${rows.length}`,
    "access-control-expose-headers": "content-range",
  } });
}

async function mockStock(page: Page, onAction: (action: string, data: Record<string, unknown>) => void) {
  const references = structuredClone(catalogue);
  await page.route("**/rest/v1/rpc/inventory_catalog", async (route) => {
    const { _action, _data } = route.request().postDataJSON();
    expect(_data.expected_tenant).toBe(E2E_TENANT_ID);
    if (_action === "read") return route.fulfill({ json: references });
    onAction(_action, _data);
    if (_action === "save_unit" && !_data.id) {
      const unit = { id: "created-unit", code: _data.code, name: _data.name, active: _data.active, precision: Number(_data.precision) };
      references.units.push(unit);
      return route.fulfill({ json: unit });
    }
    const json = _action === "bulk_items"
      ? { applied: false, results: [{ id: item.id, ok: false, error: "Article utilisé : archivage refusé" }] }
      : { id: item.id };
    return route.fulfill({ json });
  });
  await page.route("**/rest/v1/items?*", (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.has("id")) return route.fulfill({ json: [] });
    return list(route, itemRows);
  });
  await page.route("**/rest/v1/posting_account_sets?*", (route) => list(route, [{
    id: "account-stock", kind: "item", code: "JE", name: "Jeu électrique", is_active: true, lines: [],
  }]));
  await page.route("**/rest/v1/warehouses?*", (route) => list(route, [depot]));
  await page.route("**/rest/v1/stock_valuation_view?*", (route) => list(route, [{
    item_id: item.id, code: item.code, name: item.name, unit: item.unit, warehouse_id: depot.id, warehouse_code: depot.code,
    warehouse_name: depot.name, quantity_on_hand: 3.25, average_cost: 15, stock_value: 48.75,
  }]));
  await page.route("**/rest/v1/stock_movements?*", (route) => list(route, [{
    id: "mv-adjustment", movement_type: "adjustment", movement_date: "2026-12-01", quantity: 3.25, item_id: item.id,
    warehouse_id: depot.id, reason: longReason, item, warehouse: depot, total_value: 48.75, unit_cost: 15,
    entry: { piece_number: "STK-0001" },
  }]));
}

async function contained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator("main").evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
}

for (const theme of ["light", "dark"] as const) {
  test(`catalogue Stocks simulé à quatre largeurs, en mode ${theme}`, async ({ page }, testInfo) => {
    const actions: { action: string; data: Record<string, unknown> }[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await mockStock(page, (action, data) => actions.push({ action, data }));
    await page.addInitScript((value) => localStorage.setItem("qerp-theme", value), theme);
    await page.setViewportSize({ width: 320, height: 824 });
    await page.goto("/inventory/master-data");
    const opener = page.getByRole("button", { name: /Consulter l.article ART-000001/ });
    await expect(opener).toBeVisible();
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 824 });
      await contained(page);
      if (width < 768) expect((await opener.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await opener.focus();
      await page.keyboard.press("Enter");
      const drawer = page.getByRole("dialog", { name: longName, exact: true });
      await expect(drawer.getByRole("table", { name: "Position de stock" })).toBeVisible();
      await expect(drawer.getByText("0.00 EUR")).toBeVisible();
      expect(await drawer.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      if (width < 768) expect(Math.round((await drawer.boundingBox())!.width)).toBe(width);
      if (width === 390) await page.screenshot({ path: testInfo.outputPath(`catalogue-drawer-${theme}-390.png`) });
      if (width === 1440) await page.screenshot({ path: testInfo.outputPath(`catalogue-drawer-${theme}-1440.png`) });
      await page.keyboard.press("Escape");
      await expect(opener).toBeFocused();
    }
    expect(actions).toEqual([]);
    await page.setViewportSize({ width: 320, height: 824 });
    const create = page.getByRole("button", { name: "Nouvel article", exact: true });
    await create.click();
    const form = page.getByRole("dialog", { name: "Nouvel article" });
    await expect(form.getByLabel("Code", { exact: true })).toHaveAttribute("readonly", "");
    await form.getByLabel("Libellé", { exact: true }).fill("Nouveau composant");
    await form.getByLabel("Catégorie", { exact: true }).selectOption("elec");
    await expect(form.getByLabel("Unité", { exact: true })).toHaveValue("");
    const defaults = form.getByRole("region", { name: "Valeurs de la catégorie" });
    await expect(defaults.getByText("JE · Jeu électrique")).toBeVisible();
    await expect(defaults.getByText("GENERAL · Série générale")).toBeVisible();
    await form.getByRole("button", { name: "Appliquer les valeurs de la catégorie" }).click();
    const unit = form.getByLabel("Unité", { exact: true });
    await expect(unit).toHaveValue("mill");
    const quickUnit = form.getByRole("button", { name: /Unité/i });
    const quickTitle = await quickUnit.textContent();
    await quickUnit.click();
    const reference = page.getByRole("dialog", { name: quickTitle ?? "" });
    await reference.getByLabel("Code", { exact: true }).fill("TEST-U");
    await reference.getByLabel("Libellé", { exact: true }).fill("Unité de contrôle");
    await reference.getByRole("button", { name: "Enregistrer" }).click();
    await expect(quickUnit).toBeFocused();
    await expect(unit).toHaveValue("created-unit");
    await expect(form.getByLabel("Libellé", { exact: true })).toHaveValue("Nouveau composant");
    expect(actions.pop()).toMatchObject({ action: "save_unit", data: { expected_tenant: E2E_TENANT_ID, code: "TEST-U" } });
    expect(await unit.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBe(16);
    expect((await unit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.setViewportSize({ width: 390, height: 824 });
    await expect(form.getByLabel("Libellé", { exact: true })).toHaveValue("Nouveau composant");
    await form.getByRole("button", { name: "Annuler" }).click();
    await expect(create).toBeFocused();

    await page.getByRole("checkbox", { name: "Sélectionner l’article ART-000001" }).check();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: "Sélectionner les articles de la page" })).toHaveJSProperty("indeterminate", true);
    const bulkBar = page.getByTestId("bulk-bar");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 824 });
      const targets = await bulkBar.getByRole("button").all();
      expect(targets).toHaveLength(3);
      for (const target of targets) {
        const box = (await target.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
    }
    const selectedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Exporter la sélection en CSV" }).click();
    const selectedCsv = await readFile((await (await selectedDownload).path())!, "utf8");
    expect(selectedCsv).toContain("ART-000001");
    expect(selectedCsv).not.toContain("ART-000017");
    const filteredDownload = page.waitForEvent("download");
    await page.getByTestId("btn-export-csv").click();
    const filteredCsv = await readFile((await (await filteredDownload).path())!, "utf8");
    expect(filteredCsv).toContain("ART-000017");
    expect(filteredCsv).toContain("'=Hyperlink()");
    await page.getByRole("button", { name: "Modifier la sélection", exact: true }).click();
    const bulk = page.getByRole("dialog", { name: "Modifier la sélection" });
    await expect(bulk.getByRole("list", { name: "Articles sélectionnés" })).toContainText(item.code);
    await bulk.getByLabel("Modification", { exact: true }).selectOption("archive");
    await bulk.getByLabel("Confirmer la sélection affichée").check();
    await bulk.getByRole("button", { name: "Appliquer", exact: true }).click();
    await expect(bulk.getByText(/Aucun article n’a été modifié/)).toBeVisible();
    expect(actions).toEqual([{ action: "bulk_items", data: { expected_tenant: E2E_TENANT_ID, ids: [item.id], changes: { status: "inactive" } } }]);
    await bulk.getByRole("button", { name: "Annuler" }).click();

    await page.getByRole("tab", { name: /^Dépôts/ }).click();
    const warehouseOpener = page.getByRole("button", { name: /Consulter le dépôt DEP-01/ });
    await warehouseOpener.click();
    await expect(page.getByRole("dialog", { name: depot.name }).getByText("Parc d’équipements")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(warehouseOpener).toBeFocused();
    await contained(page);

    await page.goto("/inventory/transactions?tab=adjustments");
    const movement = page.getByRole("button", { name: /Consulter le mouvement ART-000001/ });
    await movement.click();
    const adjustment = page.getByRole("dialog", { name: longName });
    await expect(adjustment.getByText(/Dernière remarque conservée/)).toBeVisible();
    await expect(adjustment.getByText("STK-0001")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(movement).toBeFocused();

    await page.goto("/inventory/settings?tab=catalogue");
    const units = page.getByRole("table", { name: "Unités" });
    await expect(units.getByRole("button", { name: "Modifier mW", exact: true })).toBeVisible();
    await expect(units.getByRole("button", { name: "Modifier MW", exact: true })).toBeVisible();
    await contained(page);
    await page.screenshot({ path: testInfo.outputPath(`catalogue-settings-${theme}-390.png`), fullPage: true });
    const seriesEdit = page.getByRole("button", { name: "Modifier GENERAL" });
    await seriesEdit.click();
    await expect(page.getByRole("dialog").getByLabel("Prochain numéro")).toHaveValue("18");
    await page.keyboard.press("Escape");
    await expect(seriesEdit).toBeFocused();
    await seriesEdit.click();
    const seriesForm = page.getByRole("dialog");
    await seriesForm.getByLabel("Libellé", { exact: true }).fill("Série générale modifiée");
    await seriesForm.getByRole("button", { name: "Enregistrer" }).click();
    await expect(seriesEdit).toBeFocused();
    expect(actions.at(-1)).toEqual({ action: "save_series", data: { expected_tenant: E2E_TENANT_ID, id: "general", name: "Série générale modifiée" } });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/inventory/master-data");
    await page.evaluate(() => { document.documentElement.style.zoom = "200%"; });
    const newItem = page.getByRole("button", { name: "Nouvel article", exact: true });
    const reach = async (target: typeof newItem) => {
      for (let count = 0; count < 150; count++) {
        await page.keyboard.press("Tab");
        if (await target.evaluate(el => el === document.activeElement)) return;
      }
      throw new Error("Action inaccessible avec Tab");
    };
    await reach(newItem);
    await page.keyboard.press("Enter");
    await reach(page.getByRole("dialog").getByRole("button", { name: "Annuler" }));
    await page.keyboard.press("Enter");
    await expect(newItem).toBeFocused();
    await reach(opener);
    await page.keyboard.press("Enter");
    const returnButton = page.getByRole("dialog").getByRole("button", { name: "Retour à la liste filtrée" });
    await reach(returnButton);
    await page.keyboard.press("Enter");
    await expect(opener).toBeFocused();
    await contained(page);
    expect(errors).toEqual([]);
  });
}

