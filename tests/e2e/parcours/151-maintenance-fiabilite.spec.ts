import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement } from "./maintenance-outils";

/*
 * Lot H (V487) : la criticité vient des conséquences, la pièce de l'équipement critique est proposée puis marquée,
 * la panne porte son mode de détection, et les rapports montrent coût sur valeur, arrêts et objectif de la société.
 * Règles, droits et calculs : MaintenanceLotHIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text }).last();

test("maintenance : criticité évaluée, pièce critique, détection, objectifs et graphes", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const equipement = `Broyeur secondaire ${RUN}`, code = `VIB-${RUN}`.toUpperCase().slice(0, 30), panne = `Vibration du palier ${RUN}`;

  obs.etape("équipement décrit, avec une pièce");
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
  const ligne = page.locator("tr").filter({ hasText: equipement });
  await ligne.getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await ligne.getByRole("button", { name: "Fiche" }).click();
  const fiche = page.getByTestId("eam-equipment-sheet");
  await fiche.getByRole("button", { name: "Modifier la nomenclature" }).click();
  d = page.getByRole("dialog").filter({ hasText: "Nomenclature" }).last();
  await d.getByRole("button", { name: "Ajouter une pièce" }).click();
  await d.getByLabel("Pièce 1 *").selectOption({ index: 1 });
  const piece = (await d.getByLabel("Pièce 1 *").locator("option:checked").innerText()).split(" — ")[0];
  await d.getByLabel("Quantité").fill("1");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Nomenclature enregistrée")).toBeVisible();

  obs.etape("criticité évaluée et valeur de remplacement");
  const zone = page.locator("#eam-sheet-criticality");
  await zone.getByRole("button", { name: "Évaluer la criticité" }).click();
  d = page.getByRole("dialog");
  for (const champ of await d.locator("select[id^='eam-assess-']").all()) await champ.selectOption("low");
  await d.locator("#eam-assess-production").selectOption("high");
  await expect(d.getByRole("status")).toHaveText("Criticité obtenue : A · Élevée");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Criticité évaluée")).toBeVisible();
  await expect(zone).toContainText("Criticité : A · Élevée");
  await zone.getByRole("button", { name: "Valeur de remplacement" }).click();
  d = page.getByRole("dialog");
  await d.locator("#eam-replacement-value").fill("45000000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(zone).toContainText(/45.000.000/);

  obs.etape("la pièce de l'équipement critique se marque avec un motif");
  await page.goto("/maintenance/master-data?tab=critical-parts");
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 });
  // La recherche n'existe qu'au-delà d'une page.
  const recherche = page.getByTestId("eam-paged-search").locator("input");
  if (await recherche.count()) await recherche.fill(piece);
  const lignePiece = page.locator("tbody tr").filter({ hasText: piece }).first();
  await expect(lignePiece).toBeVisible({ timeout: 30_000 });
  // Un parcours précédent a pu la marquer : on repart d'une pièce à examiner.
  if (await lignePiece.getByRole("button", { name: "Retirer" }).count()) {
    await lignePiece.getByRole("button", { name: "Retirer" }).click();
    await expect(lignePiece).toContainText("À examiner");
  }
  await lignePiece.getByRole("button", { name: "Marquer critique" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Motif").fill("Seul fournisseur, délai de trois mois");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(lignePiece).toContainText("Seul fournisseur, délai de trois mois");

  obs.etape("mode de détection et objectif de la société");
  await page.goto("/maintenance/settings");
  await page.locator("#eam-ref-kind").selectOption("detection");
  await page.locator("#eam-ref-code").fill(code);
  await page.locator("#eam-ref-label").fill(`Ronde vibratoire ${RUN}`);
  await page.locator("div:has(> div > #eam-ref-code) > button").click();
  await expect(page.locator("#eam-ref-code")).toHaveValue("");
  await page.goto("/maintenance/settings?tab=reliability");
  const cible = page.locator("#eam-target-availability");
  await expect(cible).toBeVisible({ timeout: 30_000 });
  const objectif = (await cible.inputValue()) === "95" ? "96" : "95";
  await cible.fill(objectif);
  await page.getByTestId("eam-targets-settings").getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Paramètres enregistrés")).toBeVisible();

  obs.etape("panne avec son mode de détection");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
  d = page.getByRole("dialog");
  const liste = d.locator("#eam-notify-equipment");
  await liste.selectOption({ label: await liste.locator("option", { hasText: equipement }).innerText() });
  await d.locator("#eam-notify-title").fill(panne);
  await d.getByRole("button", { name: "Déclarer", exact: true }).click();
  await expect(d).toBeHidden();
  await page.locator("#eam-notifications-search").fill(panne);
  await page.locator("tbody tr").filter({ hasText: panne }).locator("[data-testid^='eam-notification-open-']").click();
  const avis = page.getByTestId("eam-notification-sheet");
  await avis.getByRole("button", { name: "Modifier", exact: true }).click();
  const detection = page.locator("#eam-edit-notice-detection");
  await detection.selectOption({ label: await detection.locator("option", { hasText: `Ronde vibratoire ${RUN}` }).innerText() });
  await page.getByRole("dialog").last().getByRole("button", { name: "Enregistrer" }).click();
  await expect(avis).toContainText(`Ronde vibratoire ${RUN}`);

  obs.etape("rapports : coût sur valeur, objectif et graphes par sujet");
  await page.goto("/maintenance/reporting");
  await expect(page.getByTestId("eam-cost-ratio")).toContainText(/ont une valeur/, { timeout: 30_000 });
  await page.getByRole("tab", { name: "Conduite du travail" }).click();
  await expect(page.getByTestId("eam-trends-work")).toBeVisible();
  await page.getByRole("tab", { name: "Fiabilité" }).click();
  await expect(page.getByTestId("eam-trends-reliability")).toBeVisible();
  await expect(page.getByTestId("eam-risk-matrix")).toContainText("Élevée");
  await expect(page.getByText(`Objectif ${objectif} %`).first()).toBeVisible();
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
