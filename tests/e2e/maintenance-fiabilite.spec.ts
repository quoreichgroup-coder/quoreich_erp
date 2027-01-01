import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Lot H (V487) : criticité évaluée, pièces critiques, objectifs, coût sur valeur de remplacement, graphes par sujet.
const barres = (page: Page, id: string) => page.getByTestId(`eam-chart-${id}`).locator(".recharts-bar-rectangle path");
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Dernière écriture envoyée pour une action. */
const ecritures = (page: Page) => {
  const vues: { action: string; data: Record<string, unknown> }[] = [];
  page.on("request", (r) => { if (/rpc\/maintenance(\?|$)/.test(r.url())) { const b = r.postDataJSON(); vues.push({ action: b._action, data: b._data }); } });
  return (action: string) => vues.filter((v) => v.action === action).at(-1)?.data;
};
/** Le jeu simulé ne garde rien : une écriture répond comme la base, sans changer les lectures. */
const repondre = (page: Page, action: string) => page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) =>
  (r.request().postDataJSON() as { _action: string })._action === action ? r.fulfill({ json: {} }) : r.fallback());

for (const largeur of [390, 1440]) {
  test(`rapports à ${largeur}px : chaque sujet a ses chiffres, son évolution et sa répartition`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/reporting");
    // Coûts : du prévu au réel en cinq marches, puis le coût sur valeur de remplacement et son objectif.
    await expect(barres(page, "bridge")).toHaveCount(5, { timeout: 30_000 });
    await expect(page.getByTestId("eam-chart-bridge")).toContainText(/de plus que prévu/);
    await expect(barres(page, "cost-ratio")).toHaveCount(2);
    await expect(page.getByTestId("eam-cost-ratio")).toContainText(/3,66 % de la valeur de remplacement.*2 équipements sur 3.*Objectif 3 % : non tenu/);
    // Conduite du travail : planning tenu par semaine, prévu en contour et réalisé plein.
    await page.getByRole("tab", { name: "Conduite du travail" }).click();
    await expect(barres(page, "schedule")).toHaveCount(22);
    await expect(barres(page, "backlog-weeks")).toHaveCount(2);
    await expect(page.getByTestId("eam-work-kpis")).toContainText("Objectif 3 sem. : tenu.");
    await expect(page.getByTestId("eam-trend-compliance").getByTestId("chart-reading")).toContainText(/Objectif 90 % : non tenu\./);
    // Fiabilité : arrêts, écart à l'objectif de disponibilité, matrice.
    await page.getByRole("tab", { name: "Fiabilité" }).click();
    await expect(barres(page, "downtime")).toHaveCount(4);
    await expect(page.getByTestId("eam-chart-availability-gap")).toContainText("−3,6 pt".replace("−", "-"));
    await expect(page.getByTestId("eam-risk-matrix")).toContainText("1 sans criticité, non placés.");
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });

  test(`fiche à ${largeur}px : la criticité vient des conséquences, la plus haute l'emporte`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await seedMaintenance(page);
    await repondre(page, "assess_criticality");
    const envoyee = ecritures(page);
    await page.goto("/maintenance/master-data?tab=equipment&equipment=e2");
    const zone = page.locator("#eam-sheet-criticality");
    await expect(zone).toContainText("Criticité : A · Élevée", { timeout: 30_000 });
    await expect(zone).toContainText("Aucun broyeur de secours");
    await zone.getByRole("button", { name: "Refaire l’évaluation" }).click();
    const d = page.getByRole("dialog");
    // L'environnement est désactivé par la société : il n'est pas demandé. Le texte de la société guide la réponse.
    await expect(d.getByLabel("Environnement")).toHaveCount(0);
    await expect(d.getByLabel("Production").locator("option:checked")).toHaveText("Élevée : Usine arrêtée plus d'une journée");
    await d.getByLabel("Production").selectOption("low");
    await expect(d.getByRole("status")).toHaveText("Criticité obtenue : B · Moyenne");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Criticité évaluée" })).toBeVisible();
    expect(envoyee("assess_criticality")).toMatchObject({ equipment_id: "e2", safety: "low", production: "low", cost: "medium", expected_version: 1 });
    expect(envoyee("assess_criticality")).not.toHaveProperty("environment");
  });

  test(`pièces critiques à ${largeur}px : stock contre seuil, pièce à examiner marquée avec un motif`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await seedMaintenance(page);
    await repondre(page, "mark_critical_part");
    const envoyee = ecritures(page);
    await page.goto("/maintenance/master-data?tab=critical-parts");
    await expect(page.getByTestId("eam-parts-summary")).toHaveText("1 pièce(s) critique(s) en rupture ou sous le seuil. 1 pièce(s) à examiner : elles servent à un équipement critique.", { timeout: 30_000 });
    const ligne = page.locator("tr").filter({ hasText: "COUR-B120" });
    await expect(ligne).toContainText("Rupture");
    await expect(ligne.getByRole("img")).toHaveAccessibleName("0 pour un seuil de 2 U");
    await ligne.getByRole("button", { name: "Marquer critique" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await d.getByLabel("Motif").fill("Délai de six semaines");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    expect(envoyee("mark_critical_part")).toMatchObject({ item_id: "i7", reason: "Délai de six semaines" });
    expect(await debordement(page)).toBeLessThanOrEqual(0);
  });
}

test("paramètres : un objectif hors limites est retenu, un objectif effacé part à vide", async ({ page }) => {
  await seedMaintenance(page);
  await repondre(page, "save_reliability_settings");
  const envoyee = ecritures(page);
  await page.goto("/maintenance/settings?tab=reliability");
  const carte = page.getByTestId("eam-targets-settings");
  await expect(carte.locator("#eam-target-compliance")).toHaveValue("90", { timeout: 30_000 });
  await carte.locator("#eam-target-availability").fill("120");
  await expect(carte.getByRole("alert")).toBeVisible();
  await expect(carte.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await carte.locator("#eam-target-availability").fill("97,5");
  await carte.locator("#eam-target-cost_ratio").fill("");
  await carte.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => envoyee("save_reliability_settings")).toMatchObject({ expected_version: 2, targets: { availability: 97.5, cost_ratio: null } });
  // Dernière conséquence : l'écran ne laisse pas tout désactiver.
  const classes = page.getByTestId("eam-consequences-settings");
  for (const k of ["safety", "production", "cost"]) await classes.locator(`#eam-consequence-${k}`).click();
  await expect(classes.getByRole("alert")).toHaveText("Gardez au moins une conséquence à évaluer.");
  await expect(classes.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
});
