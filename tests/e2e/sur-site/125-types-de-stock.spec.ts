import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-LOT étape 3 (V346) sur site : un stock libre est bloqué (motif, numéro CS-), la sortie de ce stock bloqué est
 * refusée, puis le stock bloqué est mis au rebut ; l'onglet Types de stock montre les quantités par type.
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
  await d.getByLabel("Motif (obligatoire)").fill(`Types ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();
}

test("types de stock : blocage, sortie du libre seulement, mise au rebut", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const article = `Ciment ${RUN}`;

  obs.etape("article stocké avec 5 unités libres");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const a = page.getByRole("dialog");
  await a.getByLabel("Libellé").fill(article);
  const unite = a.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await expect(a.getByLabel("Réception en contrôle qualité")).toBeVisible();
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toBeHidden();
  await ajuster(page, article, "5");

  obs.etape("blocage de 3 unités");
  await page.goto("/inventory/transactions?tab=stock-types");
  const ligne = page.getByTestId("stock-type-row").filter({ hasText: article });
  await expect(ligne).toHaveCount(1);
  await ligne.getByRole("button", { name: "Changer le type" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Vers").selectOption({ label: "Bloqué" });
  await d.getByLabel("Quantité").fill("3");
  await d.getByLabel("Motif").fill(`Sacs humides ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligne.locator("td").nth(2)).toHaveText(/^\D*2$/);
  await expect(ligne.locator("td").nth(4)).toHaveText(/^\D*3$/);
  await expect(page.getByTestId("stock-type-posting").filter({ hasText: `Sacs humides ${RUN}` })).toContainText(/CS-\d{4}-\d{5}/);

  obs.etape("sortie de 4 unités refusée : 2 seulement sont libres");
  obs.refusAttendu(/seul le stock libre/);
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  d = page.getByRole("dialog");
  const choix = d.getByLabel("Article");
  await choix.selectOption({ label: await choix.locator("option", { hasText: article }).first().innerText() });
  await d.getByLabel("Dépôt").selectOption({ index: 1 });
  await d.getByLabel("Quantité (±)").fill("-4");
  await d.getByLabel("Motif (obligatoire)").fill(`Types ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "seul le stock libre" })).toBeVisible();
  await page.keyboard.press("Escape");

  obs.etape("mise au rebut du stock bloqué");
  await page.goto("/inventory/transactions?tab=stock-types");
  await ligne.getByRole("button", { name: "Changer le type" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Depuis").selectOption({ label: "Bloqué" });
  await d.getByLabel("Vers").selectOption({ label: "Mis au rebut" });
  await d.getByLabel("Quantité").fill("3");
  await d.getByLabel("Motif").fill(`Rebut ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligne.locator("td").nth(2)).toHaveText(/^\D*2$/);
  await expect(ligne.locator("td").nth(4)).toHaveText(/^\D*0$/);

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
