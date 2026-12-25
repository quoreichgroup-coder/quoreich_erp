import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance après MVP, lot E6 (V443) : cycle de rotation 14/14, équipe d'un poste de travail, calendrier de l'équipe.
 * Une équipe active remplace l'ancienne règle de capacité (effectif × heures) par la somme des heures de ses membres :
 * sans membre, la capacité du poste est nulle. Poste créé pour le parcours, pour ne pas changer la capacité des autres.
 * La société de test n'a pas de salarié : congé et avertissement d'affectation sont couverts par MaintenanceEquipesIT et
 * la spec simulée « maintenance-responsive ».
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

test("maintenance : équipe et cycle de rotation, capacité du poste", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const cycle = `RO${suffixe}`, poste = `PE${suffixe}`, equipe = `EQ${suffixe}`;
  const lundi = new Date(); lundi.setDate(lundi.getDate() + ((8 - lundi.getDay()) % 7 || 7));

  obs.etape("cycle 14 jours à 12 h puis 14 jours de repos");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/settings?tab=planning");
  await expect(page.getByLabel("Retirer les jours fériés RH de la capacité des équipes")).toBeChecked({ timeout: 30_000 });
  // R5 : équipes et cycles sont un onglet des Données de base ; le lien des Paramètres y mène.
  await page.getByRole("link", { name: "Ouvrir l'onglet Équipes" }).click();
  await expect(page).toHaveURL(/\/maintenance\/master-data\?tab=crews/);
  const zone = page.getByTestId("eam-crews");
  await zone.getByRole("button", { name: "Nouveau cycle" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(cycle);
  await d.getByLabel("Nom *").fill(`Quatorze-quatorze ${suffixe}`);
  await d.getByLabel("Jours du cycle (heures par jour) *").fill("14x12, 14x0");
  await expect(d.getByText("14 j à 12 h, 14 j de repos (28 jours)")).toBeVisible();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Cycle enregistré")).toBeVisible();
  await expect(zone.getByRole("table", { name: "Cycles de rotation" }).locator("tr").filter({ hasText: cycle }))
    .toContainText("14 j à 12 h, 14 j de repos (28 jours)");

  obs.etape("poste de travail du parcours");
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(poste);
  await d.getByLabel("Nom *").fill(`Équipes ${suffixe}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: poste })).toBeVisible();

  obs.etape("capacité du poste avant l'équipe : ancienne règle");
  await page.goto("/maintenance/transactions?tab=planning");
  await page.getByLabel("Du", { exact: true }).fill(iso(lundi));
  await page.getByLabel("Fenêtre", { exact: true }).selectOption("1");
  const charge = page.getByRole("tabpanel", { name: "Planification" }).locator("tr").filter({ hasText: poste });
  await expect(charge.locator("td").nth(1)).not.toHaveText("0 h");

  obs.etape("équipe active sans membre sur ce poste");
  await page.goto("/maintenance/master-data?tab=crews");
  await zone.getByRole("button", { name: "Nouvelle équipe" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(equipe);
  await d.getByLabel("Nom *").fill(`Équipe ${suffixe}`);
  await d.getByLabel("Poste de travail").selectOption({ label: `${poste} · Équipes ${suffixe}` });
  await d.getByLabel("Cycle de rotation").selectOption({ label: `${cycle} · Quatorze-quatorze ${suffixe}` });
  await d.getByLabel("Premier jour du cycle *").fill(iso(lundi));
  await expect(d.getByText("Aucun salarié actif : créez d'abord les personnes dans la RH.")).toBeVisible();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Équipe enregistrée")).toBeVisible();
  await expect(zone.getByRole("table", { name: "Équipes" }).locator("tr").filter({ hasText: equipe })).toContainText(poste);

  obs.etape("calendrier de l'équipe");
  const calendrier = page.getByTestId("eam-crew-calendar");
  await calendrier.getByLabel("Équipe", { exact: true }).selectOption({ label: `${equipe} · Équipe ${suffixe}` });
  await expect(calendrier.getByText("Aucun membre ce mois-ci.")).toBeVisible();

  obs.etape("capacité du poste avec l'équipe : somme des membres, donc nulle");
  await page.goto("/maintenance/transactions?tab=planning");
  await page.getByLabel("Du", { exact: true }).fill(iso(lundi));
  await page.getByLabel("Fenêtre", { exact: true }).selectOption("1");
  await expect(charge.locator("td").nth(1)).toHaveText("0 h", { useInnerText: true });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
