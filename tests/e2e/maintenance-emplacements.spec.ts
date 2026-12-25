import { test, expect, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

/* V484 et V485 : codes attribués à l'enregistrement, fiche d'emplacement et arborescence dépliée jusqu'aux composants. */
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /rpc\/maintenance/.test(r.url()) && r.postDataJSON()._action === action)
  .then((r) => r.postDataJSON()._data as Record<string, unknown>);
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const largeur of [1440, 390]) test(`fiche d'emplacement et nomenclature éclatée à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/master-data?tab=locations");
  await page.getByRole("link", { name: "SITE-BRO-L1", exact: true }).click({ timeout: 30_000 });
  const fiche = page.getByTestId("eam-location-sheet"), arbre = fiche.getByTestId("eam-structure");
  await expect(fiche.getByRole("navigation", { name: "Chemin de l’emplacement" })).toContainText("SITE");
  await expect(fiche.getByTestId("eam-location-counts")).toContainText("Équipements");
  const lignes = arbre.locator("tr[data-kind]");
  await expect(lignes).toHaveCount(6);
  await expect(lignes.nth(5)).toContainText("BILLE-08");
  await expect(lignes.nth(5)).toContainText("16");
  await page.screenshot({ path: `test-results/fiche-emplacement-${largeur}.png`, fullPage: true });
  await expect(fiche.getByText(/^[a-z_]+\.[a-z_]+$/), "libellé sans traduction").toHaveCount(0);
  expect(await debordement(page)).toBeLessThanOrEqual(0);

  await arbre.getByRole("button", { name: "Replier EQ-0001" }).click();
  await expect(lignes).toHaveCount(3);
  await arbre.getByRole("button", { name: "Tout déplier" }).click();
  await arbre.getByLabel("Afficher les pièces").click();
  await expect(lignes).toHaveCount(3);
  await arbre.getByLabel("Afficher les pièces").click();

  // Composants d'un ensemble : la version lue part avec l'enregistrement.
  await arbre.getByRole("button", { name: "Modifier les composants ROUL-6310" }).click();
  const composants = page.getByRole("dialog", { name: /Composants de ROUL-6310/ });
  await composants.getByRole("button", { name: "Retirer" }).click();
  const nomenclature = envoi(page, "save_object_bom");
  await composants.getByRole("button", { name: "Enregistrer" }).click();
  expect(await nomenclature).toMatchObject({ assembly_item_id: "i1", expected_version: 1, lines: [] });

  // Emplacement dessous : le parent est repris et le code proposé reste modifiable.
  await fiche.getByRole("button", { name: "Ajouter un emplacement dessous" }).click();
  const nouveau = page.getByRole("dialog");
  await expect(nouveau.getByLabel("Code *")).toHaveValue("SITE-BRO-L1-01");
  await nouveau.getByLabel("Nom *").fill("Poste 2");
  const emplacement = envoi(page, "save_location");
  await nouveau.getByRole("button", { name: "Enregistrer" }).click();
  expect(await emplacement).toMatchObject({ code: "SITE-BRO-L1-01", parent_id: "l2" });
  expect(inconnues).toEqual([]);
});

test("les codes ne se saisissent plus : ils sont attribués à l'enregistrement", async ({ page }) => {
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=preventive&section=points");
  await page.getByRole("button", { name: "Nouveau point" }).click({ timeout: 30_000 });
  let d = page.getByRole("dialog");
  await expect(d.getByText("Le code est attribué à l’enregistrement")).toBeVisible();
  await expect(d.getByLabel(/^Code/)).toHaveCount(0);
  await d.getByLabel("Libellé *").fill("Vibrations");
  await d.getByLabel("Unité *").fill("mm/s");
  await d.getByLabel("Équipement").selectOption({ index: 1 });
  const point = envoi(page, "save_measuring_point");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  expect(await point).not.toHaveProperty("code");

  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill("Électricité");
  await expect(d.getByLabel("Code (automatique si vide)")).toBeVisible();
  const poste = envoi(page, "save_work_center");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  expect(await poste).not.toHaveProperty("code");
});
