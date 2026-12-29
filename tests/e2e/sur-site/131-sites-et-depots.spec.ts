import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * ST-31 (V372) sur site : un site est créé, un nouveau dépôt y est rattaché, 5 unités entrent dans ce dépôt ;
 * l'onglet Sites montre 1 dépôt, 1 article en stock et la valeur au coût moyen (5 × 200 = 1 000).
 */
test("sites : créer un site, y rattacher un dépôt, lire le stock par site", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5);
  const site = `S${suffixe}`;
  const depot = `D${suffixe}`;
  const article = `Boulon ${RUN}`;

  obs.etape("site créé");
  await page.goto("/inventory/master-data?tab=sites");
  await page.getByRole("button", { name: "Nouveau site" }).click();
  await page.getByLabel("Code *").fill(site);
  await page.getByLabel("Nom *").fill(`Usine ${site}`);
  await page.getByLabel("Pays (ISO)").fill("BF");
  await page.getByLabel("Ville").fill("Ouagadougou");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  const ligneSite = page.getByTestId("site-row").filter({ hasText: site });
  await expect(ligneSite).toContainText("Ouagadougou, BF");
  await expect(ligneSite).toContainText("Actif");

  obs.etape("dépôt rattaché au site");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  const w = page.getByRole("dialog");
  await w.getByLabel("Code").fill(depot);
  await w.getByLabel("Libellé").fill(`Dépôt ${depot}`);
  await w.getByLabel("Site").selectOption({ label: `${site} — Usine ${site}` });
  await w.getByRole("button", { name: "Enregistrer" }).click();
  await expect(w).toBeHidden();

  obs.etape("article et entrée de 5 unités à 200");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const a = page.getByRole("dialog");
  await a.getByLabel("Libellé").fill(article);
  const unite = a.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toBeHidden();
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const d = page.getByRole("dialog");
  const choix = d.getByLabel("Article");
  await choix.selectOption({ label: await choix.locator("option", { hasText: article }).first().innerText() });
  await d.getByLabel("Dépôt").selectOption({ label: await d.getByLabel("Dépôt").locator("option", { hasText: depot }).first().innerText() });
  await d.getByLabel("Quantité (±)").fill("5");
  await d.getByLabel("Coût unitaire (excédent)").fill("200");
  await d.getByLabel("Motif (obligatoire)").fill(`Sites ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  obs.etape("stock par site");
  await page.goto("/inventory/master-data?tab=sites");
  const cellules = page.getByTestId("site-row").filter({ hasText: site }).locator("td");
  await expect(cellules.nth(3)).toHaveText(/^\D*1$/);
  await expect(cellules.nth(4)).toHaveText(/^\D*1$/);
  await expect(cellules.nth(5)).toHaveText(/^\D*1\s?000$/);

  obs.etape("désactivation refusée tant que le dépôt est actif");
  await page.getByRole("button", { name: `Modifier le site ${site}` }).click();
  await page.getByLabel("Statut").selectOption("inactive");
  obs.refusAttendu(/dépôts actifs/);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "dépôts actifs" })).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(ligneSite).toContainText("Actif");

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
