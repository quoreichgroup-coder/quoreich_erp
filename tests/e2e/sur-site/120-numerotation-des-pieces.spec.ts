import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * CODIF-1 (V340) sur site : l'écran « Numérotation des pièces » montre tous les types de pièces par module ; un format
 * sans année est refusé à l'écran ; la série des ajustements de stock est modifiée puis appliquée par la base au
 * prochain ajustement, affiché dans Stocks → Transactions. Les numéros déjà émis ne changent pas.
 */
test("numérotation des pièces : registre transverse et ajustement de stock numéroté", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const prefixe = `AJ${RUN.slice(-4).replace(/[^A-Z0-9]/gi, "X").toUpperCase()}-`;

  obs.etape("registre : un groupe par module, chaque type de pièce");
  await page.goto("/settings?tab=numbering");
  await expect(page.getByText("Bon de transfert de stock", { exact: true })).toBeVisible();
  await expect(page.getByText("Ordre de maintenance", { exact: true })).toBeVisible();
  await expect(page.getByText("Facture client", { exact: true })).toBeVisible();

  obs.etape("format sans année refusé à l'écran");
  const format = page.getByLabel("Format — Ajustement de stock");
  await format.fill("AJ-#####");
  await expect(page.getByRole("alert").filter({ hasText: "année" })).toBeVisible();
  const ligne = page.getByTestId("numbering-row").filter({ hasText: "Ajustement de stock" });
  await expect(ligne.getByRole("button", { name: "Enregistrer" })).toBeDisabled();

  obs.etape("nouvelle série pour les ajustements");
  await page.getByLabel("Préfixe — Ajustement de stock").fill(prefixe);
  await format.fill(`${prefixe}YYYY-#####`);
  await expect(ligne.getByTestId("numbering-preview")).toContainText(new RegExp(`^${prefixe}\\d{4}-\\d{5}$`));
  await ligne.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Numérotation enregistrée" })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Format — Ajustement de stock")).toHaveValue(`${prefixe}YYYY-#####`);

  obs.etape("ajustement de stock : numéroté par la base avec la nouvelle série");
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const adj = page.getByRole("dialog");
  const article = adj.getByLabel("Article");
  await expect(article.locator("option")).not.toHaveCount(1);
  await article.selectOption({ index: 1 });
  const depot = adj.getByLabel("Dépôt");
  await expect(depot.locator("option")).not.toHaveCount(1);
  await depot.selectOption({ index: 1 });
  await adj.getByLabel("Quantité (±)").fill("1");
  await adj.getByLabel("Coût unitaire (excédent)").fill("1000");
  await adj.getByLabel("Motif (obligatoire)").fill(`Contrôle numérotation ${RUN}`);
  await adj.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(adj).toBeHidden();
  await expect(page.getByTestId("stock-document-number").filter({ hasText: prefixe }).first())
    .toHaveText(new RegExp(`^${prefixe}\\d{4}-\\d{5}$`));

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
