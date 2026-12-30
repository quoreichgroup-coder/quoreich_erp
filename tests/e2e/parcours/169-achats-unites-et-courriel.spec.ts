import { test, expect } from "@playwright/test";
import { creerFournisseur, demandeObligatoire, pageApprobateur } from "./actions";
import { ligne } from "./champs";
import { identifiants, RUN, surveiller } from "./outils";

/*
 * V651 et V652 : un article acheté en cartons de 12. Le tarif, la commande, la réception et la facture sont en cartons,
 * le stock en unités, le total exactement celui du fournisseur. Puis l'envoi de la commande par courriel.
 * L'envoi réel n'est joué que si l'API connaît un serveur de courriel d'essai (E2E_COURRIEL=1).
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

test("achats : cinq cartons commandés, reçus et facturés, soixante unités en stock, commande envoyée", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const article = `Eau minérale ${RUN}`, fournisseur = `${RUN} Brasserie du Faso`;
  const carton = `CT${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;

  obs.etape("carton de 12, article et fournisseur");
  await page.goto("/inventory/settings?tab=catalogue");
  await page.getByRole("button", { name: /^Ajouter.*Unité/ }).click();
  await d.locator("#catalogue-ref-code").fill(carton);
  await d.locator("#catalogue-ref-name").fill(`Carton ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  await d.getByLabel("Libellé").fill(article);
  await expect(d.getByLabel("Unité", { exact: true }).locator("option")).not.toHaveCount(1);
  // Première unité autre que le carton : la liste suit l'ordre alphabétique.
  const base = d.getByLabel("Unité", { exact: true });
  await base.selectOption({ label: await base.locator("option:not([value=''])").filter({ hasNotText: carton }).first().innerText() });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("textbox", { name: /Code, libellé, catégorie/ }).fill(article);
  await page.getByTestId("item-row").filter({ hasText: article }).first().click();
  await d.getByRole("button", { name: "Modifier les unités" }).click();
  await d.getByRole("button", { name: "Ajouter une unité" }).click();
  const choix = d.locator("#iu-unit-0");
  await choix.selectOption({ label: await choix.locator("option", { hasText: carton }).first().innerText() });
  await d.locator("#iu-num-0").fill("12");
  await d.getByLabel("Unité d'achat").check();
  await d.getByRole("button", { name: "Enregistrer les unités" }).click();
  await expect(d.getByTestId("item-unit-row").first()).toContainText("= 12");
  await creerFournisseur(page, fournisseur);

  obs.etape("tarif du fournisseur par carton");
  await page.goto("/procurement/master-data");
  await page.getByRole("button", { name: /Ajouter|Nouvel/ }).first().click();
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  const produit = d.getByLabel("Article", { exact: true });
  await produit.selectOption({ label: await produit.locator("option", { hasText: article }).first().innerText() });
  await expect(d.getByLabel("Unité du fournisseur")).not.toHaveValue("");
  await d.getByLabel(/^Prix unitaire/).fill("7000");
  await d.getByRole("button", { name: /Enregistrer|Ajouter/ }).last().click();
  await expect(d).toBeHidden();

  obs.etape("commande de 5 cartons : 35 000 exactement");
  await demandeObligatoire(page, false);
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  await d.getByLabel("Quantité ligne 1").fill("5");
  const catalogue = d.getByLabel("Article ligne 1");
  await expect(catalogue.locator("option", { hasText: article })).toHaveCount(1);
  await catalogue.selectOption({ label: await catalogue.locator("option", { hasText: article }).innerText() });
  await expect(d.getByLabel("Prix unitaire ligne 1")).toHaveValue("7000");
  await expect(d.getByText(/soit 60 /)).toBeVisible();
  await expect(d.getByTestId("doc-footer-total")).toHaveText("35 000");
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();

  obs.etape("approbation par un tiers");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const bc = ligne(page, fournisseur);
  await expect(bc).toContainText("35 000");
  await bc.getByRole("button", { name: "Soumettre" }).click();
  await expect(bc).toContainText("En approbation");
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/procurement/transactions?tab=po");
  await ligne(pa, fournisseur).getByRole("button", { name: "Approuver" }).click();
  await expect(ligne(pa, fournisseur)).toContainText("Approuvée");
  await ctx.close();
  await page.reload();

  obs.etape("envoi par courriel : activé dans les paramètres");
  await page.goto("/settings?tab=document-templates");
  await page.getByRole("radio", { name: "Bon de commande" }).click();
  await page.getByRole("button", { name: /Installer/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Les modèles PO sont disponibles." })).toBeVisible();
  await page.goto("/procurement/settings?tab=email");
  const reglage = page.getByTestId("purchase-email-settings");
  if (await reglage.getByRole("switch").getAttribute("aria-checked") === "false") await reglage.getByRole("switch").click();
  await reglage.getByLabel("Adresse qui reçoit les réponses").fill("achats@quoreich-e2e.invalid");
  await reglage.getByRole("button", { name: "Enregistrer" }).click();
  await page.goto("/procurement/transactions?tab=po");
  await ligne(page, fournisseur).getByRole("button", { name: "Voir" }).click();
  await expect(d.getByRole("region", { name: "Lignes", exact: true })).toContainText(new RegExp(`5 ${carton} \\(60 `));
  const envoi = d.getByTestId("order-email");
  await envoi.getByRole("button", { name: "Préparer l’envoi" }).click();
  if (process.env.E2E_COURRIEL === "1") {
    await envoi.getByLabel("Destinataire").fill("ventes@quoreich-e2e.invalid", { timeout: 60_000 });
    await expect(envoi.getByLabel("Objet")).toHaveValue(/^Bon de commande PO-/);
    await page.screenshot({ path: testInfo.outputPath("courriel-a-relire.png") });
    await envoi.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect(envoi.getByTestId("order-email-result")).toContainText("Commande envoyée à ventes@quoreich-e2e.invalid");
    await expect(envoi.getByTestId("order-email-row")).toContainText("Envoyé");
  } else await expect(envoi).toContainText(/n’est pas encore réglé|Création du document|n’a pas pu être créé/);

  obs.etape("réception : 3 cartons, puis le reste à l'unité");
  for (const [quantite, unite] of [["3", "entry"], ["24", "base"]] as const) {
    await page.goto("/procurement/transactions?tab=gr");
    await page.getByRole("button", { name: "Nouvelle réception", exact: true }).first().click();
    await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
    const commande = d.getByLabel("Commande", { exact: true });
    await expect(commande.locator("option")).toHaveCount(2);
    await commande.selectOption({ index: 1 });
    await d.getByLabel("Unité reçue ligne 1").selectOption(unite);
    await d.getByLabel("Quantité reçue ligne 1").fill(quantite);
    await d.getByRole("button", { name: "Enregistrer et valider" }).click();
    await expect(d).toBeHidden();
  }
  await page.goto("/inventory/master-data");
  await page.getByRole("textbox", { name: /Code, libellé, catégorie/ }).fill(article);
  await expect(page.getByTestId("item-row").filter({ hasText: article }).first()).toContainText("60");

  obs.etape("facture : 5 cartons repris de la commande, 35 000");
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  await d.locator("select").first().selectOption({ label: fournisseur });
  const origine = d.locator("select").filter({ has: page.locator("option", { hasText: /PO-/ }) }).first();
  await origine.selectOption({ index: 1 });
  await d.getByRole("button", { name: /Reprendre/ }).click();
  await expect(d.getByLabel("Quantité ligne 1")).toHaveValue("5");
  await expect(d.getByLabel("Prix unitaire ligne 1")).toHaveValue("7000");
  await expect(d.getByLabel("Unité ligne 1")).not.toHaveValue("");
  await page.screenshot({ path: testInfo.outputPath("facture-en-cartons.png") });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
