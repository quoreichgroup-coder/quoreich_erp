import { readFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/*
 * Écrans Achats et import : l'adresse garde la vue ouverte, la recherche et les vues filtrent la liste, la pièce et le
 * dossier s'ouvrent en panneau, un fichier se dépose dans les pièces jointes.
 */
const orders = Array.from({ length: 20 }, (_, i) => ({ id: `po${i + 1}`, po_number: `BC-2026-${String(i + 1).padStart(5, "0")}`, supplier_id: "s1", supplier: { name: i === 19 ? "Électro Sahel" : "COMAFRIQUE" },
  order_date: "2026-11-05", status: i === 0 ? "draft" : "approved", supply_type: i % 2 ? "import" : "local", total: 1000 * (i + 1), lines: [{ id: `l${i}`, po_id: `po${i + 1}`, description: "Joint torique", quantity: 1, unit_cost: 1000 * (i + 1), total: 1000 * (i + 1) }],
  import_file_orders: i === 1 ? [{ import_file: { id: "f1", file_number: "IMP-2026-0001", status: "in_transit", eta: "2026-12-20" } }] : [] }));
const file = (id: string, n: number, status: string) => ({ id, tenant_id: "t-1", file_number: `IMP-2026-000${n}`, supplier_id: "s1", supplier: { name: "COMAFRIQUE" }, forwarder: { name: "Transit Express" },
  orders: n === 1 ? [{ po_id: "po2" }] : [], status, incoterm: "FOB", transport_mode: "sea", bill_of_lading: `MSCU${n}`, origin_country: "CN", destination_country: "BF", tec_category: 10, eta: "2026-12-20", created_at: "2026-11-01T00:00:00Z" });
const files = [file("f1", 1, "in_transit"), file("f2", 2, "arrived"), file("f3", 3, "allocated")];
const tracking = [
  { import_file_id: "f1", tracking_state: "delayed", delay_days: 5, departure_date: "2026-11-10", departure_class: "actual" },
  { import_file_id: "f2", tracking_state: "arrived", delay_days: 0, departure_date: "2026-11-02", departure_class: "estimated" },
  { import_file_id: "f3", tracking_state: "delivered", delay_days: 0, departure_date: null, departure_class: null }];

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "procurement.requisition", "procurement.order", "procurement.receive", "procurement.import", "documents.attach"] } }));
  const rows: Record<string, unknown> = { purchase_orders: orders, import_files: files, shipment_tracking_status: tracking, suppliers: [{ id: "s1", name: "COMAFRIQUE", country: "CN", status: "active" }] };
  for (const [table, json] of Object.entries(rows)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET" ? r.fulfill({ json }) : r.fallback());
});

const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

test("commandes : recherche sans accent, pages, et pièce ouverte gardée par l'adresse", async ({ page }) => {
  await page.goto("/procurement/transactions?tab=po");
  await expect(page.getByTestId("purchase-order-row")).toHaveCount(15);
  await page.getByRole("searchbox", { name: /Rechercher une commande/ }).fill("electro");
  await expect(page.getByTestId("purchase-order-row")).toHaveCount(1);
  await page.getByTestId("purchase-order-row").getByRole("button", { name: "BC-2026-00020", exact: true }).click();
  await expect(page).toHaveURL(/tab=po&po=po20/);
  await page.reload();
  await expect(page.getByRole("dialog")).toContainText("BC-2026-00020");
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/po=po20/);
  for (const adresse of ["tab=po&po=inconnu", "tab=returns&return=inconnu", "tab=rfq&rfq=inconnu", "tab=imports&file=inconnu"]) {
    await page.goto(`/procurement/transactions?${adresse}`);
    await expect(page.getByText("Pièce associée indisponible dans la société active."), adresse).toBeVisible();
  }
  await page.goto("/procurement/transactions?tab=nimporte");
  await expect(page.getByRole("tab", { name: /Demandes d'achat/ })).toHaveAttribute("aria-selected", "true");
});

test("commandes : une sélection ne survit pas à une recherche", async ({ page }) => {
  await page.goto("/procurement/transactions?tab=po");
  await page.getByRole("checkbox", { name: "Sélectionner BC-2026-00001", exact: true }).click();
  await expect(page.getByTestId("bulk-bar-po")).toBeVisible();
  await page.getByRole("searchbox", { name: /Rechercher une commande/ }).fill("00002");
  await expect(page.getByTestId("bulk-bar-po")).toHaveCount(0);
});

test("dossiers d'import : indicateurs, départ et onglets du dossier, téléphone et bureau", async ({ page }, info) => {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/procurement/transactions?tab=imports");
    await expect(page.getByTestId("import-file-row")).toHaveCount(3);
    await expect(page.getByTestId("import-file-row").filter({ hasText: "IMP-2026-0002" })).toContainText("02/11/2026Estimé");
    await sansDebordement(page);
    await page.screenshot({ path: info.outputPath(`dossiers-${width}.png`), fullPage: true });
    await page.getByTestId("import-view-late").click();
    await expect(page.getByTestId("import-view-late")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("import-file-row")).toHaveCount(1);
    await page.getByTestId("import-file-row").getByRole("button", { name: "IMP-2026-0001", exact: true }).click();
    const detail = page.getByTestId("import-file-detail");
    await expect(detail.getByTestId("import-facts")).toContainText("Transit Express");
    await detail.getByRole("tab", { name: "Coûts et douane", exact: true }).click();
    await expect(page).toHaveURL(/view=late.*file=f1.*section=costs/);
    await page.screenshot({ path: info.outputPath(`dossier-${width}.png`) });
    // Une saisie commencée survit au changement d'onglet.
    await detail.getByLabel("Libellé / facture").fill("Fret en cours");
    await detail.getByRole("tab", { name: "Suivi", exact: true }).click();
    await detail.getByRole("tab", { name: "Coûts et douane", exact: true }).click();
    await expect(detail.getByLabel("Libellé / facture")).toHaveValue("Fret en cours");
    await sansDebordement(page);
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page).toHaveURL(/tab=imports&view=late$/);
    // Le bouton Retour ferme le dossier d'un coup, sans repasser par ses onglets.
    await page.getByTestId("import-file-row").getByRole("button", { name: "IMP-2026-0001", exact: true }).click();
    await detail.getByRole("tab", { name: "Suivi", exact: true }).click();
    await detail.getByRole("tab", { name: "Documents", exact: true }).click();
    await page.goBack();
    await expect(detail).toHaveCount(0);
  }
});

test("dossiers d'import : numéro et suivi restent sur une seule ligne", async ({ page }) => {
  const longs = files.map((f, i) => ({ ...f, file_number: `2026-XXX-MER-01${i}`, supplier: { name: "Société africaine de pompes et de matériel hydraulique" } }));
  await page.route("**/rest/v1/import_files?*", (r) => r.fulfill({ json: longs }));
  await page.route("**/rest/v1/shipment_tracking_status?*", (r) => r.fulfill({ json: tracking.map((s) => ({ ...s, tracking_state: "on_time", delay_days: 0 })) }));
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/procurement/transactions?tab=imports");
    const row = page.getByTestId("import-file-row").first();
    for (const cible of [row.getByRole("button", { name: /^2026-XXX-MER-/ }), row.getByTestId("tracking-state")]) {
      const lignes = await cible.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size; });
      expect(lignes, `${width}px`).toBe(1);
    }
    await sansDebordement(page);
  }
});

test("dossier : un fichier déposé est prêt à être joint", async ({ page }) => {
  await page.goto("/procurement/transactions?tab=imports&file=f1&section=documents");
  const zone = page.getByTestId("import-file-detail").getByTestId("attachment-drop");
  await expect(zone).toBeVisible();
  const data = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(["%PDF"], "connaissement.pdf", { type: "application/pdf" })); return d; });
  await zone.dispatchEvent("dragover", { dataTransfer: data });
  await zone.dispatchEvent("drop", { dataTransfer: data });
  await expect(zone).toContainText("Prêt à joindre : connaissement.pdf");
});

test("tableau de bord : la commande s'ouvre dans Transactions, les brouillons ne comptent pas", async ({ page }) => {
  await page.goto("/procurement");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await page.getByRole("button", { name: "BC-2026-00002", exact: true }).click();
  await expect(page).toHaveURL(/procurement\/transactions\?tab=po&po=po2$/);
  await expect(page.getByRole("dialog")).toContainText("BC-2026-00002");
});

/** Valeurs d'un fichier de traduction, à plat. */
const valeurs = (langue: string): string[] => ["procurement", "documents", "common", "maintenance", "payables"].flatMap((ns) => {
  const lire = (o: unknown): string[] => typeof o === "string" ? [o] : Object.values(o as object).flatMap(lire);
  return lire(JSON.parse(readFileSync(`src/i18n/locales/${langue}/${ns}.json`, "utf8")));
});

for (const largeur of [390, 1440]) test(`écrans d'achat en anglais à ${largeur}px`, async ({ page }) => {
  test.setTimeout(120_000);
  const anglais = new Set(valeurs("en"));
  const francais = new Set(valeurs("fr").filter((v) => !anglais.has(v) && /\p{L}{3}/u.test(v)));
  await page.setViewportSize({ width: largeur, height: 900 });
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
    tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  const chemins = ["/procurement", ...["requisitions", "rfq", "po&po=po2", "gr", "returns", "followup", "imports", "posting"].map((t) => `/procurement/transactions?tab=${t}`),
    ...["summary", "goods", "tracking", "costs", "documents"].map((s) => `/procurement/transactions?tab=imports&file=f1&section=${s}`)];
  for (const chemin of chemins) {
    await page.goto(chemin);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator(chemin.includes("file=") ? "[data-testid=import-file-detail]" : "h1").first()).toBeVisible();
    await expect(page.getByText(/^(Chargement|Loading)…$/)).toHaveCount(0);
    await sansDebordement(page);
    const lus = await page.evaluate(() => {
      const vus = new Set<string>(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) if (!/^(SCRIPT|STYLE)$/.test(w.currentNode.parentElement!.tagName)) vus.add(w.currentNode.textContent!.trim());
      for (const e of document.querySelectorAll("[aria-label],[placeholder],[title]")) for (const a of ["aria-label", "placeholder", "title"]) vus.add(e.getAttribute(a)?.trim() ?? "");
      return [...vus].filter(Boolean);
    });
    expect.soft(lus.filter((t) => francais.has(t)), `${chemin} : textes restés en français`).toEqual([]);
    expect.soft(lus.filter((t) => /^(procurement|maintenance|common|documents|payables)[:.][a-z_.]+$/.test(t)), `${chemin} : clés brutes`).toEqual([]);
  }
});
