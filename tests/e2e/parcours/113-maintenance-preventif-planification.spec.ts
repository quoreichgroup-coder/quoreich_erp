import { test, expect, type Locator, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, codeAttribue, chercherOrdreOuvert } from "./maintenance-outils";

/*
 * Maintenance V231–V269 (module « en développement ») : poste de travail, point de compteur et plan préventif,
 * relevé qui déclenche un ordre préventif, seuil franchi converti en notification, planification de l'ordre,
 * indicateurs de la période. Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function choisir(select: Locator, texte: string) {
  await select.selectOption({ label: await select.locator("option", { hasText: texte }).first().innerText() });
}

async function activerMaintenance(page: Page) {
  await page.goto("/admin/modules");
  const activer = page.getByRole("button", { name: /^Activer Maintenance/ });
  const desactiver = page.getByRole("button", { name: /^Désactiver Maintenance/ });
  // Pendant le chargement des modules de la société, la page montre « Activer » désactivé : attendre un bouton actif.
  await expect(activer.or(desactiver)).toBeEnabled();
  if (await desactiver.isVisible()) return;
  await activer.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /Confirmer/ }).click();
  await expect(dialog).toHaveCount(0);
}

async function releve(page: Page, point: string, valeur: string) {
  await page.locator("tr").filter({ hasText: point }).getByRole("button", { name: "Saisir un relevé" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel(/^Valeur/).fill(valeur);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
}

test("maintenance préventive : compteur, plan, alerte, planification, indicateurs", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Groupe électrogène ${RUN}`, libelle = `Heures moteur ${RUN}`, chaleur = `Température ${RUN}`;

  obs.etape("module actif et équipement décrit");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await activerMaintenance(page);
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
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Criticité").selectOption("high");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("poste de travail");
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(`Électricité ${RUN}`);
  await d.getByLabel("Taux horaire (XOF)").fill("5000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: `Électricité ${RUN}` })).toContainText("5");

  obs.etape("compteur, plan préventif et ordre déclenché par un relevé");
  // R5 : une rubrique du préventif par sous-onglet.
  const rubrique = (nom: string | RegExp) => page.getByRole("tab", { name: nom }).click();
  await page.goto("/maintenance/transactions?tab=preventive&section=points");
  await page.getByRole("button", { name: "Nouveau point" }).click();
  d = page.getByRole("dialog");
  await choisir(d.getByLabel("Équipement"), equipement);
  await d.getByLabel("Libellé *").fill(libelle);
  await d.getByLabel("Type").selectOption("counter");
  await d.getByLabel("Unité *").fill("h");
  await d.getByLabel("Utilisation annuelle estimée").fill("2000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const compteur = await codeAttribue(page, libelle, /PTM-\d+/);
  await releve(page, compteur, "100");

  await rubrique("Plans et stratégies");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  d = page.getByRole("dialog");
  await choisir(d.getByLabel("Équipement"), equipement);
  await d.getByLabel("Nom *").fill(`Vidange 250 h ${RUN}`);
  await d.getByLabel("Déclenchement").selectOption("counter");
  await choisir(d.getByLabel("Compteur", { exact: true }), compteur);
  await d.getByLabel("Intervalle (unités du compteur) *").fill("250");
  // Lot E : la prévision se lit avant d'enregistrer (relevé à 100, 2 000 h par an, appel à 250).
  await expect(d.getByTestId("eam-plan-forecast")).toContainText("250 h");
  await expect(d.getByTestId("eam-plan-forecast-now")).toHaveText("Aucun ordre à créer tout de suite.");
  await d.getByRole("button", { name: "Enregistrer et programmer" }).click();
  await expect(d).toBeHidden();
  const plan = await codeAttribue(page, `Vidange 250 h ${RUN}`, /PM-\d+/);
  // Ligne du tableau des plans (l’échéancier répète le code du plan).
  const lignePlan = page.locator("tr").filter({ hasText: plan }).filter({ hasText: "Actif" });
  await expect(lignePlan).toContainText("250 unités du compteur");
  await rubrique("Points de mesure");
  await releve(page, compteur, "260");
  await expect(toast(page, /1 ordre\(s\) préventif\(s\) créé\(s\)/)).toBeVisible();
  await rubrique("Plans et stratégies");
  await expect(lignePlan).toContainText(/Appelé · OTM-/);
  // Détail du plan (V436) : historique, échéance suivante calculée par le moteur, modification qui garde l'historique.
  await page.getByRole("button", { name: `Ouvrir le plan ${plan}` }).click();
  const detail = page.getByTestId("eam-plan-panel");
  await expect(detail.getByTestId("eam-plan-history").getByRole("link", { name: /^OTM-/ })).toHaveCount(1);
  await detail.getByRole("button", { name: "Modifier le plan" }).click();
  d = page.getByRole("dialog", { name: `Modifier le plan ${plan}` });
  await d.getByLabel("Nom *").fill(`Vidange 250 heures ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(detail.getByRole("heading", { name: new RegExp(`Vidange 250 heures ${RUN}`) })).toBeVisible();
  await expect(detail.getByTestId("eam-plan-history").getByRole("link", { name: /^OTM-/ })).toHaveCount(1);
  await detail.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(detail).toBeHidden();

  obs.etape("seuil franchi : alerte convertie en notification");
  await rubrique("Points de mesure");
  await page.getByRole("button", { name: "Nouveau point" }).click();
  d = page.getByRole("dialog");
  await choisir(d.getByLabel("Équipement"), equipement);
  await d.getByLabel("Libellé *").fill(chaleur);
  await d.getByLabel("Unité *").fill("°C");
  await d.getByLabel("Seuil haut").fill("80");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const sonde = await codeAttribue(page, chaleur, /PTM-\d+/);
  await releve(page, sonde, "95");
  await expect(toast(page, "Seuil franchi")).toBeVisible();
  // Le nombre d'alertes à traiter reste lisible sur l'onglet.
  await expect(page.getByTestId("eam-preventive-alerts-tab")).toContainText(/Alertes \(\d+\)/);
  await rubrique(/^Alertes/);
  const alerte = page.locator("tr").filter({ hasText: sonde }).filter({ hasText: "Ouverte" });
  await alerte.getByRole("button", { name: "Traiter" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Commentaire").fill(`Contrôler le roulement ${RUN}`);
  await d.getByRole("button", { name: "Valider" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: sonde }).filter({ hasText: "Convertie en notification" })).toBeVisible();

  obs.etape("motif de report puis report de l'ordre préventif");
  const motif = `Pièce attendue ${RUN}`;
  await page.goto("/maintenance/settings");
  await page.getByLabel("Type", { exact: true }).selectOption("postponement_reason");
  await page.getByLabel("Code", { exact: true }).fill(`RP${RUN}`.slice(0, 30));
  await page.getByLabel("Libellé", { exact: true }).fill(motif);
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(toast(page, "Référence ajoutée")).toHaveCount(1);
  const ajouterReference = async (kind: string, code: string, libelle: string) => {
    await page.getByLabel("Type", { exact: true }).selectOption(kind);
    await page.getByLabel("Code", { exact: true }).fill(code.slice(0, 30));
    await page.getByLabel("Libellé", { exact: true }).fill(libelle);
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.locator("tr").filter({ hasText: libelle })).toBeVisible();
  };
  const dommage = `Usure ${RUN}`, partie = `Roulement ${RUN}`;
  await ajouterReference("damage", `DM${RUN}`, dommage);
  await ajouterReference("object_part", `OP${RUN}`, partie);

  obs.etape("paramètres du préventif");
  await page.getByRole("tab", { name: "Exécution, préventif et comptabilisation" }).click();
  await page.getByLabel("Tolérance du préventif (jours)").fill("2");
  await page.getByLabel("Horizon d'appel par défaut (jours)").fill("21");
  await page.getByRole("button", { name: "Enregistrer le préventif et la comptabilisation" }).click();
  await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Tolérance du préventif (jours)")).toHaveValue("2");

  obs.etape("qualification de la défaillance (arrêt de 2 h)");
  await page.goto("/maintenance/transactions?tab=notifications");
  const avis = page.locator("tr").filter({ hasText: equipement }).first();
  await avis.getByRole("button", { name: "Défaillance" }).click();
  d = page.getByRole("dialog");
  await choisir(d.getByLabel("Dommage"), dommage);
  await choisir(d.getByLabel("Partie de l'équipement"), partie);
  await d.getByLabel("L'équipement est tombé en panne (arrêt)").click();
  const local = (ms: number) => { const x = new Date(Date.now() - ms); x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
    return x.toISOString().slice(0, 16); };
  await d.getByLabel("Début de l'arrêt *").fill(local(3 * 3_600_000));
  await d.getByLabel("Remise en service").fill(local(3_600_000));
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Défaillance qualifiée")).toBeVisible();
  await expect(avis).toContainText("Panne");

  await page.goto("/maintenance/transactions?tab=planning&view=orders");
  await chercherOrdreOuvert(page, `Vidange 250 h ${RUN}`);
  // L'ordre préventif arrive daté de son échéance : le reporter exige un motif.
  const ordre = page.getByRole("tabpanel", { name: "Planification" }).locator("tr").filter({ hasText: `Vidange 250 h ${RUN}` });
  await expect(ordre).toContainText(/OTM-\d{4}-\d{4}/);
  await ordre.getByRole("button", { name: "Planifier" }).click();
  d = page.getByRole("dialog");
  const debut = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
  await d.getByLabel("Début *").fill(debut);
  await d.getByLabel("Fin").fill(debut);
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await choisir(d.getByLabel("Motif de report *"), motif);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Ordre planifié")).toBeVisible();
  await expect(page.getByTestId("eam-planning-conflicts")).toBeVisible();

  obs.etape("indicateurs, coûts et fiabilité");
  // R5 : un rapport par onglet, la période et les indicateurs au-dessus.
  await page.goto("/maintenance/reporting?tab=reliability");
  await expect(page.getByTestId("eam-kpis")).toContainText("Carnet d'ordres");
  await expect(page.locator("tr").filter({ hasText: equipement })).toBeVisible();
  await expect(page.getByText("Pareto des défaillances", { exact: true })).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: dommage })).toBeVisible();
  await page.getByRole("tab", { name: "Conduite du travail" }).click();
  // Lot E1 : tendances calculées par la base (12 mois), carnet dessiné, tableau des données ouvert.
  const tendances = page.getByTestId("eam-trends-work");
  await expect(tendances.getByTestId("eam-trend-backlog").locator(".recharts-surface")).toBeVisible({ timeout: 30_000 });
  await tendances.getByText("Voir les données").click();
  await expect(tendances.getByRole("table", { name: "Tendances" }).locator("tbody tr")).toHaveCount(12);
  await page.goto("/maintenance");
  await expect(page.getByTestId("eam-trends-dashboard").getByTestId("eam-trend-backlog").locator(".recharts-surface")).toBeVisible({ timeout: 30_000 });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
