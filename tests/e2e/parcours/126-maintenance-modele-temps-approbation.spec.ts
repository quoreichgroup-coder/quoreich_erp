import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, vuePlanning, fermerFiche, voirPeriode, chercherOrdreOuvert } from "./maintenance-outils";

/*
 * Maintenance V270 (module « en développement ») : modèle de temps de la disponibilité et approbation du planning figé,
 * tous deux paramétrables. Le parcours passe la société en « 8 h par jour », donne 4 h à un équipement dans sa fiche,
 * exige l'approbation du planning figé (l'auteur ne peut pas décider tant que la deuxième personne est exigée), refuse
 * une référence avec motif, en approuve une autre, puis remet les paramètres par défaut (les autres parcours en dépendent).
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const jour = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

async function parametres(page: Page, choix: { calendrier: boolean; approbation: boolean; deuxieme?: boolean }) {
  await page.goto("/maintenance/settings?tab=planning");
  await page.getByLabel("Temps d'ouverture des équipements").selectOption(choix.calendrier ? "calendar" : "continuous");
  if (choix.calendrier) {
    await page.getByLabel("Calendrier d'ouverture").selectOption("");
    await page.getByLabel("Heures d'ouverture par jour ouvré").fill("8");
  }
  const approbation = page.getByRole("switch", { name: "Un planning figé doit être approuvé" });
  if ((await approbation.getAttribute("aria-checked")) !== String(choix.approbation)) await approbation.click();
  if (choix.approbation) {
    const deuxieme = page.getByRole("switch", { name: "Par une autre personne que son auteur" });
    if ((await deuxieme.getAttribute("aria-checked")) !== String(choix.deuxieme ?? true)) await deuxieme.click();
  }
  await page.getByRole("button", { name: "Enregistrer la disponibilité et le planning figé" }).click();
  await expect(toast(page, "Paramètres enregistrés").last()).toBeVisible();
}

test("maintenance : modèle de temps et approbation du planning figé", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Presse hydraulique ${RUN}`, objet = `Contrôle presse ${RUN}`;
  const refusee = `Semaine refusée ${RUN}`, approuvee = `Semaine approuvée ${RUN}`, motif = `Charge mal estimée ${RUN}`;

  obs.etape("paramètres : calendrier de 8 h par jour, approbation par une autre personne");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await parametres(page, { calendrier: true, approbation: true, deuxieme: true });
  await expect(page.getByTestId("eam-time-model")).toContainText("8 h par jour, tous les jours");

  obs.etape("équipement décrit, 4 h par jour dans sa fiche");
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  const ligne = page.locator("tr").filter({ hasText: equipement });
  await ligne.getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await ligne.getByRole("button", { name: "Fiche" }).click();
  let modele = page.getByTestId("eam-equipment-time-model");
  await modele.getByLabel("Heures par jour ouvré").fill("25");
  await expect(modele.getByText("Plus de 0 et au plus 24 heures.")).toBeVisible();
  await expect(modele.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await modele.getByLabel("Heures par jour ouvré").fill("4");
  await modele.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Temps d'ouverture enregistré")).toBeVisible();
  await fermerFiche(page);
  await ligne.getByRole("button", { name: "Fiche" }).click();
  modele = page.getByTestId("eam-equipment-time-model");
  await expect(modele.getByLabel("Heures par jour ouvré")).toHaveValue("4");
  await fermerFiche(page);

  obs.etape("indicateurs : disponibilité rapportée au modèle de la société");
  await page.goto("/maintenance/reporting?tab=reliability");
  await expect(page.getByTestId("eam-reliability-time-model")).toContainText("8 h par jour, tous les jours");

  obs.etape("ordre planifié, deux plannings figés en attente");
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
  await page.goto("/maintenance/transactions?tab=planning&view=orders");
  await voirPeriode(page, jour(81), "Trimestre");
  await chercherOrdreOuvert(page, objet);
  const panneau = page.getByRole("tabpanel", { name: "Planification" });
  await panneau.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Planifier" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Début").fill(jour(81));
  await d.getByLabel("Fin").fill(jour(81));
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await vuePlanning(page, "Références de planning");
  for (const nom of [refusee, approuvee]) {
    await panneau.getByRole("button", { name: "Figer le planning" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Nom *").fill(nom);
    await d.getByLabel("Du *").fill(jour(80));
    await d.getByLabel("Au *").fill(jour(82));
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(panneau.locator("tr").filter({ hasText: nom })).toContainText("En attente d'approbation");
  }
  const ligneRefusee = panneau.locator("tr").filter({ hasText: refusee });
  await expect(ligneRefusee).toContainText("Vous êtes l'auteur : une autre personne approuve.");
  await expect(ligneRefusee.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  obs.etape("sans deuxième personne : refus motivé, puis approbation");
  await parametres(page, { calendrier: true, approbation: true, deuxieme: false });
  await page.goto("/maintenance/transactions?tab=planning&view=baselines");
  await ligneRefusee.getByRole("button", { name: "Refuser" }).click();
  d = page.getByRole("dialog", { name: `Refuser « ${refusee} »` });
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await d.getByLabel("Motif du refus *").fill(motif);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligneRefusee).toContainText("Refusée");
  await expect(ligneRefusee).toContainText(`Motif : ${motif}`);
  const ligneApprouvee = panneau.locator("tr").filter({ hasText: approuvee });
  await ligneApprouvee.getByRole("button", { name: "Approuver" }).click();
  await expect(toast(page, "Planning figé approuvé")).toBeVisible();
  await expect(ligneApprouvee).toContainText("Approuvée");
  await expect(ligneApprouvee.getByRole("button", { name: "Approuver" })).toHaveCount(0);

  obs.etape("retour aux paramètres par défaut");
  await parametres(page, { calendrier: false, approbation: false });
  await expect(page.getByTestId("eam-time-model")).toContainText("Continu (24 h sur 24)");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
