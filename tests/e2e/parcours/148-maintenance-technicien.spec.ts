import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * Gestion des travaux, lot WM-3 (V468) : le technicien trouve son opération dans « Mes travaux », la démarre, la termine
 * (début gardé, durée saisie), et la clôture technique lui est proposée dès la dernière opération terminée.
 * Le parcours remet la séparation des tâches comme il l'a trouvée, même en cas d'échec.
 * Règles de durée, travail restant, contrôles de clôture et dommage d'une panne : MaintenanceTechnicienIT.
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

test("maintenance : Mes travaux, démarrer, terminer, clôture technique proposée", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Pompe WM3 ${RUN}`, objet = `Garniture usée ${RUN}`;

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

  const sod = await separationDesTaches(page, false);
  try {
    obs.etape("avis, ordre, opération affectée à soi, libération");
    await page.goto("/maintenance/transactions?tab=notifications");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    d = page.getByRole("dialog");
    await d.locator("#eam-notify-equipment").selectOption({ label: await d.locator("#eam-notify-equipment option", { hasText: equipement }).innerText() });
    await d.locator("#eam-notify-title").fill(objet);
    await d.getByRole("button", { name: "Déclarer", exact: true }).click();
    await expect(d).toBeHidden();
    await page.locator("#eam-notifications-search").fill(objet);
    await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).press("Enter");
    await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
    await page.locator("tr").filter({ hasText: objet }).click();
    await actionOrdre(page, "Modifier");
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Ajouter une opération" }).click();
    await d.getByLabel("Opération 1").fill("Remplacer la garniture");
    await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
    const personne = d.getByLabel("Personne (op. 1)");
    await personne.selectOption({ label: await personne.locator("option", { hasText: "(Moi)" }).innerText() });
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await actionOrdre(page, "Libérer");
    await expect(page.locator("p").getByText("Libéré", { exact: true })).toBeVisible();

    obs.etape("Mes travaux : démarrer");
    await page.goto("/maintenance/transactions?tab=my-work");
    const carte = page.getByTestId("eam-my-work-item").filter({ hasText: objet });
    await expect(carte).toBeVisible({ timeout: 30_000 });
    await expect(carte.getByTestId("eam-my-work-facts")).toContainText(/Avis AVM-\d{4}-\d{4}/);
    await carte.getByRole("button", { name: "Démarrer", exact: true }).click();
    await expect(toast(page, "Opération démarrée").first()).toBeVisible();
    await expect(carte.getByTestId("eam-my-work-facts")).toContainText("Démarrée le");

    obs.etape("Mes travaux : terminer, la clôture est proposée");
    await carte.getByRole("button", { name: "Terminer", exact: true }).click();
    d = page.getByRole("dialog");
    await expect(d.getByLabel("Début des travaux")).not.toHaveValue("");
    await d.locator("#eam-my-hours").fill("1,5");
    await d.getByRole("button", { name: "Enregistrer", exact: true }).click();
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("sont terminées");
    await question.getByRole("button").last().click();
    await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");

    obs.etape("clôture technique depuis l'ordre ouvert");
    await actionOrdre(page, "Clôture technique");
    d = page.getByRole("dialog");
    await d.locator("#eam-close-notes").fill("Garniture remplacée, essai conforme");
    await d.locator("#eam-close-condition").selectOption({ index: 1 });
    await d.getByRole("button", { name: "Clôturer", exact: true }).click();
    await expect(d).toBeHidden();
    await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();
    await page.goto("/maintenance/transactions?tab=my-work");
    await expect(page.getByTestId("eam-my-work")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("eam-my-work-item").filter({ hasText: objet })).toHaveCount(0);
  } finally {
    await separationDesTaches(page, sod);
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
