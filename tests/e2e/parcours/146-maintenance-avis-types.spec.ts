import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * Gestion des travaux, lot WM-1 (V466) : un avis de type « Panne » déclare l'équipement à l'arrêt dès la déclaration,
 * son ordre se prépare, se libère et se confirme, et la clôture technique demande la remise en service : l'avis se clôt
 * alors avec l'ordre. Un avis réglé sur place se clôt à la main, avec son motif.
 * Le parcours remet la séparation des tâches comme il l'a trouvée, même en cas d'échec.
 * Types sur mesure, délais, droits et isolation : MaintenanceAvisTypesIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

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

test("maintenance : avis de panne, ordre, remise en service et clôture de l'avis", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Broyeur avis ${RUN}`, panne = `Moteur bloqué ${RUN}`, demande = `Resserrage ${RUN}`;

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

  obs.etape("types d'avis de la société");
  await page.goto("/maintenance/settings");
  const types = page.getByTestId("eam-notice-types").getByRole("table");
  await expect(types).toBeVisible({ timeout: 30_000 });

  obs.etape("avis de panne : équipement à l'arrêt dès la déclaration");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  const choixType = d.getByLabel("Type d’avis");
  // Une société qui n'a encore rien déclaré n'a pas de type : la première déclaration crée les trois types de départ.
  const typee = await choixType.count() > 0;
  if (typee) {
    await choixType.selectOption({ label: await choixType.locator("option", { hasText: "Panne" }).first().innerText() });
    await expect(d.getByRole("switch", { name: "L’équipement est à l’arrêt" })).toHaveAttribute("aria-checked", "true");
  }
  await d.locator("#eam-notify-equipment").selectOption({ label: await d.locator("#eam-notify-equipment option", { hasText: equipement }).innerText() });
  await d.locator("#eam-notify-title").fill(panne);
  await d.getByRole("button", { name: "Déclarer", exact: true }).click();
  await expect(d).toBeHidden();
  test.skip(!typee, "types d'avis créés par cette première déclaration : rejouer le parcours");
  const avis = page.locator("tr").filter({ hasText: panne });
  await expect(avis).toContainText(/AVM-\d{4}-\d{4}/);
  await expect(avis).toContainText("Panne");
  await expect(avis).toContainText("en cours");

  obs.etape("ordre créé depuis l'avis, préparé");
  await avis.getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  await page.locator("tr").filter({ hasText: panne }).click();
  await actionOrdre(page, "Modifier");
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une opération" }).click();
  await d.getByLabel("Opération 1").fill("Débloquer le moteur");
  await d.getByLabel("Heures prévues 1", { exact: true }).fill("1");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const ordre = page.url();

  const sod = await separationDesTaches(page, false);
  try {
    obs.etape("libération, temps et clôture technique avec remise en service");
    await page.goto(ordre);
    await actionOrdre(page, "Libérer");
    await expect(toast(page, "Ordre libéré")).toBeVisible();
    await actionOrdre(page, "Saisir du temps");
    d = page.getByRole("dialog");
    await d.getByLabel("Durée réelle (heures) *").fill("1");
    await d.getByRole("switch", { name: /Travaux terminés/ }).click();
    await d.getByRole("button", { name: "Enregistrer" }).click();
    // V468 : dernière opération terminée, la clôture technique s'ouvre seule.
    await expect(page.locator("#eam-close-notes")).toBeVisible();
    d = page.getByRole("dialog");
    // L'avis signale une panne ouverte : la clôture demande la remise en service, proposée à maintenant.
    await expect(d.getByLabel("Remise en service de l’équipement")).not.toHaveValue("", { timeout: 15_000 });
    await d.getByLabel("Compte rendu *").fill(`Moteur débloqué, essai concluant ${RUN}`);
    await d.getByLabel("État de l'équipement *").selectOption("serviceable");
    await d.getByRole("button", { name: "Clôturer" }).click();
    await expect(d).toBeHidden();
    await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();
  } finally {
    await separationDesTaches(page, sod);
  }

  obs.etape("l'avis est clos avec son ordre, la panne est terminée");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.locator("#eam-notifications-status").selectOption("closed");
  await page.locator("#eam-notifications-search").fill(panne);
  const clos = page.locator("tr").filter({ hasText: panne });
  await expect(clos).toContainText("Close", { timeout: 30_000 });
  await expect(clos).not.toContainText("en cours");

  obs.etape("demande réglée sur place : clôture à la main avec motif");
  await page.locator("#eam-notifications-status").selectOption("");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.locator("#eam-notify-equipment").selectOption({ label: await d.locator("#eam-notify-equipment option", { hasText: equipement }).innerText() });
  await d.locator("#eam-notify-title").fill(demande);
  await d.getByRole("button", { name: "Déclarer", exact: true }).click();
  await expect(d).toBeHidden();
  await page.locator("#eam-notifications-search").fill(demande);
  const ligne = page.locator("tr").filter({ hasText: demande });

  obs.etape("fiche de l'avis : historique, impression, modification avant traitement");
  await ligne.locator('[data-testid^="eam-notification-open-"]').click();
  const fiche = page.getByTestId("eam-notification-sheet");
  await fiche.getByRole("tab", { name: /^Historique/ }).click();
  await expect(fiche.getByTestId("eam-notification-history")).toContainText("Création", { timeout: 30_000 });
  await fiche.getByTestId("eam-notification-print").getByRole("button", { name: "Exporter" }).click();
    const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-document-pdf-download").click()]);
  const octets = await (await import("node:fs/promises")).readFile(await pdf.path());
  expect(octets.subarray(0, 4).toString()).toBe("%PDF");
  await fiche.getByTestId("eam-notification-sheet-actions").getByRole("button", { name: "Modifier", exact: true }).click();
  const edition = page.getByRole("dialog", { name: /Modifier l’avis/ });
  // Lot B (V469) : dates souhaitées saisies dans la même fenêtre que le reste de la fiche.
  await edition.getByLabel("Début souhaité").fill("2030-02-10");
  await edition.getByLabel("Fin souhaitée").fill("2030-02-12");
  await edition.getByLabel("Description").fill(`Précision ${RUN}`);
  await edition.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(edition).toBeHidden();
  await fiche.getByRole("tab", { name: "Avis", exact: true }).click();
  await expect(fiche).toContainText(`Précision ${RUN}`);
  await fiche.getByRole("tab", { name: /^Historique/ }).click();
  await expect(fiche.getByTestId("eam-notification-history")).toContainText("Modification");
  await fiche.getByRole("button", { name: "Fermer", exact: true }).last().click();
  await expect(fiche).toBeHidden();

  // Les messages de réussite recouvrent le bas de la liste : le bouton s'actionne au clavier.
  await ligne.getByRole("button", { name: "Clore", exact: true }).press("Enter");
  d = page.getByRole("dialog");
  await d.getByLabel("Motif *").fill(`Fait sur place ${RUN}`);
  await d.getByRole("button", { name: "Confirmer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Avis clos")).toBeVisible();
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
