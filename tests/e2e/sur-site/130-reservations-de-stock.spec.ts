import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * ST-30 (V349) sur site : réservation manuelle de 4 unités d'un article en stock (10), sortie de 3 sur la
 * réservation, puis annulation motivée du reste. Le contrôle de disponibilité reste au réglage de la société.
 */
test("réservations : réserver, sortir sur réservation, annuler le reste", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const article = `Vis ${RUN}`;

  obs.etape("article et entrée de 10 unités");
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
  const depot = d.getByLabel("Dépôt");
  await expect(depot.locator("option")).not.toHaveCount(1);
  await depot.selectOption({ index: 1 });
  const depotLabel = (await depot.locator("option:checked").innerText()).trim();
  await d.getByLabel("Quantité (±)").fill("10");
  await d.getByLabel("Coût unitaire (excédent)").fill("50");
  await d.getByLabel("Motif (obligatoire)").fill(`Réservations ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  obs.etape("réservation de 4 unités");
  await page.goto("/inventory/transactions?tab=reservations");
  await page.getByRole("button", { name: "Nouvelle réservation" }).click();
  const r = page.getByRole("dialog");
  const item = r.getByLabel("Article");
  await item.selectOption({ label: await item.locator("option", { hasText: article }).first().innerText() });
  await r.getByLabel("Dépôt").selectOption({ label: depotLabel });
  await r.getByLabel("Quantité").fill("4");
  await r.getByLabel("Motif").fill(`Chantier ${RUN}`);
  await r.getByRole("button", { name: "Réserver" }).click();
  await expect(r).toBeHidden();
  const ligne = page.getByTestId("reservation-row").filter({ hasText: `Chantier ${RUN}` });
  await expect(ligne).toContainText(/RES-\d{4}-\d+/);
  await expect(ligne).toContainText("Ouverte");

  obs.etape("sortie de 3 sur la réservation");
  await ligne.getByRole("button", { name: "Sortir" }).click();
  const s = page.getByRole("dialog");
  await s.getByLabel(/Quantité à sortir/).fill("3");
  await s.getByRole("button", { name: "Enregistrer la sortie" }).click();
  await expect(s).toBeHidden();
  await expect(ligne.locator("td").nth(4)).toHaveText(/^\D*3$/);

  obs.etape("annulation motivée du reste");
  await ligne.getByRole("button", { name: "Annuler" }).click();
  const c = page.getByRole("dialog");
  await c.getByLabel("Motif d'annulation").fill("Besoin couvert");
  await c.getByRole("button", { name: "Annuler la réservation" }).click();
  await expect(c).toBeHidden();
  await expect(ligne).toContainText("Annulée");

  await page.goto("/inventory/master-data");
  // La liste est paginée : on cherche l'article plutôt que de supposer qu'il est en première page.
  await page.getByRole("textbox", { name: /Code, libellé, catégorie/ }).fill(article);
  await expect(page.getByTestId("item-row").filter({ hasText: article }).first()).toContainText("7");

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
