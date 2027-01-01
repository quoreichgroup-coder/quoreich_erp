import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: {
    roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.view", "procurement.followup", "procurement.rfq"],
  } }));
});

for (const remainsVisible of [true, false]) test(`le suivi filtré restitue le focus après actualisation : ligne ${remainsVisible ? "conservée" : "retirée"}`, async ({ page }) => {
  let changed = false;
  const order = { po_id: "followup-1", po_number: "PO-FOCUS", supplier_name: "Fournisseur", order_date: "2026-11-01", promised_date: "2026-11-20", followup_state: "late", value_remaining: 1000, days_late: 7 };
  await page.route("**/rest/v1/purchase_order_followup_view?*", route => route.fulfill({ json: [{ ...order, followup_state: changed && !remainsVisible ? "on_time" : "late" }] }));
  await page.route("**/rest/v1/rpc/reschedule_purchase_order", route => { changed = true; return route.fulfill({ json: null }); });
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Suivi des livraisons", exact: true }).click();
  const panel = page.getByRole("region", { name: "Suivi des livraisons", exact: true });
  await panel.getByRole("button", { name: "En retard (1)", exact: true }).click();
  const trigger = panel.getByRole("button", { name: "Replanifier", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Nouvelle date", { exact: true }).fill("2026-12-05");
  await dialog.getByLabel("Motif (obligatoire)", { exact: true }).fill("Confirmation fournisseur");
  await dialog.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  if (remainsVisible) await expect(trigger).toBeFocused();
  else {
    await expect(trigger).toHaveCount(0);
    await expect(panel.getByRole("heading", { name: "Suivi des livraisons", exact: true })).toBeFocused();
  }
});

async function awardedDetail(page: Page) {
  await page.route("**/rest/v1/rfqs?*", route => route.fulfill({ json: [{ id: "rfq-awarded", rfq_number: "DP-ATTRIBUEE", title: "Équipement", status: "awarded", lines: [{ id: "line-1" }], suppliers: [{ status: "responded" }] }] }));
  await page.route("**/rest/v1/rfq_lines?*", route => route.fulfill({ json: [{ id: "line-1", line_no: 1, description: "Équipement", quantity: 1 }] }));
  await page.route("**/rest/v1/rfq_suppliers?*", route => route.fulfill({ json: [] }));
  await page.route("**/rest/v1/rfq_comparison?*", route => route.fulfill({ json: [{ rfq_line_id: "line-1", line_no: 1, supplier_id: "supplier-1", supplier_name: "Fournisseur retenu", unit_price: 1000, unit_price_base: 1000, amount_base: 1000, currency: "XOF" }] }));
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: "Demandes de prix", exact: true }).click();
  await page.getByRole("button", { name: "DP-ATTRIBUEE", exact: true }).click();
  return page.getByRole("table", { name: "Comparatif des offres", exact: true }).getByTestId("rfq-offer-row").getByRole("cell").last();
}

test("une attribution en chargement n'affirme pas une absence de sélection", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rfq_awards?*", async route => { await gate; await route.fulfill({ json: [{ id: "award-1", rfq_line_id: "line-1", supplier_id: "supplier-1", supplier: { name: "Fournisseur retenu" }, cheapest: true }] }); });
  const retained = await awardedDetail(page);
  try { await expect(retained.getByRole("status")).toHaveText("Chargement de l'attribution…"); }
  finally { release(); }
  await expect(retained).toHaveText(/^(?:Retenue\s*)?Oui$/);
});

test("une attribution en erreur annonce son indisponibilité et propose une récupération", async ({ page }) => {
  await page.route("**/rest/v1/rfq_awards?*", route => route.fulfill({ status: 400, json: { message: "Attribution indisponible" } }));
  const retained = await awardedDetail(page);
  await expect(retained).toHaveText(/^(?:Retenue\s*)?Attribution indisponible$/, { timeout: 20_000 });
  await expect(page.getByRole("button", { name: "Réessayer le chargement de l'attribution", exact: true })).toBeVisible();
});

test("les paramètres des achats se parcourent au clavier sur téléphone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/procurement/settings");
  const tabs = page.getByRole("tablist", { name: "Sections des paramètres des achats", exact: true });
  await tabs.getByRole("tab", { name: "Général", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  const selected = tabs.getByRole("tab", { name: "Contrôles et suivi", exact: true });
  await expect(selected).toBeFocused();
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Contrôles et suivi", exact: true })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Contrôles et suivi", exact: true }).getByRole("heading").first()).toBeVisible();
  // Le chargement des textes de la section ne doit pas faire perdre l'onglet.
  await page.waitForLoadState("networkidle");
  await expect(selected).toBeFocused();
  expect(await page.locator("main").evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
});

test("le détail de clôture restitue son initiateur malgré le focus initial sur Fermer", async ({ page }) => {
  await page.route("**/rest/v1/inventory_period_closes?*", route => route.fulfill({ status: 206, headers: {
    "access-control-expose-headers": "content-range", "content-range": "0-0/1",
  }, json: [{
    id: "close-focus", period: "2026-10", closed_at: "2026-11-01T08:00:00Z", items_count: 0, total_qty: 0, total_value: 0, snapshot: [],
  }] }));
  await page.goto("/inventory/reporting?tab=clotures");
  await expect(page.getByTestId("close-history-table")).toBeVisible();
  const trigger = page.getByRole("button", { name: "Voir le détail de 2026-10", exact: true });
  await trigger.click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Fermer", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  const row = page.getByTestId("close-row-close-focus").getByRole("button", { name: /Ouvrir le détail/ });
  await row.focus();
  await page.keyboard.press("Enter");
  dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("les rapports et contrôles des achats restent contenus à 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const contained = async () => {
    expect(await page.locator("main").evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  };
  await page.goto("/procurement/reporting");
  await expect(page.getByTestId("procurement-report-kpis")).toBeVisible();
  await contained();
  await page.goto("/procurement/control");
  await expect(page.getByRole("heading", { name: "Contrôle des achats", exact: true })).toBeVisible();
  await contained();
  for (const tab of ["Délais du cycle", "Audit"]) {
    await page.getByRole("tab", { name: tab, exact: true }).click();
    await expect(page.getByRole("tabpanel", { name: tab, exact: true })).toBeVisible();
    await contained();
  }
});
