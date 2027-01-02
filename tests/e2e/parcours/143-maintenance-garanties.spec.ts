import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * Maintenance après MVP, lot E3a (V460) : garantie reçue pour un équipement, bandeau « sous garantie » à la déclaration
 * d'une anomalie et sur l'ordre, motif exigé à la libération quand la société le choisit, rapport des garanties
 * arrivant à terme. Le parcours remet les paramètres de la société comme il les a trouvés, même en cas d'échec :
 * un motif resté exigé ferait échouer la libération des autres parcours.
 * Garantie au compteur, chevauchement, droits et isolation : MaintenanceGarantiesIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Règle le contrôle de garantie et rend l'état trouvé, pour le remettre à la fin. */
async function reglerGaranties(page: Page, controle: string, jours: string) {
  await page.goto("/maintenance/settings?tab=warranties");
  const carte = page.getByTestId("eam-warranty-settings");
  const choix = carte.getByLabel("Contrôle de garantie"), delai = carte.getByLabel("Alerte avant la fin de garantie (jours)");
  await expect(choix).toBeVisible({ timeout: 30_000 });
  const avant = { controle: await choix.inputValue(), jours: await delai.inputValue() };
  if (avant.controle !== controle || avant.jours !== jours) {
    await choix.selectOption(controle);
    await delai.fill(jours);
    await carte.getByRole("button", { name: "Enregistrer le contrôle de garantie" }).click();
    await expect(toast(page, "Paramètres enregistrés").first()).toBeVisible();
    await expect(carte.getByRole("button", { name: "Enregistrer le contrôle de garantie" })).toBeDisabled();
  }
  return avant;
}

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

test("maintenance : garantie d'un équipement, bandeau et motif à la libération", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Compresseur garanti ${RUN}`, garant = `Constructeur ${RUN}`, objet = `Fuite sous garantie ${RUN}`;
  const motif = `Arrêt de production, garant à trois jours ${RUN}`;
  const fin = new Date(); fin.setDate(fin.getDate() + 60);

  obs.etape("équipement du parcours");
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

  obs.etape("garantie du constructeur, sans fiche fournisseur");
  await page.goto("/maintenance/master-data?tab=warranties");
  const zone = page.getByTestId("eam-warranties");
  await zone.getByRole("button", { name: "Nouvelle garantie" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Type *").selectOption({ label: "Constructeur" });
  await expect(d.getByTestId("eam-warranty-issue")).toHaveText("Choisissez un fournisseur ou saisissez le nom du constructeur.");
  await d.getByLabel("Nom du constructeur *").fill(garant);
  await d.getByLabel("Fin *").fill(iso(fin));
  await d.getByLabel("Référence du contrat").fill(`CT-${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Garantie enregistrée")).toBeVisible();

  const etat = { controle: "warn", jours: "", sod: true };
  let regle = false;
  try {
    obs.etape("paramètres : motif exigé, alerte à 90 jours, libération par l'auteur");
    Object.assign(etat, await reglerGaranties(page, "reason", "90"));
    regle = true;
    etat.sod = await separationDesTaches(page, false);

    obs.etape("rapport des garanties arrivant à terme");
    await page.goto("/maintenance/reporting?tab=warranties");
    const rapport = page.getByTestId("eam-warranties-report");
    await expect(rapport.getByLabel("Afficher")).toHaveValue("expiring", { timeout: 30_000 });
    // La société de test accumule les garanties des parcours : la recherche n'apparaît qu'au-delà de 15 lignes.
    const recherche = rapport.getByLabel("Rechercher dans le tableau");
    if (await recherche.count()) await recherche.fill(equipement);
    const ligne = rapport.locator("tr").filter({ hasText: equipement });
    await expect(ligne).toContainText(garant);
    await expect(ligne).toContainText(/Fin dans (59|60) j/);

    obs.etape("anomalie : bandeau sous garantie, puis ordre");
    await page.goto("/maintenance/transactions");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
    await expect(d.getByTestId("eam-warranty-notice")).toContainText(garant);
    await expect(d.getByTestId("eam-warranty-notice")).toContainText("Un motif sera demandé pour libérer un ordre");
    await d.getByLabel("Objet *").fill(objet);
    await d.getByRole("button", { name: "Déclarer" }).click();
    await expect(d).toBeHidden();
    await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
    await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: objet }).click();
    await expect(page.getByTestId("eam-warranty-notice")).toContainText(garant);
    await actionOrdre(page, "Modifier");
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Ajouter une opération" }).click();
    await d.getByLabel("Opération 1").fill("Diagnostiquer la fuite");
    await d.getByLabel("Heures prévues 1", { exact: true }).fill("1");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();

    obs.etape("libération : le motif est exigé et reste sur l'ordre");
    await actionOrdre(page, "Libérer");
    d = page.getByRole("dialog");
    await expect(d).toContainText("sous garantie");
    await expect(d.getByRole("button", { name: "Confirmer" })).toBeDisabled();
    await d.getByLabel("Motif *").fill(motif);
    await d.getByRole("button", { name: "Confirmer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Ordre libéré")).toBeVisible();
    await expect(page.getByTestId("eam-warranty-reason")).toContainText(motif);
  } finally {
    if (regle) {
      await reglerGaranties(page, etat.controle, etat.jours);
      await separationDesTaches(page, etat.sod);
    }
  }

  obs.etape("fiche de l'équipement : garantie visible, puis désactivée");
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: /Fiche|Ouvrir/ }).first().click();
  const section = page.getByTestId("eam-equipment-warranties");
  await expect(section).toContainText(garant, { timeout: 30_000 });
  await expect(section).toContainText("En cours");
  await section.getByRole("button", { name: /Modifier/ }).click();
  d = page.getByRole("dialog");
  await d.getByRole("switch", { name: "Garantie active" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(section).toContainText("Désactivée");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
