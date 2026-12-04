import { ALL_PERMISSIONS, expect, test } from "./fixtures/test";

const tenant = "t-1";

test("l’import vérifie le prix français et conserve l’identifiant de lot", async ({ page }, info) => {
  const operations: { action: string; data: Record<string, unknown> }[] = [];
  await page.route("**/rest/v1/rpc/my_access", (route) => route.fulfill({
    json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.manage_catalog", "inventory.import"] },
  }));
  await page.route("**/rest/v1/rpc/inventory_catalog", (route) => route.fulfill({
    json: { units: [], categories: [], series: [], permissions: { "inventory.manage_catalog": true, "inventory.import": true } },
  }));
  await page.route("**/rest/v1/rpc/inventory_import", (route) => {
    const { _action, _data } = route.request().postDataJSON();
    operations.push({ action: _action, data: _data });
    return route.fulfill({ json: { batch_id: _data.batch_id, mode: "create", total: 1, valid: 1, errors: [],
      inserted: 1, updated: 0, rows: [{ sourceLine: 2, name: "Papier", item_type: "stock", selling_price: "12.50", sales_price_currency: "EUR" }] } });
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/inventory/master-data");
  const open = page.getByRole("button", { name: /^Importer/ });
  await open.click();
  const form = page.getByRole("dialog");
  await form.getByLabel("Fichier du catalogue").setInputFiles({
    name: "catalogue.csv", mimeType: "text/csv", buffer: Buffer.from("Nom;Prix de vente;Devise de vente\nPapier;12,50;EUR\n"),
  });
  await form.getByRole("button", { name: "Prévisualiser" }).click();
  await expect(form.getByRole("table", { name: "Aperçu du catalogue" })).toContainText("12,50 EUR");
  await page.screenshot({ path: info.outputPath("import-apercu.png") });
  await form.getByRole("button", { name: "Appliquer les lots" }).click();
  await expect(form).toContainText("1 créations, 0 mises à jour confirmées.");
  expect(operations.map(({ action }) => action)).toEqual(["preview", "apply"]);
  expect(operations[0].data).toMatchObject({ expected_tenant_id: tenant, rows: [{ name: "Papier", selling_price: "12,50" }] });
  expect(operations[1].data.batch_id).toBe(operations[0].data.batch_id);
  await form.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(open).toBeFocused();
});

test("une proposition au prix indisponible reste à confirmer", async ({ page }, info) => {
  const prices: unknown[] = [];
  const proposal = { id: "prop-1", status: "proposed", item: { code: "STK", name: "Article", unit: "kg" },
    currency: "EUR", quantity: 2, price_issue: "currency_mismatch", offered_price_amount: "12345678901234.9876", offered_currency: "USD" };
  await page.route("**/rest/v1/rpc/my_access", (route) => route.fulfill({
    json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.replenish"] },
  }));
  await page.route("**/rest/v1/tenants?*", (route) => route.fulfill({
    json: { id: tenant, name: "Société de recette", currency: "EUR" },
  }));
  await page.route("**/rest/v1/replenishment_proposals?*", (route) => route.fulfill({
    json: [proposal], headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" },
  }));
  await page.route("**/rest/v1/rpc/resolve_replenishment_proposal_price", (route) => {
    prices.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.setViewportSize({ width: 768, height: 840 });
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /Réapprovisionnement/ }).click();
  const row = page.getByTestId("replenishment-proposal-row");
  // Valeur exacte, au format français (espaces fines insécables, virgule décimale).
  await expect(row).toContainText(/12\s345\s678\s901\s234,9876 USD/);
  await expect(row).toContainText("Prix à confirmer");
  await row.getByRole("button", { name: "Confirmer un prix" }).click();
  const price = page.getByLabel("Prix unitaire (EUR)");
  await expect(price).toBeVisible();
  await price.fill("0,0000");
  await page.screenshot({ path: info.outputPath("reapprovisionnement-prix.png") });
  await page.getByRole("button", { name: "Enregistrer le prix" }).click();
  await expect.poll(() => prices).toEqual([{ _id: proposal.id, _amount: "0", _currency: "EUR" }]);
});

test("l’équipement s’ouvre au clavier et restitue le focus à son bouton", async ({ page }, info) => {
  const requests: unknown[] = [];
  const equipment = { id: "equipment-1", code: "EQ-42", name: "Projecteur", origin: "administrative",
    condition: "serviceable", availability: "available", version: 1, current_custody: null };
  await page.route("**/rest/v1/rpc/inventory_equipment", (route) => {
    const { _data } = route.request().postDataJSON();
    requests.push(_data);
    return route.fulfill({ json: { tenant_id: tenant, permissions: { assign: false, transfer: false, link_asset: false },
      ...(_data.id ? { equipment, events: [] } : { equipment: [equipment] }) } });
  });
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto("/inventory/transactions?tab=equipment");
  const open = page.getByRole("button", { name: /Ouvrir Projecteur/ });
  await open.press("Enter");
  const detail = page.getByRole("dialog", { name: "Projecteur" });
  await expect(detail).toContainText("EQ-42");
  await expect(detail.getByRole("button", { name: "Remettre" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("equipement-detail.png") });
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  expect(requests).toEqual([{ expected_tenant_id: tenant }, { expected_tenant_id: tenant, id: equipment.id }]);
});

test("un lien d’article ne ressort pas dans une autre société", async ({ page }) => {
  const first = { id: "item-societe-a", code: "ART-A", name: "Article société A", unit: "kg", item_type: "stock", status: "active" };
  const second = { ...first, id: "item-societe-b", code: "ART-B", name: "Article société B" };
  const scopes: (string | null)[] = [];
  let company = tenant;
  await page.route("**/rest/v1/profiles?*", (route) => route.fulfill({ json: { tenant_id: company } }));
  await page.route("**/rest/v1/rpc/inventory_catalog", (route) => route.fulfill({
    json: { units: [], categories: [], series: [], permissions: {} },
  }));
  await page.route("**/rest/v1/items?*", (route) => {
    const filters = new URL(route.request().url()).searchParams;
    if (filters.has("id")) return route.fulfill({ json: [] });
    const scope = filters.get("tenant_id");
    scopes.push(scope);
    const records = scope === "eq." + tenant ? [first] : scope === "eq.t-2" ? [second] : [];
    return route.fulfill({ json: records, headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" } });
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/inventory/master-data?item=" + first.id);
  await expect(page.getByRole("dialog", { name: first.name })).toBeVisible();
  company = "t-2";
  await page.reload();
  const unavailable = page.getByRole("dialog", { name: "Fiche article" });
  await expect(unavailable).toContainText("Cette fiche est introuvable dans la société active.");
  await expect(page.getByRole("dialog", { name: first.name })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Consulter l.article ART-B/ })).toBeVisible();
  expect(scopes).toContain("eq." + tenant);
  expect(scopes).toContain("eq.t-2");
});
