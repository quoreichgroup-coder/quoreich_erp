import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

const PLANS = "/maintenance/transactions?tab=preventive";
const ecriture = (page: Page, action: string) => page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()?._action === action)
  .then((r) => r.postDataJSON()._data);
const tenue = async (page: Page, quoi: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), quoi).toBeLessThanOrEqual(1);

for (const width of [390, 1440]) test(`lot E à ${width}px : la prévision suit la saisie, puis le plan se programme`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  const prevision = d.getByTestId("eam-plan-forecast");
  await expect(prevision).toContainText("les prochains appels s’affichent ici");
  await expect(d.getByRole("button", { name: "Enregistrer et programmer" })).toBeDisabled();

  await d.getByLabel("Intervalle *").fill("1");
  await expect(d.getByTestId("eam-plan-forecast-now")).toHaveText("1 ordre(s) créé(s) dès la programmation du plan.");
  await expect(prevision.locator("tbody tr")).toHaveCount(12);
  await expect(prevision.locator("tbody tr").nth(2)).toContainText("Mensuel + Trimestriel");
  const avant = await prevision.locator("tbody tr").nth(1).innerText();
  // Le code et le nom ne sont pas nécessaires pour voir le calendrier ; l'intervalle change les dates.
  const lecture = ecriture(page, "read_plan_forecast");
  await d.getByLabel("Intervalle *").fill("2");
  expect((await lecture).cycles).toEqual([{ interval_value: 2, unit: "month" }]);
  await expect(prevision.locator("tbody tr").nth(1)).not.toHaveText(avant);
  await tenue(page, "formulaire");
  const largeur = await d.evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(largeur, "fenêtre : débordement horizontal").toBeLessThanOrEqual(1);
  if (width >= 1024) {
    const [champ, liste] = [await d.getByLabel("Nom *").boundingBox(), await prevision.boundingBox()];
    expect(liste!.x, "prévision à côté du formulaire").toBeGreaterThan(champ!.x + champ!.width);
  }

  await d.getByLabel("Nom *").fill("Graissage");
  const envoi = ecriture(page, "save_plan");
  await d.getByRole("button", { name: "Enregistrer sans programmer" }).click();
  expect(await envoi).toMatchObject({ name: "Graissage", status: "inactive" });
  await expect(d).toBeHidden();
});

test("lot E : enregistrer et programmer appelle le seul plan créé", async ({ page }) => {
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill("Graissage");
  await d.getByLabel("Intervalle *").fill("1");
  const [plan, lancement] = [ecriture(page, "save_plan"), ecriture(page, "run_scheduling")];
  await d.getByRole("button", { name: "Enregistrer et programmer" }).click();
  expect(await plan).toMatchObject({ status: "active" });
  expect((await lancement).plan_id).toBeTruthy();
});

test("lot E : actions groupées sur les plans, prévision dans la fiche", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByLabel("Sélectionner le plan PL-1").check();
  await page.getByLabel("Sélectionner le plan PL-2").check();
  const barre = page.getByTestId("eam-plans-bulk");
  await expect(barre.getByRole("button", { name: "Réactiver" })).toHaveCount(0);
  const envoi = ecriture(page, "save_plan");
  await barre.getByRole("button", { name: "Suspendre (2)" }).click();
  expect(await envoi).toMatchObject({ id: "p1", status: "inactive", expected_version: 1 });
  await expect(barre).toHaveCount(0);

  await page.getByLabel("Sélectionner le plan PL-1").check();
  const telechargement = page.waitForEvent("download");
  await page.getByTestId("eam-plans-export").getByRole("button", { name: "Exporter les lignes cochées (1)" }).click();
  expect((await telechargement).suggestedFilename()).toContain("plans-de-maintenance");

  await page.getByRole("button", { name: "Ouvrir le plan PL-0" }).click();
  await expect(page.getByTestId("eam-plan-panel").getByTestId("eam-plan-forecast").locator("tbody tr")).toHaveCount(12);
});

for (const width of [390, 1440]) test(`V509 à ${width}px : avance en part du cycle, avance trop longue signalée, attente de l'ordre précédent`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill("Graissage hebdomadaire");
  await d.getByLabel("Intervalle *").fill("1");
  await d.locator("#eam-plan-lead").selectOption("own");
  await expect(d.getByRole("button", { name: "Enregistrer et programmer" })).toBeDisabled();
  await d.getByLabel("Appel en avance, en jours *").fill("45");
  await expect(d.getByTestId("eam-plan-lead-capped")).toContainText("au plus tôt à l'échéance précédente");
  await expect(d.getByTestId("eam-plan-forecast")).toContainText("pour préparer");

  await d.locator("#eam-plan-lead").selectOption("percent");
  await expect(d.getByTestId("eam-plan-lead-capped")).toHaveCount(0);
  await expect(d.locator("#eam-plan-percent")).toHaveValue("80");
  await d.locator("#eam-plan-percent").fill("120");
  await expect(d.getByRole("button", { name: "Enregistrer et programmer" })).toBeDisabled();
  await d.locator("#eam-plan-percent").fill("75");
  await d.getByLabel("Attendre que l'ordre précédent soit fait").click();
  await tenue(page, "formulaire");
  const envoi = ecriture(page, "save_plan");
  await d.getByRole("button", { name: "Enregistrer sans programmer" }).click();
  expect(await envoi).toMatchObject({ call_horizon_pct: 75, call_horizon_days: null, wait_previous: true });
});

for (const width of [390, 1440]) test(`V520 à ${width}px : échéance un jour non travaillé, le jour des travaux suit le choix`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill("Graissage");
  await d.getByLabel("Intervalle *").fill("1");
  const premier = d.getByTestId("eam-plan-forecast").locator("tbody tr").first();
  await expect(premier).toContainText("5 jour(s) pour préparer");
  await expect(premier).not.toContainText("travaux prévus le");
  const choix = d.getByLabel("Échéance un jour non travaillé");
  await expect(choix).toHaveValue("keep");
  await choix.selectOption("before");
  await expect(premier).toContainText("travaux prévus le");
  await expect(premier).toContainText("4 jour(s) pour préparer");
  await choix.selectOption("after");
  await expect(premier).toContainText("6 jour(s) pour préparer");
  await expect(d).toContainText("Seul le jour des travaux bouge");
  await tenue(page, "formulaire");
  const envoi = ecriture(page, "save_plan");
  await d.getByRole("button", { name: "Enregistrer sans programmer" }).click();
  expect(await envoi).toMatchObject({ non_working_day: "after" });
});

for (const width of [390, 1440]) test(`V521 à ${width}px : regrouper les échéances proches`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(PLANS);
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill("Graissage");
  await d.getByLabel("Intervalle *").fill("1");
  const champ = d.getByLabel("Regrouper les échéances proches (jours)");
  await expect(champ).toHaveCount(0);
  await d.getByRole("button", { name: "Ajouter un cycle" }).click();
  await d.locator("#eam-plan-interval-1").fill("3");
  await expect(champ).toHaveValue("0");
  await champ.fill("28");
  await expect(d.getByTestId("eam-plan-group-help")).toContainText("Entre 0 et 27 jour(s)");
  await expect(d.getByRole("button", { name: "Enregistrer sans programmer" })).toBeDisabled();
  await champ.fill("3");
  await expect(d.getByTestId("eam-plan-forecast")).toContainText("Trimestriel : échéance du");
  await tenue(page, "formulaire");
  const attente = d.locator("#eam-plan-wait");
  await attente.click();
  await expect(champ).toBeDisabled();
  await expect(d.getByTestId("eam-plan-group-help")).toContainText("attend l'ordre précédent");
  await attente.click();
  const envoi = ecriture(page, "save_plan");
  await d.getByRole("button", { name: "Enregistrer sans programmer" }).click();
  expect(await envoi).toMatchObject({ group_days: 3, wait_previous: false });
});
