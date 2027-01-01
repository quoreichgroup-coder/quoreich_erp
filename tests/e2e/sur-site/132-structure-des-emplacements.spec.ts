import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * ST-26 (V341, V342, V373) sur site : une structure de codification d'emplacements (masque ANN-N, niveaux Allée et
 * Niveau) est créée dans Paramètres ; la génération des emplacements d'un dépôt la suit : un préfixe hors masque est
 * refusé à l'écran, les codes conformes sont créés et la structure devient « Utilisée » (masque figé).
 */
test("structure des emplacements : génération guidée et structure figée", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5);
  const structure = `B${suffixe}`;
  const depot = `G${suffixe}`;

  obs.etape("structure d'emplacements");
  await page.goto("/settings?tab=numbering");
  await page.getByRole("button", { name: "Nouvelle structure" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Objet codifié").selectOption("warehouse_bin");
  await d.getByLabel("Code", { exact: true }).fill(structure);
  await d.getByLabel("Libellé", { exact: true }).fill(`Allées ${RUN}`);
  await d.getByLabel("Masque").fill("ANN-N");
  await expect(d.getByTestId("structure-level")).toHaveCount(2);
  await d.getByRole("group", { name: "Niveau 1", exact: true }).getByLabel("Nom").fill("Allée");
  await d.getByRole("group", { name: "Niveau 2", exact: true }).getByLabel("Nom").fill("Niveau");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const ligne = page.getByTestId("code-structure-row").filter({ hasText: structure });
  await expect(ligne).toContainText("Emplacements de dépôt");

  obs.etape("dépôt");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  const w = page.getByRole("dialog");
  await w.getByLabel("Code").fill(depot);
  await w.getByLabel("Libellé").fill(`Dépôt ${depot}`);
  await w.getByRole("button", { name: "Enregistrer" }).click();
  await expect(w).toBeHidden();

  obs.etape("génération : hors masque refusée, puis conforme");
  await page.goto("/inventory/master-data?tab=bins");
  await page.getByLabel("Dépôt", { exact: true }).selectOption({ label: `${depot} — Dépôt ${depot}` });
  const choix = page.getByLabel("Structure de codification");
  await choix.selectOption({ label: await choix.locator("option", { hasText: structure }).innerText() });
  await page.getByLabel("Allée de").fill("1");
  await page.getByLabel("Allée à").fill("2");
  await page.getByLabel("Niveau de").fill("1");
  await page.getByLabel("Niveau à").fill("2");
  await page.getByLabel("Préfixe").fill("AB");
  await expect(page.getByRole("alert").filter({ hasText: "ne respecte pas la structure" })).toContainText("A00-0");
  await expect(page.getByRole("button", { name: /^Créer \d+ emplacements$/ })).toBeDisabled();
  await page.getByLabel("Préfixe").fill("A");
  await page.getByRole("button", { name: "Créer 4 emplacements" }).click();
  await expect(page.getByTestId("bin-chip")).toHaveCount(4);
  await expect(page.getByTestId("bin-chip").filter({ hasText: "A02-2" })).toBeVisible();

  obs.etape("structure utilisée : masque figé");
  await page.goto("/settings?tab=numbering");
  await expect(ligne).toContainText("Utilisée");
  await ligne.getByRole("button", { name: "Modifier" }).click();
  await expect(page.getByRole("dialog").getByLabel("Masque")).toBeDisabled();

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
