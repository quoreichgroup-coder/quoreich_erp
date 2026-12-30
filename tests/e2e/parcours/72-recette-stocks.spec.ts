import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E, dernierToast } from "./outils";
import { creerClient, creerFournisseur, demandeObligatoire, pageApprobateur } from "./actions";

/*
 * Recette Stocks (fiche 38, « Recette client restant à faire »), rejouée de bout en bout sur un même article.
 * Étapes 2 et 3 : réception dans un dépôt, transfert d'une partie vers un second dépôt, livraison depuis le dépôt choisi,
 * retour fournisseur partiel depuis le dépôt de réception ;
 * le disponible de chaque dépôt et les pièces comptables des mouvements sont vérifiés à l'écran.
 * Les étapes 1 (paramétrage du pilote) et 6 (éditions aux vraies mentions, profils) restent manuelles.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

const option = async (page: Page, label: string, texte: string) =>
  (await page.getByRole("dialog").getByLabel(label, { exact: true }).locator("option").filter({ hasText: texte }).first().getAttribute("value"))!;

test("recette stocks : réception, transfert entre dépôts, livraison depuis le dépôt choisi", async ({ page, browser }, testInfo) => {
  // Achat, approbation par un tiers, réception, transfert, vente et livraison : au-delà des 3 min par défaut.
  test.setTimeout(420_000);
  const obs = surveiller(page);
  const article = `Ciment recette ${RUN}`, fournisseur = `Fournisseur recette ${RUN}`, client = `Client recette ${RUN}`;
  const [d1, d2] = [`R1-${RUN}`, `R2-${RUN}`];

  obs.etape("deux dépôts standard");
  await page.goto("/inventory/master-data?tab=warehouses");
  await verifierSocieteE2E(page);
  for (const d of [d1, d2]) {
    await page.getByRole("button", { name: "Nouveau dépôt" }).click();
    const w = page.getByRole("dialog");
    await w.getByLabel("Code").fill(d);
    await w.getByLabel("Libellé").fill(`Dépôt ${d}`);
    await w.getByRole("button", { name: "Enregistrer" }).click();
    await expect(w).toBeHidden();
    // La société de test garde les dépôts des exécutions précédentes : la liste est paginée.
    await page.getByPlaceholder("Code, libellé, adresse…").fill(d);
    await expect(page.getByTestId("warehouse-row").filter({ hasText: d })).toBeVisible();
  }

  obs.etape("article stocké, sans stock initial");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Libellé").fill(article);
  const unite = d.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByPlaceholder("Code, libellé, catégorie…").fill(article);
  await expect(page.getByTestId("item-row").filter({ hasText: article })).toBeVisible();

  obs.etape("commande fournisseur de 10 à 1 000, approuvée par un tiers");
  await creerFournisseur(page, fournisseur);
  await demandeObligatoire(page, false);
  const { ctx, page: tiers } = await pageApprobateur(browser, testInfo.project.use.baseURL);
  const obsTiers = surveiller(tiers);
  try {
    await page.goto("/procurement/transactions");
    await page.getByRole("button", { name: /Nouvelle commande/i }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Fournisseur").selectOption({ label: fournisseur });
    await d.getByLabel("Article ligne 1").selectOption(await option(page, "Article ligne 1", article));
    await d.getByLabel("Quantité ligne 1").fill("10");
    await d.getByLabel("Prix unitaire ligne 1").fill("1000");
    await d.getByRole("button", { name: "Créer la commande" }).click();
    await expect(d).toBeHidden();
    await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
    const bc = page.locator("tr").filter({ hasText: fournisseur }).first();
    await bc.getByRole("button", { name: "Soumettre" }).click();
    await expect(bc).toContainText("En approbation");
    await tiers.goto("/procurement/transactions");
    await tiers.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
    const bcTiers = tiers.locator("tr").filter({ hasText: fournisseur }).first();
    await bcTiers.getByRole("button", { name: "Approuver" }).click();
    await expect(bcTiers).toContainText("Approuvée");
    await obsTiers.joindre(testInfo);
    expect(obsTiers.inattendus(), JSON.stringify(obsTiers.inattendus())).toEqual([]);
  } finally {
    await ctx.close();
    await demandeObligatoire(page, true);
  }

  obs.etape("réception complète dans le premier dépôt");
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: /Nouvelle réception/ }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  await d.getByLabel("Commande", { exact: true }).selectOption((await d.getByLabel("Commande", { exact: true }).locator("option").nth(1).getAttribute("value"))!);
  await d.getByLabel("Dépôt de réception").selectOption(await option(page, "Dépôt de réception", d1));
  await d.getByLabel("Quantité reçue ligne 1").fill("10");
  await d.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(d).toBeHidden();

  obs.etape("transfert de 4 vers le second dépôt");
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Transfert" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Article").selectOption(await option(page, "Article", article));
  await d.getByLabel("Dépôt de départ").selectOption(await option(page, "Dépôt de départ", d1));
  await d.getByLabel("Dépôt d'arrivée").selectOption(await option(page, "Dépôt d'arrivée", d2));
  await d.getByLabel("Quantité").fill("11");
  await expect(d.getByText("Stock insuffisant dans le dépôt de départ (10)."), "disponible du dépôt 1 = 10").toBeVisible();
  await d.getByLabel("Quantité").fill("4");
  await d.getByRole("button", { name: "Transférer" }).click();
  await expect(d).toBeHidden();

  obs.etape("commande client de 3, confirmée, livrée depuis le second dépôt");
  await creerClient(page, client);
  await page.goto("/sales/transactions");
  await page.getByRole("button", { name: "Nouvelle commande" }).click();
  d = page.getByRole("dialog");
  await d.locator("select").first().selectOption({ label: client });
  await d.getByLabel("Article ligne 1").selectOption(await option(page, "Article ligne 1", article));
  await d.getByLabel("Quantité ligne 1").fill("3");
  await d.getByLabel("Prix unitaire ligne 1").fill("2000");
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("tab", { name: /^Commandes/ }).click();
  const so = page.getByRole("row").filter({ hasText: client });
  await so.getByRole("button", { name: "Confirmer" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(so).toContainText("Confirmée");
  await so.getByRole("button", { name: "Livrer" }).click();
  d = page.getByRole("dialog");
  const depotSortie = d.locator('select[id^="deliver-depot-"]');
  await depotSortie.selectOption((await depotSortie.locator("option").filter({ hasText: d2 }).first().getAttribute("value"))!);
  await d.getByRole("button", { name: "Livrer" }).click();
  testInfo.annotations.push({ type: "livraison", description: await dernierToast(page) });
  await expect(d).toBeHidden();

  obs.etape("retour fournisseur de 2 sur la réception : sortie du dépôt de réception");
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /^Réceptions/ }).click();
  await page.getByRole("row").filter({ hasText: fournisseur }).first().getByRole("button", { name: "Retour", exact: true }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Motif (obligatoire)").fill(`Recette retour ${RUN}`);
  await d.getByLabel("Cause du retour").selectOption("our_error");
  await d.getByLabel("Quantité à retourner ligne 1").fill("2");
  await d.getByRole("button", { name: "Enregistrer le retour" }).click();
  testInfo.annotations.push({ type: "retour", description: await dernierToast(page) });
  await expect(d).toBeHidden();

  obs.etape("disponible par dépôt : 10 − 4 − 2 = 4 dans le premier, 4 − 3 = 1 dans le second ; mouvements");
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Transfert" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Article").selectOption(await option(page, "Article", article));
  await d.getByLabel("Dépôt de départ").selectOption(await option(page, "Dépôt de départ", d2));
  await d.getByLabel("Dépôt d'arrivée").selectOption(await option(page, "Dépôt d'arrivée", d1));
  await d.getByLabel("Quantité").fill("2");
  await expect(d.getByText("Stock insuffisant dans le dépôt de départ (1)."), "disponible du dépôt 2 = 4 − 3").toBeVisible();
  await d.getByLabel("Dépôt de départ").selectOption(await option(page, "Dépôt de départ", d1));
  await d.getByLabel("Dépôt d'arrivée").selectOption(await option(page, "Dépôt d'arrivée", d2));
  await d.getByLabel("Quantité").fill("5");
  await expect(d.getByText("Stock insuffisant dans le dépôt de départ (4)."), "disponible du dépôt 1 = 10 − 4 − 2").toBeVisible();
  await page.keyboard.press("Escape");
  const mouvements = page.getByTestId("stock-movement-row").filter({ hasText: article });
  await expect(mouvements).toHaveCount(5);
  testInfo.annotations.push({ type: "mouvements", description: (await mouvements.allInnerTexts()).join(" | ") });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
