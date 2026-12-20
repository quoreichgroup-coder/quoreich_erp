import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-LOT étape 2 (V344) sur site : un article suivi par numéro de série reçoit deux unités sans numéro, la base crée
 * deux numéros SN- ; une sortie prend le plus ancien ; l'onglet Numéros de série montre « En stock » / « Sorti ».
 */
async function ajuster(page: Page, article: string, quantite: string) {
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const d = page.getByRole("dialog");
  const choix = d.getByLabel("Article");
  await choix.selectOption({ label: await choix.locator("option", { hasText: article }).first().innerText() });
  const depot = d.getByLabel("Dépôt");
  await expect(depot.locator("option")).not.toHaveCount(1);
  await depot.selectOption({ index: 1 });
  await d.getByLabel("Quantité (±)").fill(quantite);
  if (!quantite.startsWith("-")) await d.getByLabel("Coût unitaire (excédent)").fill("500");
  await d.getByLabel("Motif (obligatoire)").fill(`Séries ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();
}

test("numéros de série : créés à l'entrée, le plus ancien sort en premier", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const article = `Téléphone ${RUN}`;

  obs.etape("article suivi par numéro de série");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const a = page.getByRole("dialog");
  await a.getByLabel("Libellé").fill(article);
  const unite = a.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await a.getByLabel("Suivi").selectOption({ label: "Par numéro de série" });
  await expect(a.getByLabel("Équipement à la réception")).toBeVisible();
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toBeHidden();

  obs.etape("entrée de deux unités : deux numéros SN- créés");
  await ajuster(page, article, "2");
  const ouvrir = async () => {
    await page.goto("/inventory/master-data?tab=serials");
    const filtre = page.getByLabel("Article", { exact: true }).first();
    await filtre.selectOption({ label: await filtre.locator("option", { hasText: article }).first().innerText() });
  };
  await ouvrir();
  const lignes = page.getByTestId("serial-row");
  await expect(lignes).toHaveCount(2);
  await expect(lignes.filter({ hasText: /SN-\d{4}-\d{5}/ }).filter({ hasText: "En stock" })).toHaveCount(2);

  obs.etape("sortie d'une unité : un numéro sorti");
  await ajuster(page, article, "-1");
  await ouvrir();
  await expect(lignes.filter({ hasText: "Sorti" })).toHaveCount(1);
  await expect(lignes.filter({ hasText: "En stock" })).toHaveCount(1);

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
