import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-UOM (V348) sur site : un article reçoit une unité alternative (1 unité alternative = 12 unités de base) ;
 * un ajustement saisi en 2 unités alternatives entre 24 unités de base au stock, au coût ramené à l'unité de base.
 */
test("unités alternatives : facteur sur la fiche, ajustement saisi dans l'unité alternative", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const article = `Eau ${RUN}`;

  // Une base neuve n'a qu'une unité : le parcours crée l'unité alternative qu'il emploie.
  obs.etape("unité alternative au catalogue");
  const carton = `CT${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
  await page.goto("/inventory/settings?tab=catalogue");
  await page.getByRole("button", { name: /^Ajouter.*Unité/ }).click();
  const u = page.getByRole("dialog");
  await u.locator("#catalogue-ref-code").fill(carton);
  await u.locator("#catalogue-ref-name").fill(`Carton ${RUN}`);
  await u.getByRole("button", { name: "Enregistrer" }).click();
  await expect(u).toBeHidden();

  obs.etape("article en unité de base");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const a = page.getByRole("dialog");
  await a.getByLabel("Libellé").fill(article);
  const unite = a.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toBeHidden();

  obs.etape("unité alternative : 1 = 12 unités de base, unité d'achat");
  await page.getByRole("textbox", { name: /Code, libellé, catégorie/ }).fill(article);
  await page.getByTestId("item-row").filter({ hasText: article }).first().click();
  const fiche = page.getByRole("dialog");
  await fiche.getByRole("button", { name: "Modifier les unités" }).click();
  await fiche.getByRole("button", { name: "Ajouter une unité" }).click();
  await fiche.locator("#iu-unit-0").selectOption({ index: 1 });
  await fiche.locator("#iu-num-0").fill("12");
  await fiche.getByLabel("Unité d'achat").check();
  await fiche.getByRole("button", { name: "Enregistrer les unités" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Unités alternatives enregistrées" })).toBeVisible();
  await expect(fiche.getByTestId("item-unit-row").first()).toContainText("= 12");

  obs.etape("ajustement de 2 unités alternatives : 24 unités de base");
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const d = page.getByRole("dialog");
  const choix = d.getByLabel("Article");
  await choix.selectOption({ label: await choix.locator("option", { hasText: article }).first().innerText() });
  const depot = d.getByLabel("Dépôt");
  await expect(depot.locator("option")).not.toHaveCount(1);
  await depot.selectOption({ index: 1 });
  const saisie = d.getByLabel("Unité de saisie");
  await expect(saisie.locator("option")).toHaveCount(2);
  await saisie.selectOption({ index: 1 });
  await d.getByLabel("Quantité (±)").fill("2");
  await d.getByLabel("Coût unitaire (excédent)").fill("1200");
  await d.getByLabel("Motif (obligatoire)").fill(`Unités ${RUN}`);
  await expect(d.getByTestId("entry-unit-base")).toContainText("Soit 24");
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  await page.goto("/inventory/master-data");
  // La liste est paginée : on cherche l'article plutôt que de supposer qu'il est en première page.
  await page.getByRole("textbox", { name: /Code, libellé, catégorie/ }).fill(article);
  await expect(page.getByTestId("item-row").filter({ hasText: article }).first()).toContainText("24");

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
