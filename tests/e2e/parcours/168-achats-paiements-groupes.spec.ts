import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { approuverFactureFournisseur, assurerPlanComptable, assurerRoleApprobateur, creerFournisseur, pageApprobateur, parametresFournisseurs } from "./actions";
import { champ, ligne } from "./champs";
import { aujourdhui, identifiants, RUN, surveiller } from "./outils";

/*
 * V625 à V628 : une condition en deux échéances, un paiement groupé préparé par l'un, approuvé par l'autre,
 * transmis par un fichier au modèle de la banque, puis la réponse de la banque : un virement payé, un rejeté.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

async function facture(page: Page, fournisseur: string, numero: string, montant: string) {
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  const d = page.getByRole("dialog");
  await d.locator("select").first().selectOption({ label: fournisseur });
  await champ(d, "N° facture").fill(numero);
  await champ(d, "Date").fill(aujourdhui());
  await d.getByLabel("Libellé ligne 1").fill("Fournitures");
  await d.getByLabel("Quantité ligne 1").fill("1");
  await d.getByLabel("Prix unitaire ligne 1").fill(montant);
  return d;
}

test("fournisseurs : échéances multiples, paiement groupé, fichier de la banque et réponse", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const noms = [`${RUN} Quincaillerie du Centre`, `${RUN} Imprimerie du Fleuve`];
  const factures = [`${RUN}-PG1`, `${RUN}-PG2`];
  const code = RUN.replace(/[^A-Z0-9]/g, "").slice(-12);
  await assurerPlanComptable(page);
  await assurerRoleApprobateur(browser, baseURL, page, "Responsable trésorerie");

  obs.etape("condition « 30 % à réception, 70 % à 60 jours »");
  await page.goto("/payables/settings?tab=payment");
  await page.getByRole("button", { name: "Nouvelle condition" }).click();
  await d.getByLabel("Code").fill(code);
  await d.getByLabel("Libellé").fill(`30 % à réception, 70 % à 60 jours (${RUN})`);
  await d.getByLabel("Part 1 (%)").fill("30");
  await d.getByLabel("Jours 1").fill("0");
  await d.getByRole("button", { name: "Ajouter une échéance" }).click();
  await d.getByLabel("Jours 2").fill("60");
  await d.getByRole("button", { name: "Enregistrer la condition" }).click();
  await expect(d).toBeHidden();

  obs.etape("deux fournisseurs avec un compte bancaire, validé par l'autre membre");
  for (const [i, nom] of noms.entries()) {
    await creerFournisseur(page, nom);
    await page.getByLabel("Rechercher un fournisseur").fill(nom);
    await page.getByRole("button", { name: `Modifier ${nom}` }).click();
    await d.getByLabel("Banque").fill("Bank of Africa");
    await d.getByLabel("Compte / RIB / IBAN").fill(`BF042 01001 01234567890${i} 77`);
    if (i === 0) await d.getByLabel("Condition de paiement").selectOption({ label: `30 % à réception, 70 % à 60 jours (${RUN})` });
    await d.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(d).toBeHidden();
  }
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  const dpa = pa.getByRole("dialog");
  for (const nom of noms) {
    await pa.goto("/suppliers");
    await pa.getByLabel("Rechercher un fournisseur").fill(nom);
    await pa.getByRole("button", { name: `Modifier ${nom}` }).click();
    await dpa.getByRole("button", { name: "Valider les coordonnées bancaires" }).click();
    await expect(pa.locator("[data-sonner-toast]").filter({ hasText: "validées" }).last()).toBeVisible();
  }

  obs.etape("factures : la condition donne les échéances");
  await parametresFournisseurs(page, "optional", false);
  await facture(page, noms[0], factures[0], "100001");
  await expect(d.getByTestId("ap-term-schedule").getByRole("listitem")).toHaveCount(2);
  await expect(champ(d, "Échéance")).toHaveValue(aujourdhui());
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toBeHidden();
  await facture(page, noms[1], factures[1], "50000");
  await champ(d, "Échéance").fill(aujourdhui());
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toBeHidden();
  for (const numero of factures) {
    await ligne(page, numero).getByRole("button", { name: "Soumettre" }).click();
    await expect(ligne(page, numero)).toContainText("Soumise");
    await approuverFactureFournisseur(browser, baseURL, numero);
  }
  await parametresFournisseurs(page, "mandatory", true);

  obs.etape("modèle de fichier de la banque");
  await page.goto("/payables/transactions?tab=proposals");
  await page.getByRole("button", { name: "Préparer un paiement groupé" }).click();
  const banque = (await d.getByLabel("Compte bancaire").locator("option:checked").innerText()).replace(/ \([A-Z]{3}\)$/, "");
  await page.keyboard.press("Escape");
  await page.goto("/payables/settings?tab=payment");
  await expect(page.getByTestId("ap-transfer-formats").getByText("Lecture en cours…")).toHaveCount(0);
  if (!(await page.getByTestId("ap-format-row").filter({ hasText: banque }).count())) {
    await page.getByRole("button", { name: "Nouveau modèle" }).click();
    await d.getByLabel("Nom du modèle").fill(`Virements ${banque}`);
    await d.getByLabel("Code", { exact: true }).fill(code.toLowerCase());
    await d.getByLabel(banque, { exact: true }).check();
    await d.getByRole("button", { name: "Enregistrer le modèle" }).click();
    await expect(d).toBeHidden();
  }

  obs.etape("proposition : seule l'échéance du jour est retenue, le reste est écarté à la main");
  await page.goto("/payables/transactions?tab=proposals");
  await page.getByRole("button", { name: "Préparer un paiement groupé" }).click();
  await d.getByRole("button", { name: "Proposer les factures" }).click();
  const fiche = page.getByTestId("ap-proposal");
  const retenue = (numero: string) => fiche.getByTestId("ap-proposal-kept-row").filter({ hasText: numero });
  await expect(retenue(factures[0])).toContainText(/30[\s\u202f]000/);
  await expect(retenue(factures[1])).toContainText(/50[\s\u202f]000/);
  // Les factures dues des autres parcours sont écartées avec un motif : ce paiement ne porte que les deux nôtres.
  const autres = fiche.getByTestId("ap-proposal-kept-row").filter({ hasNotText: RUN });
  for (let reste = await autres.count(); reste > 0; reste -= 1) {
    await autres.first().getByRole("button", { name: /^Écarter/ }).click();
    await page.getByLabel("Motif (obligatoire)").fill("Hors de ce paiement");
    await page.getByRole("button", { name: "Confirmer" }).click();
    await expect(autres).toHaveCount(reste - 1);
  }
  const url = page.url();
  await fiche.getByRole("button", { name: "Soumettre à l'approbation" }).click();
  await expect(fiche.getByTestId("ap-proposal-next")).toContainText("une autre personne", { ignoreCase: true });
  await expect(fiche.getByRole("button", { name: "Approuver" }), "le préparateur n'approuve pas").toHaveCount(0);

  obs.etape("approbation par l'autre membre");
  await pa.goto(url);
  await pa.getByTestId("ap-proposal").getByRole("button", { name: "Approuver" }).click();
  await expect(pa.getByTestId("ap-proposal").getByRole("heading").first()).toContainText("Approuvée");
  await ctx.close();

  obs.etape("fichier de la banque : comptes complets et montants");
  await page.goto(url);
  const telechargement = page.waitForEvent("download");
  await fiche.getByRole("button", { name: "Créer le fichier bancaire" }).click();
  const fichier = readFileSync(await (await telechargement).path(), "utf8");
  expect(fichier).toContain("BF042 01001 012345678900 77".replace(/ /g, fichier.includes("BF04201001") ? "" : " "));
  expect(fichier).toMatch(/30000/);
  const virements = fiche.getByTestId("ap-transfer-row");
  await expect(virements).toHaveCount(2);
  await expect(virements.filter({ hasText: noms[0] })).toContainText("••••");

  obs.etape("réponse de la banque : un payé, un rejeté");
  await virements.filter({ hasText: noms[0] }).getByRole("combobox").selectOption("paid");
  await virements.filter({ hasText: noms[1] }).getByRole("combobox").selectOption("rejected");
  await virements.filter({ hasText: noms[1] }).getByLabel(/^Motif du rejet/).fill("Compte clos");
  await fiche.getByRole("button", { name: "Enregistrer 2 réponses" }).click();
  await expect(fiche.getByRole("heading").first()).toContainText("Terminée");
  await expect(virements.filter({ hasText: noms[1] })).toContainText("Compte clos");

  obs.etape("la première échéance est réglée, la seconde reste due ; la facture rejetée reste entière");
  await page.goto("/payables/transactions");
  await ligne(page, factures[0]).getByRole("button", { name: factures[0] }).click();
  const echeances = page.getByTestId("ap-installments").locator("tbody tr");
  await expect(echeances.nth(0)).toContainText(/30[\s\u202f]000/);
  await expect(echeances.nth(0).locator("td").last()).toHaveText(/^\D*0$/);
  await expect(echeances.nth(1).locator("td").last()).toContainText(/70[\s\u202f]001/);
  await page.keyboard.press("Escape");
  await expect(ligne(page, factures[1])).toContainText(/50[\s\u202f]000/);
  await expect(ligne(page, factures[1])).not.toContainText("Payée");

  await obs.joindre(testInfo);
  expect(obs.incidents, JSON.stringify(obs.incidents, null, 1)).toEqual([]);
});
