import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-LOT étape 4 (V347) sur site : dans un dépôt géré par emplacement, une campagne d'inventaire compte un article
 * emplacement par emplacement ; le total devient la quantité comptée de la ligne. La campagne est ensuite annulée
 * (le dépôt n'est plus gelé, le parcours se rejoue) ; la validation et l'alignement des emplacements sont prouvés
 * par InventaireParEmplacementIT.
 */
async function ajuster(page: Page, depotLabel: string, quantite: string) {
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const d = page.getByRole("dialog");
  const article = d.getByLabel("Article");
  await expect(article.locator("option")).not.toHaveCount(1);
  await article.selectOption({ index: 1 });
  await d.getByLabel("Dépôt").selectOption({ label: depotLabel });
  await d.getByLabel("Quantité (±)").fill(quantite);
  await d.getByLabel("Coût unitaire (excédent)").fill("1000");
  await d.getByLabel("Motif (obligatoire)").fill(`Inventaire ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();
  return (await article.locator("option").nth(1).innerText().catch(() => "")) || "";
}

test("inventaire par emplacement : détail compté, total sur la ligne", async ({ page }) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const code = `I${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
  const depotLabel = `${code} — Dépôt ${code}`;

  obs.etape("dépôt géré par emplacement avec du stock");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  const w = page.getByRole("dialog");
  await w.getByLabel("Code").fill(code);
  await w.getByLabel("Libellé").fill(`Dépôt ${code}`);
  await w.getByRole("button", { name: "Enregistrer" }).click();
  await expect(w).toBeHidden();
  await ajuster(page, depotLabel, "6");
  await page.goto("/inventory/master-data?tab=bins");
  await page.getByLabel("Dépôt", { exact: true }).selectOption({ label: depotLabel });
  const generer = async (prefixe: string, allees: [string, string], niveaux: [string, string], type: string) => {
    await page.getByLabel("Préfixe").fill(prefixe);
    await page.getByLabel("Allée de").fill(allees[0]);
    await page.getByLabel("Allée à").fill(allees[1]);
    await page.getByLabel("Niveau de").fill(niveaux[0]);
    await page.getByLabel("Niveau à").fill(niveaux[1]);
    await page.getByLabel("Type").selectOption({ label: type });
    await page.getByRole("button", { name: /^Créer \d+ emplacements$/ }).click();
  };
  await generer("R", ["1", "1"], ["0", "0"], "Réception");
  await expect(page.getByTestId("bin-chip").filter({ hasText: "R01" })).toBeVisible();
  await generer("A", ["1", "1"], ["1", "2"], "Stockage");
  await expect(page.getByTestId("bin-chip")).toHaveCount(3);
  await page.getByLabel("Zone de réception").selectOption({ label: "R01" });
  await page.getByLabel("Géré par emplacement").click();
  await expect(page.getByText("Ce dépôt est géré par emplacement.")).toBeVisible();

  obs.etape("campagne ouverte, article compté par emplacement : 4 en R01, 1 en A01-2");
  await page.goto("/inventory/transactions?tab=campaigns");
  await page.getByLabel("Dépôt à inventorier").selectOption({ label: depotLabel });
  await page.getByRole("button", { name: "Ouvrir et geler le dépôt" }).click();
  const parEmplacement = page.getByRole("button", { name: "Par emplacement" }).first();
  await expect(parEmplacement).toBeVisible();
  await parEmplacement.click();
  const d = page.getByRole("dialog");
  await d.getByLabel("R01", { exact: true }).fill("4");
  await d.getByLabel("A01-2", { exact: true }).fill("1");
  await expect(d.getByTestId("bin-count-total")).toContainText("5");
  await d.getByRole("button", { name: "Enregistrer le détail" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("input[id^='count-']").first()).toHaveValue("5");

  obs.etape("campagne annulée : le dépôt n'est plus gelé");
  await page.getByRole("button", { name: "Annuler la campagne" }).click();
  await page.getByLabel("Motif d’annulation").fill(`Parcours ${RUN}`);
  await page.getByRole("button", { name: "Confirmer l’annulation et lever le gel" }).click();
  await expect(page.getByRole("button", { name: "Ouvrir et geler le dépôt" })).toBeVisible();

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
