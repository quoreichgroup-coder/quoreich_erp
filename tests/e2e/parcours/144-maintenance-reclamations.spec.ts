import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement, ongletOrdre } from "./maintenance-outils";

/*
 * Maintenance après MVP, lot E3b (V461) : réclamation de garantie auprès du fournisseur. L'ordre d'un équipement sous
 * garantie apparaît dans « Ordres sous garantie sans réclamation » ; la réclamation se crée depuis l'ordre, ses lignes se
 * modifient en brouillon, puis elle est envoyée, acceptée en partie et soldée par un avoir. Aucune écriture comptable.
 * Le parcours remet la séparation des tâches comme il l'a trouvée.
 * Lignes proposées depuis les coûts réels, délai, deuxième personne, droits et isolation : MaintenanceReclamationsIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Séparation des tâches à la libération ; rend l'état trouvé. */
async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible({ timeout: 30_000 });
  const avant = (await sod.getAttribute("aria-checked")) === "true";
  if (avant !== active) {
    await sod.click();
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(toast(page, "Paramètres enregistrés").first()).toBeVisible();
  }
  return avant;
}

test("maintenance : réclamation de garantie, du brouillon au solde", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Pompe garantie ${RUN}`, garant = `Garant ${RUN}`, objet = `Palier grippé ${RUN}`;
  const fin = new Date(); fin.setDate(fin.getDate() + 200);

  obs.etape("équipement et garantie");
  await page.goto("/");
  await verifierSocieteE2E(page);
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
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data?tab=warranties");
  await page.getByTestId("eam-warranties").getByRole("button", { name: "Nouvelle garantie" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Type *").selectOption({ label: "Constructeur" });
  await d.getByLabel("Nom du constructeur *").fill(garant);
  await d.getByLabel("Fin *").fill(iso(fin));
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Garantie enregistrée")).toBeVisible();

  obs.etape("anomalie, ordre préparé");
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("tr").filter({ hasText: objet }).click();
  // Un ordre en préparation ne se réclame pas encore.
  await expect(page.getByTestId("eam-claim-new")).toHaveCount(0);
  await actionOrdre(page, "Modifier");
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une opération" }).click();
  await d.getByLabel("Opération 1").fill("Remplacer le palier");
  await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  const sod = await separationDesTaches(page, false);
  try {
    obs.etape("libération");
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: objet }).click();
    await actionOrdre(page, "Libérer");
    // Si la société exige un motif pour libérer un ordre sous garantie, il est saisi ici.
    const motif = page.getByRole("dialog").getByLabel("Motif *");
    await expect(toast(page, "Ordre libéré").or(motif).first()).toBeVisible();
    if (await motif.count()) {
      await motif.fill(`Arrêt de production ${RUN}`);
      await page.getByRole("dialog").getByRole("button", { name: "Confirmer" }).click();
      await expect(toast(page, "Ordre libéré")).toBeVisible();
    }
  } finally {
    await separationDesTaches(page, sod);
  }

  obs.etape("l'ordre figure parmi les ordres sous garantie sans réclamation");
  await page.goto("/maintenance/transactions?tab=claims");
  const oublis = page.getByTestId("eam-claims-unclaimed");
  await expect(oublis.getByRole("table")).toBeVisible({ timeout: 30_000 });
  const rechercheOublis = oublis.getByLabel("Rechercher dans le tableau");
  if (await rechercheOublis.count()) await rechercheOublis.fill(equipement);
  await expect(oublis.locator("tr").filter({ hasText: objet })).toContainText(garant);

  obs.etape("réclamation créée depuis l'ordre");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("tr").filter({ hasText: objet }).click();
  await ongletOrdre(page, "Coûts et prestations");
  await page.getByTestId("eam-claim-new").click();
  d = page.getByRole("dialog");
  await expect(d).toContainText(garant);
  await d.getByLabel("Note").fill(`Palier remplacé sous garantie ${RUN}`);
  await d.getByRole("button", { name: "Créer la réclamation" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Réclamation créée en brouillon")).toBeVisible();
  const fiche = page.getByTestId("eam-claim-detail");
  await expect(fiche).toContainText(/RG-\d{4}-\d{4}/);
  await expect(fiche).toContainText("Brouillon");
  // Une seule réclamation ouverte par ordre et par garantie : le bouton reste, la création serait refusée à la proposition.
  const numero = (await fiche.getByRole("heading").innerText()).match(/RG-\d{4}-\d{4}/)![0];

  obs.etape("lignes du brouillon : le déplacement facturé par le garant");
  await fiche.getByRole("button", { name: "Modifier" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une ligne" }).click();
  const n = await d.getByLabel("Désignation").count();
  await d.getByLabel("Désignation").nth(n - 1).fill(`Déplacement ${RUN}`);
  await d.getByLabel("Demandé").nth(n - 1).fill("50 000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Réclamation enregistrée")).toBeVisible();
  await expect(fiche).toContainText(`Déplacement ${RUN}`);

  obs.etape("envoi au fournisseur");
  await fiche.getByRole("button", { name: "Envoyer au fournisseur" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Référence chez le fournisseur").fill(`SAV-${RUN}`);
  await d.getByRole("button", { name: "Envoyer au fournisseur" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Réclamation envoyée")).toBeVisible();
  await expect(fiche).toContainText("Envoyée");
  await expect(fiche.getByRole("button", { name: "Modifier" })).toHaveCount(0);

  obs.etape("décision : acceptée en partie");
  await fiche.getByRole("button", { name: "Enregistrer la décision" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel(new RegExp(`Accordé pour « Déplacement ${RUN} »`)).fill("30 000");
  await d.getByLabel("Commentaire du fournisseur").fill("Forfait de déplacement plafonné");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Décision enregistrée")).toBeVisible();
  await expect(fiche).toContainText("Acceptée en partie");
  await expect(fiche.getByTestId("eam-claim-granted")).toContainText(/30\s000/);

  obs.etape("solde par un avoir du fournisseur");
  await fiche.getByRole("button", { name: "Solder" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Référence de l'avoir ou du paiement *").fill(`AVF-${RUN}`);
  await d.getByRole("button", { name: "Solder" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Réclamation soldée")).toBeVisible();
  await expect(fiche).toContainText("Soldée");
  await expect(fiche).toContainText(`AVF-${RUN}`);
  await expect(fiche.getByRole("button", { name: "Annuler la réclamation" })).toHaveCount(0);

  obs.etape("onglet Réclamations : soldée, et l'ordre a quitté la liste des oublis");
  await page.goto("/maintenance/transactions?tab=claims");
  const zone = page.getByTestId("eam-claims");
  await zone.getByLabel("Afficher").selectOption("settled", { timeout: 30_000 });
  const recherche = zone.getByLabel("Rechercher dans le tableau");
  if (await recherche.count()) await recherche.fill(numero);
  await expect(zone.locator("tr").filter({ hasText: numero })).toContainText(garant);
  const encore = page.getByTestId("eam-claims-unclaimed").getByLabel("Rechercher dans le tableau");
  if (await encore.count()) await encore.fill(equipement);
  await expect(page.getByTestId("eam-claims-unclaimed").locator("tr").filter({ hasText: objet })).toHaveCount(0);

  obs.etape("fiche de l'équipement : rappel de la réclamation");
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: /Fiche|Ouvrir/ }).first().click();
  await expect(page.getByTestId("eam-equipment-claims")).toContainText(numero, { timeout: 30_000 });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
