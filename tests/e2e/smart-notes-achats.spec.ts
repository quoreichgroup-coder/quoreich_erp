import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";

/* Smart Notes, F08 : un résultat va dans la quantité ou le coût d'une demande d'achat en brouillon, sans rien enregistrer. */
const article = { id: "it1", code: "ROUL", name: "Roulement", unit: "PCE", unit_precision: 0, item_type: "stock" };

async function ouvrir(page: Page, { modules = ["Procurement"], droit = true } = {}) {
  await page.route(/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"],
    permissions: [...ALL_PERMISSIONS, "procurement.requisition", "procurement.order", ...(droit ? ["notes.use"] : [])] } }));
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: modules.map((module) => ({ capability: "smart_notes", module })) }));
  await page.route(/rpc\/document_item_page/, (r) => r.fulfill({ json: (r.request().postDataJSON() as { _after: string | null })._after ? [] : [article] }));
  await page.route(/rest\/v1\/tenants\?/, (r) => {
    const societe = { id: "t-1", name: "Société", currency: "XOF" };
    return r.fulfill({ json: r.request().headers().accept?.includes("vnd.pgrst.object") ? societe : [societe] });
  });
  const etat = { notes: 0, ecritures: 0, refus: false };
  await page.route(/rpc\/smart_calculation/, (r) => {
    etat.notes += 1;
    if (etat.refus) return r.fulfill({ status: 403, json: { code: "42501", message: "Smart Notes n'est pas disponible dans ce module" } });
    return r.fulfill({ json: /_add/.test(r.request().url()) ? "c" : [{ id: "c1", mode: "commercial", expression: "1500*12", result: "18000", rounded: false, unit: null, created_at: "2026-12-28T08:00:00Z" }] });
  });
  page.on("request", (r) => { if (r.method() !== "GET" && /rest\/v1\/(purchase_requisitions|requisition_lines|rpc\/\w*(requisition|procurement|draft)\w*)/.test(r.url())) etat.ecritures += 1; });
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: /Nouvelle demande/ }).first().click({ timeout: 30_000 });
  const fenetre = page.getByRole("dialog", { name: "Nouvelle demande d'achat" });
  await expect(fenetre).toBeVisible();
  return { etat, fenetre, bulle: page.getByTestId("insert-result"),
    quantite: page.locator('input[aria-label="Quantité ligne 1"]'), cout: page.locator('input[aria-label="Coût estimé ligne 1"]') };
}

for (const [width, height] of [[320, 640], [390, 844], [1440, 900]] as const) {
  test(`demande d'achat : quantité à la précision de l'article, coût repris d'un calcul à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const { etat, fenetre, bulle, quantite, cout } = await ouvrir(page);
    await fenetre.getByLabel("Article ligne 1").selectOption("it1");
    // Le bouton ne doit pas écraser la case : la valeur reste lisible.
    for (const champ of [quantite, cout]) expect((await champ.boundingBox())!.width).toBeGreaterThanOrEqual(72);
    await page.screenshot({ path: info.outputPath("champ.png") });
    await fenetre.getByRole("button", { name: "Calculer pour le champ « Quantité ligne 1 »" }).click();
    await bulle.getByLabel("Calcul", { exact: true }).fill("10/3");
    await bulle.getByRole("button", { name: "Calculer", exact: true }).click();
    await expect(bulle).toContainText("3 PCE");
    await expect(bulle).toContainText("arrondi à l'unité");
    await page.screenshot({ path: info.outputPath("apercu.png") });
    await expect(quantite).toHaveValue("1"); // rien avant la confirmation
    await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
    await expect(quantite).toHaveValue("3");
    await fenetre.getByRole("button", { name: "Calculer pour le champ « Coût estimé ligne 1 »" }).click();
    await bulle.getByRole("list").getByRole("button").first().click();
    await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
    await expect(cout).toHaveValue("18000");
    await expect(fenetre.getByTestId("doc-footer-total")).toHaveText(/^54\s000/); // le total reste calculé par QERP
    expect(etat.ecritures).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("fonction éteinte pendant l'usage : le serveur refuse et la ligne ne change pas", async ({ page }) => {
  const { etat, fenetre, bulle, quantite } = await ouvrir(page);
  await fenetre.getByRole("button", { name: "Calculer pour le champ « Quantité ligne 1 »" }).click();
  await bulle.getByRole("list").getByRole("button").first().click();
  etat.refus = true;
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(bulle.getByRole("alert")).toBeVisible();
  await expect(quantite).toHaveValue("1");
});

for (const [nom, options] of [["actif en Maintenance seulement", { modules: ["Maintenance"] }], ["droit absent", { droit: false }]] as const) {
  test(`${nom} : aucun bouton, aucun appel`, async ({ page }) => {
    const { etat, fenetre, quantite } = await ouvrir(page, options as { modules?: string[]; droit?: boolean });
    await expect(quantite).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(fenetre.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
    expect(etat.notes).toBe(0);
  });
}

test("bon de commande : le bouton n'y est pas proposé", async ({ page }) => {
  const { fenetre } = await ouvrir(page);
  await fenetre.getByRole("button", { name: "Annuler" }).click();
  await page.getByRole("button", { name: /Nouvelle commande|Nouveau bon/ }).first().click();
  await expect(page.locator('input[aria-label="Quantité ligne 1"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
});
