import { test, expect } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// Lot E4 (V462) : ordres multiniveaux. Liste (ordre supérieur, vue arborescente), fiche (sous-ordres, coût de l'intervention
// complète, création, rattachement, détachement), Gantt (sous-ordres sous leur ordre supérieur, bureau seulement), paramètre.
const debordement = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: import("@playwright/test").Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

for (const largeur of [390, 1440]) {
  test(`ordres multiniveaux à ${largeur}px : liste, fiche, sous-ordre, rattachement`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    const ecritures: { action: string; data: Record<string, unknown> }[] = [];
    page.on("request", (r) => {
      if (!/\/rpc\/maintenance(\?|$)/.test(r.url())) return;
      const body = r.postDataJSON() as { _action: string; _data: Record<string, unknown> };
      if (["create_sub_order", "set_order_parent"].includes(body._action)) ecritures.push({ action: body._action, data: body._data });
    });
    await page.goto("/maintenance/transactions?tab=orders");
    const tableau = page.getByRole("table", { name: "Ordres de travail" });
    await expect(tableau).toBeVisible({ timeout: 30_000 });

    // Liste : l'ordre supérieur annonce ses sous-ordres ; la vue arborescente range les sous-ordres sous lui.
    const ligne = (numero: string) => tableau.locator("tbody tr").filter({ hasText: numero });
    await expect(ligne("OT-2026-0005").getByTestId("eam-order-children-count")).toHaveText("2 sous-ordre(s)");
    const numeros = async () => (await tableau.locator("tbody tr a[id^='eam-order-link-']").allInnerTexts()).map((t) => t.split(/\s/)[0]);
    await page.getByLabel("Vue arborescente").click();
    await expect.poll(async () => (await numeros()).slice(3, 8)).toEqual(["OT-2026-0004", "OT-2026-0005", "OT-2026-0008", "OT-2026-0009", "OT-2026-0006"]);
    expect(await debordement(page), "liste arborescente sans débordement").toBeLessThanOrEqual(0);

    // Fiche de l'ordre supérieur : sous-ordres, coût de l'intervention complète, rappel avant la clôture.
    await page.locator("#eam-order-link-o4").click();
    await ongletOrdre(page, "Relations");
    const arbre = page.getByTestId("eam-order-tree");
    await expect(arbre.getByTestId("eam-order-parent")).toContainText("Aucun");
    const enfants = arbre.getByTestId("eam-order-children");
    await expect(enfants).toContainText("OT-2026-0008");
    await expect(enfants).toContainText("OT-2026-0009");
    await expect(arbre.getByTestId("eam-order-tree-cost")).toContainText(/130\s000/);
    await expect(arbre.getByTestId("eam-order-tree-cost")).toContainText("3 ordres, chacun compté une fois");
    await expect(arbre.getByTestId("eam-order-tree-open")).toContainText("2 sous-ordre(s) encore ouvert(s)");
    expect(await debordement(page), "fiche sans débordement").toBeLessThanOrEqual(0);

    // Création d'un sous-ordre : équipement et dates de l'ordre supérieur repris.
    await arbre.getByTestId("eam-sub-order-create").click();
    let d = page.getByRole("dialog");
    await expect(d.getByLabel("Équipement")).toHaveValue("e4");
    await d.getByLabel("Objet du sous-ordre *").fill("Dépose du moteur");
    expect(await debordement(page), "création sans débordement").toBeLessThanOrEqual(0);
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Sous-ordre créé")).toBeVisible();
    expect(ecritures.at(-1)).toMatchObject({ action: "create_sub_order", data: { parent_id: "o4", title: "Dépose du moteur", equipment_id: "e4" } });

    // Sous-ordre : lien vers l'ordre supérieur, détachement avec motif.
    await arbre.getByRole("link", { name: "Ouvrir le sous-ordre OT-2026-0008" }).click();
    await expect(page.getByRole("heading", { name: /OT-2026-0008/ })).toBeVisible();
    await ongletOrdre(page, "Relations");
    await expect(page.getByRole("link", { name: "Ouvrir l'ordre supérieur OT-2026-0005" })).toBeVisible();
    await expect(page.getByTestId("eam-order-attach")).toHaveCount(0);
    await page.getByTestId("eam-order-detach").click();
    d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    await d.getByLabel("Motif *").fill("Travail indépendant");
    await d.getByRole("button", { name: "Confirmer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Ordre détaché")).toBeVisible();
    expect(ecritures.at(-1)).toMatchObject({ action: "set_order_parent", data: { id: "o7", parent_id: null, reason: "Travail indépendant" } });

    // Ordre isolé : rattachement à un ordre ouvert, jamais à lui-même.
    // Un ordre préventif ne se rattache pas : l'écran le dit au lieu de proposer le bouton.
    await page.goto("/maintenance/transactions?tab=orders&order=o1");
    await ongletOrdre(page, "Relations");
    await expect(page.getByTestId("eam-order-tree")).toContainText("Un ordre préventif ne peut pas être un sous-ordre.");
    await expect(page.getByTestId("eam-order-attach")).toHaveCount(0);
    await page.goto("/maintenance/transactions?tab=orders&order=o0");
    await ongletOrdre(page, "Relations");
    await page.getByTestId("eam-order-attach").click();
    d = page.getByRole("dialog");
    const choix = d.getByLabel("Ordre supérieur");
    await expect(choix.locator("option", { hasText: "OT-2026-0005" })).toHaveCount(1);
    await expect(choix.locator("option", { hasText: "OT-2026-0001" })).toHaveCount(0);
    await choix.selectOption("o4");
    await d.getByLabel("Motif *").fill("Travaux de la même révision");
    await d.getByRole("button", { name: "Confirmer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Ordre rattaché")).toBeVisible();
    expect(ecritures.at(-1)).toMatchObject({ action: "set_order_parent", data: { id: "o0", parent_id: "o4" } });
    expect(inconnues, "actions inconnues du jeu simulé").toEqual([]);
  });
}

test("planification : les sous-ordres suivent leur ordre supérieur dans le Gantt (bureau)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=planning");
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  const lignes = gantt.getByTestId("eam-gantt-row");
  const textes = await lignes.evaluateAll((els) => els.map((e) => `${(e.textContent ?? "").slice(0, 12)}|${e.getAttribute("data-depth")}`));
  const parent = textes.indexOf("OT-2026-0005|0");
  expect(parent, "l'ordre supérieur est dans la fenêtre").toBeGreaterThanOrEqual(0);
  expect(textes.slice(parent + 1, parent + 3).sort()).toEqual(["OT-2026-0008|1", "OT-2026-0009|1"]);
});

test("planification au téléphone : pas de Gantt, le sous-ordre cite son ordre supérieur", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=planning");
  await expect(page.getByRole("button", { name: /OT-2026-0008 · Sous-ordre de OT-2026-0005/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("eam-gantt")).toBeHidden();
  expect(await debordement(page), "agenda sans débordement").toBeLessThanOrEqual(0);
});

test("paramètres : niveaux d'ordres admis", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/settings?tab=orders");
  const carte = page.getByTestId("eam-order-depth-settings");
  await expect(carte).toBeVisible({ timeout: 30_000 });
  const champ = carte.getByLabel("Niveaux d'ordres admis");
  await expect(champ).toHaveValue("3");
  await champ.fill("9");
  await expect(carte).toContainText("Un nombre entier de 1 à 5.");
  await expect(carte.getByRole("button", { name: "Enregistrer les niveaux" })).toBeDisabled();
  await champ.fill("2");
  await carte.getByRole("button", { name: "Enregistrer les niveaux" }).click();
  await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
  expect(await debordement(page), "paramètres sans débordement").toBeLessThanOrEqual(0);
});
