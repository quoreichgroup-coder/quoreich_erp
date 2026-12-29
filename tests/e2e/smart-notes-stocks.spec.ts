import { ALL_PERMISSIONS, expect, test, type Page } from "./fixtures/test";

/* Smart Notes, F08 : un résultat va dans la quantité d'un ajustement de stock, sans créer aucun mouvement. */
const article = { id: "it1", tenant_id: "t-1", code: "HUILE", name: "Huile", unit: "PCE", unit_id: "u-pce", item_type: "stock", status: "active",
  tracking_mode: "none", quantity_on_hand: 50, average_cost: 1000 };
const LIBELLE = "Calculer pour le champ « Quantité (±) »";

async function ouvrir(page: Page, { modules = ["Inventory"], droit = true, suivi = "none" } = {}) {
  await page.route(/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "inventory.adjust", ...(droit ? ["notes.use"] : [])] } }));
  await page.route(/rpc\/my_capabilities/, (r) => r.fulfill({ json: modules.map((module) => ({ capability: "smart_notes", module })) }));
  await page.route(/rest\/v1\/items\?/, (r) => r.fulfill({ json: /id=gt\./.test(decodeURIComponent(r.request().url())) ? [] : [{ ...article, tracking_mode: suivi }], headers: { "content-range": "0-0/1", "access-control-expose-headers": "content-range" } }));
  await page.route(/rest\/v1\/item_units/, (r) => r.fulfill({ json: [{ item_id: "it1", unit_id: "u-l", numerator: 2, denominator: 1, active: true,
    purchase_default: false, sales_default: false, unit: { code: "BID", name: "Bidon", precision: 1 } }] }));
  await page.route(/rpc\/inventory_catalog/, (r) => r.fulfill({ json: { units: [{ id: "u-pce", code: "PCE", name: "Pièce", active: true, precision: 0 }], categories: [], series: [], permissions: {} } }));
  const etat = { notes: 0, ecritures: 0, refus: false };
  await page.route(/rpc\/smart_calculation/, (r) => {
    etat.notes += 1;
    if (etat.refus) return r.fulfill({ status: 403, json: { code: "42501", message: "Smart Notes n'est pas disponible dans ce module" } });
    return r.fulfill({ json: /_add/.test(r.request().url()) ? "c" : [{ id: "c1", mode: "standard", expression: "48-50", result: "-2", rounded: false, unit: null, created_at: "2026-12-28T08:00:00Z" }] });
  });
  page.on("request", (r) => { if (r.method() !== "GET" && /rest\/v1\/(stock_movements|item_locations|rpc\/(create_stock|transfer|stock_))/.test(r.url())) etat.ecritures += 1; });
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).first().click({ timeout: 30_000 });
  const fenetre = page.getByRole("dialog", { name: "Ajustement de stock" });
  await expect(fenetre).toBeVisible();
  return { etat, fenetre, bulle: page.getByTestId("insert-result"), quantite: page.locator("#adj-qty") };
}

for (const [width, height] of [[320, 640], [390, 844], [1440, 900]] as const) {
  test(`ajustement : manquant calculé, puis précision de l'unité choisie, à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    const { etat, fenetre, bulle, quantite } = await ouvrir(page);
    await expect(fenetre.getByRole("button", { name: LIBELLE })).toHaveCount(0); // sans article, l'unité est inconnue
    await fenetre.getByLabel("Article").selectOption("it1");
    await fenetre.getByRole("button", { name: LIBELLE }).click();
    await bulle.getByRole("list").getByRole("button").first().click();
    await expect(bulle).toContainText("-2 PCE");
    await page.screenshot({ path: info.outputPath("apercu.png") });
    await expect(quantite).toHaveValue(""); // rien avant la confirmation
    await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
    await expect(quantite).toHaveValue("-2");
    await page.screenshot({ path: info.outputPath("champ.png") });
    expect((await quantite.boundingBox())!.width).toBeGreaterThanOrEqual(72);

    const calculer = async (texte: string) => {
      await fenetre.getByRole("button", { name: LIBELLE }).click();
      await bulle.getByLabel("Calcul", { exact: true }).fill(texte);
      await bulle.getByRole("button", { name: "Calculer", exact: true }).click();
    };
    await calculer("10/3");
    await expect(bulle).toContainText("3 PCE");
    await expect(bulle).toContainText("arrondi à l'unité");
    await page.keyboard.press("Escape");
    await expect(quantite).toHaveValue("-2");
    await fenetre.getByLabel("Unité de saisie").selectOption("u-l");
    await calculer("10/4");
    await expect(bulle).toContainText("2,5 BID");
    await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
    await expect(quantite).toHaveValue("2,5");
    await expect(page.getByTestId("entry-unit-base")).toContainText("5"); // 1 BID = 2 PCE : conversion faite par QERP
    expect(etat.ecritures).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("article suivi par numéro de série : quantité entière, zéro refusé", async ({ page }) => {
  const { fenetre, bulle } = await ouvrir(page, { suivi: "serial" });
  await fenetre.getByLabel("Article").selectOption("it1");
  await fenetre.getByLabel("Unité de saisie").selectOption("u-l");
  await fenetre.getByRole("button", { name: LIBELLE }).click();
  await bulle.getByLabel("Calcul", { exact: true }).fill("0,4");
  await bulle.getByRole("button", { name: "Calculer", exact: true }).click();
  await expect(bulle).toContainText("nul ou trop petit");
  await expect(bulle.getByRole("button", { name: "Insérer dans le champ" })).toHaveCount(0);
});

test("fonction éteinte pendant l'usage : le serveur refuse et la quantité ne change pas", async ({ page }) => {
  const { etat, fenetre, bulle, quantite } = await ouvrir(page);
  await fenetre.getByLabel("Article").selectOption("it1");
  await fenetre.getByRole("button", { name: LIBELLE }).click();
  await bulle.getByRole("list").getByRole("button").first().click();
  etat.refus = true;
  await bulle.getByRole("button", { name: "Insérer dans le champ" }).click();
  await expect(bulle.getByRole("alert")).toBeVisible();
  await expect(quantite).toHaveValue("");
});

for (const [nom, options] of [["actif aux Achats seulement", { modules: ["Procurement"] }], ["droit absent", { droit: false }]] as const) {
  test(`${nom} : aucun bouton, aucun appel`, async ({ page }) => {
    const { etat, fenetre } = await ouvrir(page, options as { modules?: string[]; droit?: boolean });
    await fenetre.getByLabel("Article").selectOption("it1");
    await page.waitForLoadState("networkidle");
    await expect(fenetre.getByRole("button", { name: /^Calculer pour le champ/ })).toHaveCount(0);
    expect(etat.notes).toBe(0);
  });
}
