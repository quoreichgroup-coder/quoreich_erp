import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-LOT étape 1 (V343) sur site : un article suivi par lot (durée de vie 30 jours) reçoit une entrée sans lot,
 * la base crée le lot LOT- avec sa péremption ; une sortie le consomme ; l'onglet Lots montre le stock du lot.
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
  await d.getByLabel("Motif (obligatoire)").fill(`Lots ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();
}

test("lots : article suivi par lot, lot créé à l'entrée avec sa péremption, consommé à la sortie", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const article = `Yaourt ${RUN}`;

  obs.etape("article suivi par lot, durée de vie 30 jours");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const a = page.getByRole("dialog");
  await a.getByLabel("Libellé").fill(article);
  const unite = a.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await a.getByLabel("Suivi").selectOption({ label: "Par lot" });
  await a.getByLabel("Durée de vie (jours)").fill("30");
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toBeHidden();

  obs.etape("entrée sans lot : la base crée le lot LOT- avec la péremption");
  await ajuster(page, article, "5");
  await page.goto("/inventory/master-data?tab=batches");
  await page.getByLabel("Article", { exact: true }).first().selectOption({ label: await page.getByLabel("Article", { exact: true }).first()
    .locator("option", { hasText: article }).first().innerText() });
  const lot = page.getByTestId("batch-row").first();
  await expect(lot).toContainText(/LOT-\d{4}-\d{5}/);
  const attendue = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10).split("-").reverse().join("/");
  await expect(lot).toContainText(attendue);
  await expect(lot).toContainText("5");

  obs.etape("sortie : le lot est consommé");
  await ajuster(page, article, "-2");
  await page.goto("/inventory/master-data?tab=batches");
  await page.getByLabel("Article", { exact: true }).first().selectOption({ label: await page.getByLabel("Article", { exact: true }).first()
    .locator("option", { hasText: article }).first().innerText() });
  await expect(page.getByTestId("batch-row").first()).toContainText("3");

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
