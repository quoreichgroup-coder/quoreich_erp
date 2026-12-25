import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// En-têtes des listes principales : tri, filtre et déplacement des colonnes, ordre gardé dans le navigateur.
const ORDRES = "/maintenance/transactions?tab=orders";
const tete = (page: Page, liste: string, colonne: string) => page.getByTestId(`grid-head-${liste}-${colonne}`);
const menu = (page: Page, liste: string, colonne: string) => page.getByTestId(`grid-menu-${liste}-${colonne}`);
const entetes = (page: Page) => page.locator("main thead th").evaluateAll((ths) => ths.map((th) => (th.textContent ?? "").trim()));
const position = async (page: Page, libelle: string) => (await entetes(page)).findIndex((t) => t.startsWith(libelle));
const cellule = (page: Page, ligne: number, colonne: number) => page.locator("main tbody tr").nth(ligne).locator("td").nth(colonne);
const sansDebordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("ordres à 1440px : tri, déplacement, alignement et mémoire après rechargement", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "number")).toBeVisible({ timeout: 30_000 });
  await expect(cellule(page, 0, 1)).toContainText("OT-2026-0001");

  await tete(page, "orders", "number").click();
  await menu(page, "orders", "number").getByRole("button", { name: "Décroissant" }).click();
  await page.keyboard.press("Escape");
  await expect(cellule(page, 0, 1)).toContainText("OT-2026-0048");
  await expect(page.locator("main thead th[aria-sort=descending]")).toHaveCount(1);

  // Par défaut : Équipement avant Statut. Le menu fait passer Statut devant.
  const avant = { equipement: await position(page, "Équipement"), statut: await position(page, "Statut") };
  expect(avant.statut).toBe(avant.equipement + 1);
  await tete(page, "orders", "status").click();
  await menu(page, "orders", "status").getByRole("button", { name: "À gauche" }).click();
  await page.keyboard.press("Escape");
  expect(await position(page, "Statut")).toBe(avant.equipement);
  // La valeur suit son en-tête : le code de l'équipement est sous « Équipement », plus sous l'ancienne position.
  await expect(cellule(page, 0, await position(page, "Équipement"))).toContainText("EQ-");
  await expect(cellule(page, 0, await position(page, "Statut"))).not.toContainText("EQ-");

  await page.reload();
  await expect(tete(page, "orders", "number")).toBeVisible({ timeout: 30_000 });
  expect(await position(page, "Statut")).toBe(avant.equipement);
  await expect(cellule(page, 0, 1)).toContainText("OT-2026-0048");

  await page.getByTestId("grid-status-orders").getByRole("button", { name: "Colonnes par défaut" }).click();
  expect(await position(page, "Statut")).toBe(avant.statut);
});

test("ordres : filtre de colonne, filtre de statut porté par la base, sélection vidée", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "equipment")).toBeVisible({ timeout: 30_000 });
  await page.locator("main tbody tr").first().getByRole("checkbox").check();
  await expect(page.getByTestId("eam-orders-bulk")).toBeVisible();

  await tete(page, "orders", "equipment").click();
  await menu(page, "orders", "equipment").getByLabel("Filtrer : contient").fill("EQ-0003");
  await page.keyboard.press("Escape");
  const lignes = page.locator("main tbody tr");
  await expect(lignes).toHaveCount(1);
  await expect(lignes.first()).toContainText("EQ-0003");
  // Une ligne cochée puis masquée ne reste pas dans l'action groupée.
  await expect(page.getByTestId("eam-orders-bulk")).toHaveCount(0);
  await page.getByTestId("grid-status-orders").getByRole("button", { name: /Effacer les filtres de colonne \(1\)/ }).click();
  await expect(lignes).toHaveCount(15);

  // Le statut reste filtré par la base : l'en-tête pilote la liste déroulante existante.
  await tete(page, "orders", "status").click();
  await menu(page, "orders", "status").getByLabel("Libéré", { exact: true }).check();
  await expect(page.locator("#eam-orders-status")).toHaveValue("released");
});

test("liste bornée : le tri de colonne annonce qu'il porte sur les lignes chargées", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action } = r.request().postDataJSON() as { _action: string };
    if (_action !== "read_orders") return r.fallback();
    const orders = [3, 1, 2].map((i) => ({ id: `b${i}`, number: `OT-2026-090${i}`, title: "Graissage", status: "released", priority: "medium",
      equipment_id: "e0", equipment_code: "EQ-0001", equipment_name: "Pompe", actual_hours: i, parts_value: 0, version: 1 }));
    return r.fulfill({ json: { orders, total: 900, limit: 3 } });
  });
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "number")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("grid-status-orders")).toHaveCount(0);
  await tete(page, "orders", "hours").click();
  await menu(page, "orders", "hours").getByRole("button", { name: "Croissant", exact: true }).click();
  await expect(page.getByTestId("grid-status-orders")).toContainText("3 lignes chargées, sur 900");
  await page.keyboard.press("Escape");
  await expect(cellule(page, 0, 1)).toContainText("OT-2026-0901");
});

test("postes de travail : glisser un en-tête déplace la colonne", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/master-data?tab=work-centers");
  await expect(tete(page, "work-centers", "state")).toBeVisible({ timeout: 30_000 });
  const cible = await position(page, "Nom");
  await tete(page, "work-centers", "state").dragTo(tete(page, "work-centers", "name"));
  await expect.poll(() => position(page, "État")).toBe(cible);
  await expect(cellule(page, 0, cible)).toHaveText(/Actif|Inactif/);
});

test("téléphone à 390px : en-têtes utilisables, fiche réordonnée, pas de débordement", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "status")).toBeVisible({ timeout: 30_000 });
  expect(await sansDebordement(page)).toBe(0);
  const libelles = () => page.locator("main tbody tr").first().locator("td > span.text-muted-foreground").allTextContents();
  const avant = await libelles();
  expect(avant.indexOf("Statut")).toBeGreaterThan(avant.indexOf("Équipement"));
  await tete(page, "orders", "status").click();
  await menu(page, "orders", "status").getByRole("button", { name: "Monter" }).click();
  await page.keyboard.press("Escape");
  const apres = await libelles();
  expect(apres.indexOf("Statut")).toBeLessThan(apres.indexOf("Équipement"));
  expect(await sansDebordement(page)).toBe(0);
});

// Les quatre autres listes : chaque colonne triable est triée, un filtre de texte et un filtre par valeurs sont posés,
// puis la page est rechargée avec un tri gardé. Aucune erreur de page, la liste ne se vide pas à tort.
const AUTRES = [
  { liste: "equipment", chemin: "/maintenance/master-data?tab=equipment", tris: ["code", "name", "location", "criticality", "status"], texte: "code", valeurs: "status" },
  { liste: "work-centers", chemin: "/maintenance/master-data?tab=work-centers", tris: ["code", "name", "hours", "headcount", "rate", "calendar", "state"], texte: "code", valeurs: "state" },
  { liste: "notifications", chemin: "/maintenance/transactions?tab=notifications", tris: ["number", "equipment", "title", "priority", "status", "reported"], texte: "number", valeurs: "priority" },
  { liste: "plans", chemin: "/maintenance/transactions?tab=preventive", tris: ["code", "name", "equipment", "cycle", "status"], texte: "code", valeurs: "status" },
] as const;
for (const { liste, chemin, tris, texte, valeurs } of AUTRES) test(`${liste} : tri de chaque colonne, filtres, tri gardé au rechargement`, async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const erreurs: string[] = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  await page.goto(chemin);
  await expect(tete(page, liste, tris[0])).toBeVisible({ timeout: 30_000 });
  const table = page.locator("main table").filter({ has: tete(page, liste, tris[0]) });
  const lignes = table.locator("tbody tr");
  const depart = await lignes.count();
  expect(depart).toBeGreaterThan(0);
  for (const colonne of tris) {
    await tete(page, liste, colonne).click();
    await menu(page, liste, colonne).getByRole("button", { name: "Décroissant" }).click();
    await page.keyboard.press("Escape");
    await expect(table.locator("thead th[aria-sort=descending]")).toHaveCount(1);
    await expect(lignes).toHaveCount(depart);
  }
  // Filtre par valeurs : la première valeur proposée garde au moins une ligne, et pas plus qu'au départ.
  await tete(page, liste, valeurs).click();
  const cases = menu(page, liste, valeurs).getByRole("checkbox");
  expect(await cases.count()).toBeGreaterThan(1);
  await cases.nth(1).check();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(`grid-status-${liste}`)).toContainText("(1)");
  const filtrees = await lignes.count();
  expect(filtrees).toBeGreaterThan(0);
  expect(filtrees).toBeLessThanOrEqual(depart);
  // Filtre de texte sans résultat : le message dédié, puis retour à la liste entière.
  await tete(page, liste, texte).click();
  await menu(page, liste, texte).getByLabel("Filtrer : contient").fill("zzz-introuvable");
  await page.keyboard.press("Escape");
  await expect(table).toContainText("Aucune ligne ne correspond aux filtres des colonnes.");
  await page.getByTestId(`grid-status-${liste}`).getByRole("button", { name: /Effacer les filtres de colonne \(2\)/ }).click();
  await expect(lignes).toHaveCount(depart);

  await page.reload();
  await expect(tete(page, liste, tris[0])).toBeVisible({ timeout: 30_000 });
  await expect(table.locator("thead th[aria-sort=descending]")).toHaveCount(1);
  await expect(lignes).toHaveCount(depart);
  expect(erreurs).toEqual([]);
});

test("ordres : conditions d'un filtre, tri sur deux colonnes avec rang, tout réinitialiser", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "equipment")).toBeVisible({ timeout: 30_000 });
  const lignes = page.locator("main tbody tr");

  // « Est égal à » ne retient que la valeur exacte ; la seconde condition, liée par « Ou », en ajoute une.
  await tete(page, "orders", "number").click();
  const numero = menu(page, "orders", "number");
  await numero.getByLabel("Condition", { exact: true }).selectOption("equals");
  await numero.getByLabel("Filtrer : est égal à").fill("OT-2026-0001");
  await expect(lignes).toHaveCount(1);
  await numero.getByLabel("Ou", { exact: true }).check();
  await numero.getByLabel("Seconde condition", { exact: true }).selectOption("equals");
  await numero.getByLabel("Valeur de la seconde condition").fill("OT-2026-0002");
  await expect(lignes).toHaveCount(2);
  await page.keyboard.press("Escape");

  // Second niveau de tri : le rang s'affiche sur les deux en-têtes.
  await tete(page, "orders", "status").click();
  await menu(page, "orders", "status").getByRole("button", { name: "Croissant", exact: true }).click();
  await page.keyboard.press("Escape");
  await tete(page, "orders", "number").click();
  await numero.getByRole("button", { name: "Puis du plus grand" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("grid-rank-orders-status")).toContainText("1");
  await expect(page.getByTestId("grid-rank-orders-number")).toContainText("2");
  await expect(page.getByTestId("grid-sorts-orders")).toContainText(/Tri : Statut, /);

  await page.getByTestId("grid-status-orders").getByRole("button", { name: "Tout réinitialiser" }).click();
  await expect(page.getByTestId("grid-status-orders")).toHaveCount(0);
  await expect(lignes).toHaveCount(15);
  await expect(page.locator("main thead th[aria-sort]")).toHaveCount(0);
});

test("ordres : un échec de lecture garde les lignes et propose de réessayer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  let echec = false;
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action } = r.request().postDataJSON() as { _action: string };
    if (_action !== "read_orders" || !echec) return r.fallback();
    return r.fulfill({ status: 500, json: { code: "XX000", message: "panne simulée" } });
  });
  await page.goto(ORDRES);
  await expect(cellule(page, 0, 1)).toContainText("OT-2026-0001");
  echec = true;
  await page.locator("#eam-orders-search").fill("OT");
  const alerte = page.getByRole("alert").filter({ hasText: "Échec du chargement." });
  await expect(alerte).toBeVisible({ timeout: 15_000 });
  echec = false;
  await alerte.getByRole("button", { name: "Réessayer" }).click();
  await expect(alerte).toHaveCount(0);
  await expect(cellule(page, 0, 1)).toContainText("OT-");
});

test("téléphone à 390px : le menu à deux conditions tient dans l'écran", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  await expect(tete(page, "orders", "number")).toBeVisible({ timeout: 30_000 });
  await tete(page, "orders", "number").click();
  const numero = menu(page, "orders", "number");
  await numero.getByLabel("Filtrer : contient").fill("OT");
  await numero.getByLabel("Valeur de la seconde condition").fill("2026");
  const cadre = await numero.boundingBox();
  expect(cadre!.x).toBeGreaterThanOrEqual(0);
  expect(cadre!.x + cadre!.width).toBeLessThanOrEqual(390);
  expect(await sansDebordement(page)).toBe(0);
  await page.screenshot({ path: "test-results/socle-390.png" });
});
