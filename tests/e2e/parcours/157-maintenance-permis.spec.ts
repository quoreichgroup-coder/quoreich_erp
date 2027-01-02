import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * Permis de travail et consignation (V523), sur la vraie base : équipement qui exige un permis, départ refusé, cadenas posé et
 * vérifié, autorisation, travail, clôture refusée tant que le cadenas est posé, retrait, permis clos, ordre clôturé.
 * La règle « une autre personne autorise » est coupée le temps du parcours, puis remise. Rôles et refus : MaintenancePermisIT.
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

/** Règle « une autre personne autorise » ; allume la fonction au premier passage. */
async function autrePersonne(page: Page, exigee: boolean) {
  await page.goto("/maintenance/settings?tab=permits");
  const carte = page.getByTestId("eam-permit-settings"), allume = carte.getByRole("switch", { name: "Permis de travail et consignation" });
  await expect(allume).toBeEnabled({ timeout: 30_000 });
  if (await allume.getAttribute("aria-checked") !== "true") await allume.click();
  await expect(allume).toHaveAttribute("aria-checked", "true");
  const regle = carte.getByRole("switch", { name: /ne peut pas l'autoriser/ });
  await expect(regle).toBeEnabled();
  if ((await regle.getAttribute("aria-checked") === "true") !== exigee) await regle.click();
  await expect(regle).toHaveAttribute("aria-checked", String(exigee));
}

test("maintenance : permis de travail, consignation, travail, clôture", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Convoyeur à consigner ${RUN}`, objet = `Changer le tambour ${RUN}`;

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
  await autrePersonne(page, false);
  try {
    obs.etape("permis exigé sur l'équipement");
    await page.goto("/maintenance/master-data");
    await chercherEquipement(page, equipement);
    await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: /EQ-|Fiche/ }).first().click();
    await page.getByLabel("Permis exigé pour tout travail").selectOption({ label: "Consignation" });
    await expect(toast(page, "Exigence enregistrée").first()).toBeVisible();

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
    await d.getByLabel("Opération 1").fill("Consigner et changer le tambour");
    await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
    const personne = d.getByLabel("Personne (op. 1)");
    await personne.selectOption({ label: await personne.locator("option", { hasText: "(Moi)" }).innerText() });
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await actionOrdre(page, "Libérer");
    await expect(page.locator("p").getByText("Libéré", { exact: true })).toBeVisible();

    obs.etape("démarrer sans permis : refusé");
    const fiche = page.url();
    await expect(page.getByTestId("eam-permit-banner")).toContainText("exige un permis « Consignation »");
    await page.goto("/maintenance/transactions?tab=my-work");
    const carte = page.getByTestId("eam-my-work-item").filter({ hasText: objet });
    await expect(carte).toBeVisible({ timeout: 30_000 });
    obs.refusAttendu(/Travail interdit/);
    await carte.getByRole("button", { name: "Démarrer", exact: true }).click();
    await expect(toast(page, /Travail interdit/).first()).toBeVisible();

    obs.etape("préparer, cadenasser, vérifier, autoriser");
    await page.goto(fiche);
    await page.getByTestId("eam-permit-banner").getByRole("button").click({ timeout: 30_000 });
    await page.getByRole("button", { name: "Préparer un permis" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Dangers *").fill("Démarrage inattendu du tambour, tension 400 V");
    for (const x of await d.getByRole("checkbox").all()) await x.click();
    await d.locator("#eam-permit-point-0").fill("Disjoncteur du convoyeur");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    const permis = page.getByTestId("eam-permit");
    await expect(permis).toContainText(/PT-\d{4}-\d{4}/);
    await permis.getByRole("button", { name: /^Poser le cadenas/ }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Cadenas *").fill(`CAD-${RUN}`);
    await d.getByRole("button", { name: "Poser le cadenas" }).click();
    await expect(d).toBeHidden();
    await permis.getByRole("button", { name: /^Confirmer l'absence d'énergie/ }).click();
    await permis.getByRole("button", { name: "Autoriser", exact: true }).click();
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Autoriser" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("eam-permit-banner")).toBeHidden();
    await permis.getByTestId("eam-permit-print").getByRole("button", { name: "Exporter" }).click();
    const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-document-pdf-download").click()]);
    await pdf.saveAs(testInfo.outputPath("permis.pdf"));
    await page.goto("/maintenance/control?tab=permits");
    await expect(page.locator("tr").filter({ hasText: equipement })).toContainText("Autorisé", { timeout: 30_000 });

    obs.etape("travailler, puis clôture refusée sous cadenas");
    await page.goto(fiche);
    await actionOrdre(page, "Saisir du temps");
    d = page.getByRole("dialog");
    await d.locator("#eam-confirm-hours").fill("1,5");
    await d.locator("#eam-confirm-final").click();
    await d.getByRole("button", { name: "Enregistrer", exact: true }).click();
    // La dernière opération terminée propose la clôture technique.
    await expect(d.locator("#eam-close-notes")).toBeVisible();
    await d.locator("#eam-close-notes").fill("Tambour remplacé, essai conforme");
    await d.locator("#eam-close-condition").selectOption({ index: 1 });
    obs.refusAttendu(/retirez les cadenas/);
    await d.getByRole("button", { name: "Clôturer", exact: true }).click();
    await expect(d.getByRole("alert")).toContainText("retirez les cadenas");
    await page.reload();

    obs.etape("retirer le cadenas, clore le permis, clôturer l'ordre");
    await page.getByTestId("eam-order-sections").getByRole("tab", { name: /^Permis/ }).click({ timeout: 30_000 });
    await permis.getByRole("button", { name: /^Retirer le cadenas/ }).click();
    await expect(permis).toContainText("Retiré par");
    await permis.getByRole("button", { name: "Clore le permis" }).click();
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Clore le permis" }).click();
    await expect(d).toBeHidden();
    await actionOrdre(page, "Clôture technique");
    d = page.getByRole("dialog");
    await d.locator("#eam-close-notes").fill("Tambour remplacé, essai conforme");
    await d.locator("#eam-close-condition").selectOption({ index: 1 });
    await d.getByRole("button", { name: "Clôturer", exact: true }).click();
    await expect(d).toBeHidden();
    await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();
  } finally {
    await autrePersonne(page, true);
    await separationDesTaches(page, sod);
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
