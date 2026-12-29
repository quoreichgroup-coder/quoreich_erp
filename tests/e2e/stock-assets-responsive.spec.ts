import { readFile } from "node:fs/promises";
import type { Route } from "@playwright/test";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

const today = () => new Date().toISOString().slice(0, 10);
const article = "Équipement de maintenance et de contrôle avec une désignation particulièrement longue";
// Comme PostgREST : `offset` au-delà des lignes = page vide, total dans `content-range` (lectures paginées des stocks).
const paged = (rows: unknown[]) => (route: Route) => {
  const offset = Number(new URL(route.request().url()).searchParams.get("offset") ?? 0);
  const slice = rows.slice(offset);
  return route.fulfill({ json: slice, headers: { "content-range": `${offset}-${offset + slice.length - 1}/${rows.length}`,
    "access-control-expose-headers": "content-range" } });
};
test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["admin"], permissions: [
    ...ALL_PERMISSIONS, "assets.manage", "assets.depreciate", "assets.dispose", "assets.view", "assets.view_sensitive",
  ] } }));
  // Devise de la société : sans elle, l’export des mouvements est volontairement masqué.
  await page.route("**/rest/v1/tenants?*", r => r.fulfill({ json: { name: "Société de démonstration", currency: "XOF" } }));
  await page.route("**/rest/v1/stock_movements?*", paged(Array.from({ length: 20 }, (_, i) => ({
    id: `movement-${i + 1}`, movement_date: today(), created_at: `${today()}T08:00:00Z`,
    movement_type: i < 17 ? "receipt" : i === 17 ? "transfer_out" : i === 18 ? "transfer_in" : "adjustment",
    quantity: i < 17 ? i + 1 : i === 18 ? 2 : -1, unit_cost: 100, total_value: 100 * (i + 1),
    item: { code: `ART-${String(i + 1).padStart(3, "0")}`, name: `${article} ${i + 1}` },
    warehouse: { code: "DP-01", name: "Dépôt central de stockage des pièces et équipements" },
    entry: { piece_number: `ST-${i + 1}` }, reason: "Mouvement documenté après contrôle des quantités disponibles au dépôt central.",
  }))));
  await page.route("**/rest/v1/items?*", paged([{ id: "item-1", code: "ART-001", name: article, quantity_on_hand: 20, average_cost: 100, item_type: "stock" }]));
  await page.route("**/rest/v1/warehouses?*", paged([1, 2].map(i => ({ id: `wh-${i}`, code: `DP-0${i}`, name: `Dépôt ${i}` }))));
  await page.route("**/rest/v1/asset_read_view?*", paged(Array.from({ length: 17 }, (_, i) => ({
    id: `asset-${i + 1}`, asset_code: `FA-MOBILE-${String(i + 1).padStart(3, "0")}`, name: `${article} ${i + 1}`,
    acquisition_date: today(), acquisition_cost: 987654 + i,
  }))));
  await page.route("**/rest/v1/asset_depreciation_entries_read_view?*", paged([{ id: "DEP00001-1", period_date: today(), amount: 12345, journal_entry_id: "entry-1", asset: { name: article } }]));
  await page.route("**/rest/v1/asset_disposals_read_view?*", paged([{ id: "DIS00001-1", asset_id: "asset-1", disposal_date: today(), sale_price: 100000, journal_entry_id: "entry-2" }]));
});

const table = (page: Page) => page.getByRole("tabpanel").locator("table").first();
async function contained(page: Page) {
  expect(await page.locator("main").evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test("les quatre listes passent en cartes sans déborder ni perdre leurs lignes", async ({ page }, info) => {
  test.setTimeout(90_000);
  for (const [path, tabs] of [
    ["/inventory/transactions", ["Mouvements", "Transferts", "Ajustements et inventaires"]],
    ["/assets/transactions", ["Mouvements d'immobilisations"]],
  ] as const) {
    await page.goto(path);
    for (const tab of tabs) {
      // Compter dans le panneau de l'onglet sélectionné : juste après le clic, l'onglet précédent peut encore être affiché.
      const tabButton = page.getByRole("tab", { name: new RegExp(`^${tab}`) });
      await tabButton.click();
      await expect(tabButton).toHaveAttribute("aria-selected", "true");
      const panel = page.locator(`[id="${await tabButton.getAttribute("aria-controls")}"]`);
      await expect(panel.locator("table").first().locator("tbody tr").first()).toBeVisible();
      const count = await panel.locator("table").first().locator("tbody tr").count();
      for (const width of [320, 390, 767, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => table(page).locator("tbody tr").first().evaluate(e => getComputedStyle(e).display)).toBe(width < 768 ? "grid" : "table-row");
        await expect(table(page).locator("tbody tr")).toHaveCount(count);
        await contained(page);
        if (width === 390 || width === 1440) await table(page).locator("tbody tr").first().screenshot({ path: info.outputPath(`${path.startsWith("/inventory") ? "stock" : "actifs"}-${tabs.indexOf(tab)}-${width}.png`) });
      }
    }
  }
});

test("le stock conserve tri, pagination, sélection et portée de ses CSV", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/inventory/transactions");
  await expect(table(page).locator("tbody tr")).toHaveCount(15);
  await page.getByRole("button", { name: "Page suivante", exact: true }).click();
  await expect(table(page).locator("tbody tr")).toHaveCount(5);
  await page.getByRole("button", { name: "Page précédente", exact: true }).click();
  await table(page).getByRole("button", { name: "Quantité", exact: true }).click();
  await page.getByTestId("grid-menu-stock-movements-quantity").getByRole("button", { name: "Décroissant", exact: true }).click();
  await page.keyboard.press("Escape");
  const row = table(page).locator("tbody tr").first();
  await expect(row).toContainText("ART-017");
  await row.getByRole("checkbox").check();
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(row.getByRole("checkbox")).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  const selectedDownload = page.waitForEvent("download");
  await page.getByTestId("bulk-bar-stock").getByRole("button", { name: "Exporter les lignes", exact: true }).click();
  const selected = await selectedDownload;
  const selectedCsv = await readFile((await selected.path())!, "utf8");
  expect(selectedCsv).toContain("ART-017"); expect(selectedCsv).not.toContain("ART-016");
  await page.getByRole("tab", { name: "Transferts", exact: true }).click();
  const tabDownload = page.waitForEvent("download");
  await page.getByTestId("btn-export-csv").click();
  const tabCsv = await readFile((await (await tabDownload).path())!, "utf8");
  expect(tabCsv).toContain("ART-018"); expect(tabCsv).not.toContain("ART-001");
});

test("les formulaires de stock restent sur une colonne et gardent la saisie au redimensionnement", async ({ page }) => {
  for (const [name, field] of [["Ajustement de stock", "Quantité (±)"], ["Transfert", "Quantité"]]) {
    await page.setViewportSize({ width: 390, height: 600 });
    await page.goto("/inventory/transactions");
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(field, { exact: true }).fill("3");
    const fields = name === "Ajustement de stock" ? ["#adj-warehouse", "#adj-date"] : ["#tr-from", "#tr-to"];
    // Mesurer les deux champs dans la même image de l'animation d'ouverture.
    const boxes = await dialog.evaluate((element, selectors) => selectors.map(selector => {
      const box = element.querySelector(selector)!.getBoundingClientRect();
      return { width: box.width, left: box.left, top: box.top };
    }), fields);
    expect(boxes[0].width).toBeGreaterThan(250);
    expect(Math.abs(boxes[1].left - boxes[0].left)).toBeLessThan(1);
    expect(boxes[1].top).toBeGreaterThan(boxes[0].top + 30);
    expect(await dialog.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(dialog.getByLabel(field, { exact: true })).toHaveValue("3");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
});

test("les filtres d’immobilisations et leur CSV conservent le type choisi", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assets/transactions");
  await page.getByRole("combobox", { name: "Type de mouvement", exact: true }).click();
  await page.getByRole("option", { name: "Cession", exact: true }).click();
  await expect(table(page).locator("tbody tr")).toHaveCount(1);
  await expect(table(page).locator("tbody tr").first()).toContainText("DIS00001");
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(page.getByRole("combobox", { name: "Type de mouvement", exact: true })).toContainText("Cession");
  const pending = page.waitForEvent("download");
  await page.getByText("Exporter (CSV)", { exact: true }).click();
  const csv = await readFile((await (await pending).path())!, "utf8");
  expect(csv).toContain("DIS00001"); expect(csv).not.toContain("FA-MOBILE");
});

test("le lecteur ne récupère aucun montant masqué dans les cartes ou leurs attributs", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", r => r.fulfill({ json: { roles: ["viewer"], permissions: ["assets.view", "inventory.view"] } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/assets/transactions");
  const row = table(page).locator("tbody tr").filter({ hasText: "FA-MOBILE-001" });
  await expect(row).toContainText("•••••");
  expect(await row.evaluate(e => e.outerHTML)).not.toContain("987654");
  await expect(page.getByText("Exporter (CSV)", { exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Calculer les amortissements", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Contre-passer le dernier calcul", exact: true })).toHaveCount(0);
  await page.goto("/inventory/transactions");
  await expect(table(page).locator("tbody tr")).toHaveCount(15);
  await expect(page.getByRole("button", { name: "Ajustement de stock", exact: true })).toHaveCount(0);
});

test("la contre-passation demande un motif, permet de corriger une erreur et restitue le focus", async ({ page }, info) => {
  const reasons: string[] = [];
  await page.route("**/rest/v1/rpc/reverse_last_depreciation", r => {
    reasons.push(r.request().postDataJSON()._reason);
    return reasons.length === 1
      ? r.fulfill({ status: 400, json: { message: "Contrôle temporairement indisponible", code: "P0001" } })
      : r.fulfill({ json: "2026-10" });
  });
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/assets/transactions");
  const trigger = page.getByRole("button", { name: "Contre-passer le dernier calcul", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Contre-passer", exact: true });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Motif (obligatoire)").fill("  Correction du calcul validée  ");
  await page.screenshot({ path: info.outputPath("contre-passation-mobile.png"), fullPage: true });
  await page.setViewportSize({ width: 1024, height: 900 });
  await expect(dialog.getByLabel("Motif (obligatoire)")).toHaveValue("  Correction du calcul validée  ");
  await confirm.click();
  await expect(page.getByText("Contrôle temporairement indisponible", { exact: true })).toBeVisible();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  expect(reasons).toEqual(["Correction du calcul validée", "Correction du calcul validée"]);
});

test("les listes vides n’affichent aucune fausse sélection de ligne", async ({ page }) => {
  await page.route(/\/rest\/v1\/(stock_movements|asset_read_view|asset_depreciation_entries_read_view|asset_disposals_read_view)\?/, r => r.fulfill({ json: [] }));
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/inventory/transactions", "/assets/transactions"]) {
    await page.goto(path);
    await expect(table(page).locator("tbody")).toContainText(/Aucun/);
    await expect(table(page).locator("tbody").getByRole("cell")).toHaveCount(1);
    await expect(table(page).locator("tbody").getByRole("checkbox")).toHaveCount(0);
    await contained(page);
  }
});

// Repris du WIP du 10/12 et adapté : la catégorie unique du compte et la date de facture sont reprises,
// deux unités entières proposent une fiche par unité ; rien n'est ressaisi sur un écran de 320 px.
test("la création depuis une facture reprend les valeurs sans ressaisie sur mobile", async ({ page }, info) => {
  const writes: unknown[] = [];
  await page.route("**/rest/v1/assets?*", paged([]));
  await page.route("**/rest/v1/asset_categories?*", paged([{
    id: "category-source", name: "Matériel informatique", useful_life_years: 4,
    depreciation_method: "declining_balance", gl_asset_account_id: "account-2441",
  }]));
  await page.route("**/rest/v1/rpc/list_asset_acquisition_sources", r => r.fulfill({ json: [{
    line_id: "line-source", invoice_id: "invoice-source", invoice_number: "FF-2026-0123",
    invoice_date: today(), supplier_name: "Fournisseur de démonstration", line_no: 1,
    description: "Ordinateurs de bureau", quantity: 2, account_id: "account-2441", account_code: "2441",
    acquisition_cost: 54000.25, currency: "XOF",
  }] }));
  await page.route("**/rest/v1/rpc/create_asset_from_ap_line", r => {
    writes.push(r.request().postDataJSON());
    return r.fulfill({ json: { id: "asset-created", asset_code: "IMM-000001",
      assets: [{ id: "asset-created", asset_code: "IMM-000001" }, { id: "asset-created-2", asset_code: "IMM-000002" }] } });
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/assets/master-data");
  await page.getByRole("button", { name: "Depuis une facture fournisseur" }).click();
  const dialog = page.getByRole("dialog", { name: "Créer depuis une facture fournisseur" });
  await dialog.getByLabel("Ligne de facture").selectOption("line-source");
  await expect(dialog.getByLabel("Catégorie", { exact: true })).toHaveValue("category-source");
  await expect(dialog.getByText(/54\s*000,25\s*XOF/)).toBeVisible();
  await expect(dialog.getByLabel("Date de mise en service")).toHaveValue(today());
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("acquisition-depuis-facture-mobile.png"), fullPage: true });
  await dialog.getByRole("button", { name: "Créer 2 immobilisations", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("[data-sonner-toast]").getByText("2 immobilisations créées (IMM-000001 à IMM-000002)")).toBeVisible();
  expect(writes).toEqual([{ _line: "line-source", _category: "category-source", _in_service_date: today(), _per_unit: true }]);
});
