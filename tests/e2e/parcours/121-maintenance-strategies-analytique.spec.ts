import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, SUR_SITE, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance V232 / V234 (module « en développement ») : stratégie préventive à deux packages, plan qui la cite (cycles
 * copiés), puis section analytique imputée à un ordre et relue à la réouverture.
 * Parcours sur site seulement (V232–V234 ne sont pas déployées dans le nuage).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.skip(!SUR_SITE, "V232–V234 ne sont pas déployées dans le nuage : parcours sur site seulement");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const AXE = "E2EMNT";
const SECTION = "ATEL";

/** Axe et section analytiques de la société de test, créés au premier passage. */
async function assurerSection(page: Page) {
  await page.goto("/settings?tab=analytics");
  await expect(page.getByTestId("analytics-panel")).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (!(await page.getByTestId(`axis-tab-${AXE}`).count())) {
    await page.locator("#new-axis-code").fill(AXE);
    await page.locator("#new-axis-name").fill("E2E Maintenance");
    await page.getByTestId("btn-create-axis").click();
    await expect(page.getByTestId(`axis-tab-${AXE}`)).toBeVisible();
  }
  await page.getByTestId(`axis-tab-${AXE}`).click();
  const detail = page.getByTestId(`axis-detail-${AXE}`);
  await expect(detail).toBeVisible();
  if (!(await detail.getByTestId(`value-row-${SECTION}`).count())) {
    await detail.locator("#new-value-code").fill(SECTION);
    await detail.locator("#new-value-name").fill("Atelier central");
    await detail.getByTestId("btn-create-value").click();
    await expect(detail.getByTestId(`value-row-${SECTION}`)).toBeVisible();
  }
}

test("maintenance : stratégie préventive et section analytique d'un ordre", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const strategie = `ST${suffixe}`, plan = `PS${suffixe}`;
  const equipement = `Chaudière vapeur ${RUN}`, objet = `Ramonage chaudière ${RUN}`;

  obs.etape("équipement décrit");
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
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("stratégie à deux packages et plan qui la cite");
  await page.goto("/maintenance/transactions?tab=preventive");
  await page.getByRole("button", { name: "Nouvelle stratégie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code *").fill(strategie);
  await d.getByLabel("Nom *").fill(`Chaudières ${suffixe}`);
  await d.getByLabel("Package 1 *").fill("A");
  await d.locator("#eam-pkg-label-0").fill("Inspection");
  await d.locator("#eam-pkg-interval-0").fill("3");
  await d.getByRole("button", { name: "Ajouter un package" }).click();
  await d.getByLabel("Package 2 *").fill("B");
  await d.locator("#eam-pkg-label-1").fill("Révision");
  await d.locator("#eam-pkg-interval-1").fill("12");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Stratégie enregistrée")).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: strategie })).toContainText("A Inspection : 3 mois ; B Révision : 12 mois");

  await page.getByRole("button", { name: "Nouveau plan" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement").selectOption({ label: await d.getByLabel("Équipement").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Code").fill(plan);
  await d.getByLabel("Nom").fill(`Entretien chaudière ${suffixe}`);
  await d.getByLabel("Stratégie").selectOption({ label: `${strategie} — Chaudières ${suffixe}` });
  await expect(d).toContainText("Inspection tous les 3 mois ; Révision tous les 12 mois");
  await expect(d.getByLabel("Intervalle")).toHaveCount(0);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: plan }).filter({ hasText: "Actif" })).toContainText("3 mois + 12 mois");

  obs.etape("section analytique d'un ordre");
  await assurerSection(page);
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  const ligneOrdre = page.locator("tr").filter({ hasText: objet });
  await expect(ligneOrdre).toContainText(/OTM-\d{4}-\d{4}/);
  await ligneOrdre.click();
  await page.getByRole("button", { name: "Section analytique" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Section analytique").selectOption({ label: `${AXE} / ${SECTION} — Atelier central` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Section analytique enregistrée")).toBeVisible();
  await expect(page.getByText(`section ${SECTION}`)).toBeVisible();
  await page.getByRole("button", { name: "Section analytique" }).click();
  await expect(page.getByRole("dialog").getByLabel("Section analytique")).toHaveValue(/.+/);
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
