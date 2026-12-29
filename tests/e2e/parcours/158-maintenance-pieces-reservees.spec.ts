import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, ongletOrdre } from "./maintenance-outils";

/*
 * V524 : une pièce réservée dans Stocks n'est plus annoncée « en stock » sur un ordre de travail. Elle redevient
 * disponible quand la réservation est annulée. Données conservées dans la société de test.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const choisir = async (page: Page, champ: string, texte: string) => {
  const liste = page.getByRole("dialog").getByLabel(champ, { exact: true });
  await liste.selectOption({ label: await liste.locator("option", { hasText: texte }).first().innerText() });
};

test("maintenance : une pièce réservée ailleurs manque sur l'ordre de travail", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const piece = `Joint à lèvre 6310 ${RUN}`, depot = `PR${RUN}`.slice(0, 20), equipement = `Broyeur à boulets ${RUN}`, objet = `Fuite au palier ${RUN}`;

  obs.etape("dix joints au magasin");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code").fill(depot);
  await d.getByLabel("Libellé").fill(`Magasin pièces ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("tab", { name: /Articles/ }).click();
  await page.getByRole("button", { name: "Nouvel article" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Libellé", { exact: true }).fill(piece);
  await d.getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Article").selectOption({ label: await d.getByLabel("Article").locator("option", { hasText: piece }).innerText() });
  await d.getByLabel("Dépôt").selectOption({ label: await d.getByLabel("Dépôt").locator("option", { hasText: `Magasin pièces ${RUN}` }).innerText() });
  await d.getByLabel("Quantité (±)").fill("10");
  await d.getByLabel("Coût unitaire (excédent)").fill("4500");
  await d.getByLabel("Motif (obligatoire)").fill("Stock de départ des joints");
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  obs.etape("ordre de travail qui en demande quatre : en stock");
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  const ligne = page.locator("tr").filter({ hasText: objet });
  await expect(ligne).toContainText(/OTM-\d{4}-\d{4}/);
  await ligne.click();
  await actionOrdre(page, "Modifier");
  const panneau = page.getByRole("dialog");
  await panneau.getByRole("tab", { name: /Composants/ }).click();
  await panneau.getByRole("button", { name: "Ajouter une pièce" }).click();
  await panneau.locator("#eam-mat-item-0").selectOption({ label: await panneau.locator("#eam-mat-item-0 option", { hasText: piece }).first().innerText() });
  await panneau.locator("#eam-mat-wh-0").selectOption({ label: await panneau.locator("#eam-mat-wh-0 option", { hasText: `Magasin pièces ${RUN}` }).first().innerText() });
  await panneau.locator("#eam-mat-qty-0").fill("4");
  await panneau.getByRole("button", { name: "Enregistrer" }).click();
  await expect(panneau).toBeHidden();
  await ongletOrdre(page, "Composants");
  await expect(page.getByTestId("eam-order-parts")).toContainText("En stock");

  obs.etape("huit joints réservés dans Stocks : il en manque deux");
  await page.goto("/inventory/transactions?tab=reservations");
  await page.getByRole("button", { name: "Nouvelle réservation" }).click();
  await choisir(page, "Article", piece);
  await choisir(page, "Dépôt", `Magasin pièces ${RUN}`);
  d = page.getByRole("dialog");
  await d.getByLabel("Quantité").fill("8");
  await d.getByLabel("Motif").fill("Révision du convoyeur");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const rouvrir = async () => {
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("#eam-orders-search").fill(objet);
    await page.locator("tbody tr").filter({ hasText: objet }).first().click();
    await ongletOrdre(page, "Composants");
  };
  await rouvrir();
  await expect(page.getByTestId("eam-order-parts")).toContainText("À demander");
  await expect(page.getByTestId("eam-order-supply")).toContainText("En stock : 10. Réservé ailleurs : 8.");
  await testInfo.attach("piece-reservee-ailleurs.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("eam-order-supply")).toContainText("Réservé ailleurs : 8.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByTestId("eam-order-supply").scrollIntoViewIfNeeded();
  await testInfo.attach("piece-reservee-ailleurs-390.png", { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 1280, height: 720 });

  obs.etape("réservation annulée : de nouveau en stock");
  await page.goto("/inventory/transactions?tab=reservations");
  await page.getByTestId("reservation-row").filter({ hasText: piece }).getByRole("button", { name: "Annuler" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel(/Motif/).fill("Révision reportée");
  await d.getByRole("button", { name: /Annuler la réservation|Confirmer|Enregistrer/ }).last().click();
  await expect(d).toBeHidden();
  await rouvrir();
  await expect(page.getByTestId("eam-order-parts")).toContainText("En stock");
  await expect(page.getByTestId("eam-order-supply")).toHaveCount(0);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
