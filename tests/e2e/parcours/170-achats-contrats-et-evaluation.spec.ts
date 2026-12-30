import { test, expect } from "@playwright/test";
import { creerFournisseur, demandeObligatoire, pageApprobateur } from "./actions";
import { ligne } from "./champs";
import { identifiants, RUN, surveiller } from "./outils";

/*
 * V653 à V655 : contrat signé par une autre personne que son auteur, prix repris dans la commande, dépassement signalé,
 * livraison, retour avec sa cause, avenant approuvé, puis la note du fournisseur expliquée sur sa fiche.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

test("achats : contrat, commande au prix du contrat, dépassement, retour, avenant, note du fournisseur", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const fournisseur = `${RUN} Carrière du Sahel`, libelle = `Gravier 15/25 ${RUN}`;
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  const contrats = "/procurement/transactions?tab=contracts";

  obs.etape("contrat : 10 à 5 000, plafond 60 000");
  await creerFournisseur(page, fournisseur);
  await demandeObligatoire(page, false);
  await page.goto(contrats);
  await page.getByRole("button", { name: "Nouveau contrat" }).click();
  const saisie = page.getByTestId("contract-editor");
  await saisie.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  await saisie.getByLabel("Objet du contrat").fill(`Gravier ${RUN}`);
  await saisie.getByLabel(/Montant plafond/).fill("60000");
  await saisie.getByLabel("Libellé ligne 1").fill(libelle);
  await saisie.getByLabel(/^Prix ligne 1/).fill("5000");
  await saisie.getByLabel("Quantité prévue ligne 1").fill("10");
  await saisie.getByRole("button", { name: "Enregistrer" }).click();
  await expect(saisie).toHaveCount(0);
  const fiche = page.getByTestId("contract-detail");
  // Le contrat enregistré s'ouvre de lui-même.
  await expect(fiche).toContainText(fournisseur);
  await fiche.getByRole("button", { name: "Soumettre" }).click();
  await expect(fiche).toContainText("En approbation");
  await expect(fiche.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  obs.etape("une autre personne approuve");
  await pa.goto(new URL(page.url()).pathname + new URL(page.url()).search);
  await pa.getByTestId("contract-detail").getByRole("button", { name: "Approuver" }).click();
  await expect(pa.getByTestId("contract-detail")).toContainText("En vigueur");
  await page.screenshot({ path: testInfo.outputPath("contrat.png") });

  obs.etape("commande de 12 : prix repris, dépassement signalé");
  await page.goto("/procurement/transactions?tab=po");
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  await d.getByText("1 contrat en vigueur avec ce fournisseur").click();
  await d.getByRole("button", { name: `Ajouter ${libelle} à la commande` }).click();
  await expect(d.getByLabel("Prix unitaire ligne 1")).toHaveValue("5000");
  await d.getByLabel("Quantité ligne 1").fill("12");
  await d.getByLabel("Livraison prévue").fill(new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10));
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();
  await ligne(page, fournisseur).getByRole("button", { name: "Soumettre" }).click();
  await expect(ligne(page, fournisseur)).toContainText("En approbation");
  await ligne(page, fournisseur).getByRole("button", { name: "Voir" }).click();
  await expect(d.getByTestId("po-contract-warning")).toContainText("12");
  await expect(d.getByTestId("po-contracts-cited")).toContainText(/CTF?/);
  await page.screenshot({ path: testInfo.outputPath("depassement.png") });
  await pa.goto("/procurement/transactions?tab=po");
  await ligne(pa, fournisseur).getByRole("button", { name: "Approuver" }).click();
  await expect(ligne(pa, fournisseur)).toContainText("Approuvée");

  obs.etape("livraison complète, puis retour de 2 pour défaut");
  await page.goto("/procurement/transactions?tab=gr");
  await page.getByRole("button", { name: "Nouvelle réception", exact: true }).first().click();
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  const commande = d.getByLabel("Commande", { exact: true });
  await expect(commande.locator("option")).toHaveCount(2);
  await commande.selectOption({ index: 1 });
  await expect(d.getByLabel("Quantité reçue ligne 1")).toHaveValue("12");
  await d.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("row").filter({ hasText: fournisseur }).first().getByRole("button", { name: "Retour", exact: true }).click();
  await d.getByLabel("Motif (obligatoire)").fill(`Gravier souillé ${RUN}`);
  await d.getByLabel("Quantité à retourner ligne 1").fill("2");
  await expect(d.getByRole("button", { name: "Enregistrer le retour" })).toBeDisabled();
  await d.getByLabel("Cause du retour").selectOption("defect");
  await d.getByRole("button", { name: "Enregistrer le retour" }).click();
  await expect(d).toBeHidden();

  obs.etape("avenant : 20 à 5 200, approuvé par l'autre personne");
  await page.goto(contrats);
  await page.getByTestId("contract-row").filter({ hasText: fournisseur }).getByRole("button").first().click();
  await expect(fiche.getByTestId("contract-usage-row")).toContainText("12");
  await fiche.getByRole("button", { name: "Préparer un avenant" }).click();
  await saisie.getByLabel(/^Prix ligne 1/).fill("5200");
  await saisie.getByLabel("Quantité prévue ligne 1").fill("20");
  await saisie.getByLabel(/Montant plafond/).fill("120000");
  await saisie.getByLabel(/Motif de l'avenant/).fill("Hausse du carburant");
  await saisie.getByRole("button", { name: "Envoyer l'avenant" }).click();
  await expect(saisie).toHaveCount(0);
  await expect(page.getByTestId("contract-pending")).toContainText("Hausse du carburant");
  const adresse = new URL(page.url());
  await pa.goto(adresse.pathname + adresse.search);
  await expect(pa.getByTestId("contract-change")).toHaveCount(3);
  await pa.getByTestId("contract-detail").getByRole("button", { name: "Approuver" }).click();
  await expect(pa.getByTestId("contract-detail")).toContainText("Version 2");
  await ctx.close();
  await page.reload();
  await expect(fiche.getByTestId("contract-history")).toContainText("Avenant approuvé");
  await page.screenshot({ path: testInfo.outputPath("avenant-approuve.png") });

  obs.etape("évaluation : critères expliqués, avis donné");
  await page.goto("/suppliers");
  await page.getByRole("textbox", { name: "Rechercher un fournisseur" }).fill(fournisseur);
  await page.getByRole("button", { name: fournisseur, exact: true }).click();
  await page.getByTestId("supplier-sheet").getByRole("tab", { name: "Évaluation" }).click();
  const note = page.getByTestId("supplier-evaluation");
  await expect(note).toContainText("Trop peu de réceptions");
  // Promise dans sept jours, livrée aujourd'hui : l'avance compte tout de suite.
  await expect(note.getByTestId("score-delay")).toContainText("100 %");
  // 2 sur 12 retournés pour défaut : 83,3 %.
  await expect(note.getByTestId("score-quality")).toContainText("83,3 %");
  await note.getByLabel("Votre avis").selectOption("4");
  await note.getByLabel("Commentaire").fill("Bon contact, un lot souillé");
  await note.getByRole("button", { name: "Donner mon avis" }).click();
  await expect(note.getByTestId("supplier-opinion")).toContainText("un lot souillé");
  await page.screenshot({ path: testInfo.outputPath("evaluation.png") });
  await page.goto("/procurement/reporting");
  await expect(page.getByTestId("supplier-scores")).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
