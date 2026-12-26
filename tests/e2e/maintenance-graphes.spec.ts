import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Graphes de suivi (revue UX R3) : Pareto, coûts par ordre, charge contre capacité, heures par technicien ;
// tuiles du tableau de bord toutes cliquables ; période des tendances au choix. Vérifiés au téléphone et au bureau.
const graphe = (page: Page, id: string) => page.getByTestId(`eam-chart-${id}`);
const barres = (page: Page, id: string) => graphe(page, id).locator(".recharts-bar-rectangle path");
const sansDebordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const largeur of [390, 1440]) {
  test(`rapports à ${largeur}px : Pareto, coûts et heures par technicien sont tracés`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await seedMaintenance(page);
    await page.goto("/maintenance/reporting");

    // Coûts : 12 ordres chiffrés, 10 tracés, prévu et réel pour chacun ; l'écran dit qu'il en reste.
    await expect(barres(page, "costs")).toHaveCount(20, { timeout: 30_000 });
    await expect(graphe(page, "costs")).toContainText("Les 10 premiers sur 12");
    await expect(page.getByRole("table", { name: "Coûts par ordre" })).toBeVisible();
    // R5 : un rapport par onglet ; la période et les indicateurs restent au-dessus.
    await expect(page.getByTestId("eam-kpis")).toBeVisible();
    await page.getByRole("tab", { name: "Fiabilité" }).click();
    await expect(page).toHaveURL(/tab=reliability/);
    await expect(page.getByTestId("eam-kpis")).toBeVisible();
    // Pareto : 4 dommages, la ligne du cumul, un seul axe en %.
    await expect(barres(page, "pareto")).toHaveCount(4);
    await expect(graphe(page, "pareto").locator(".recharts-line-curve")).toHaveCount(1);
    await expect(graphe(page, "pareto").locator(".recharts-yAxis")).toHaveCount(1);
    const premier = graphe(page, "pareto").locator(".recharts-xAxis .recharts-cartesian-axis-tick").first();
    await expect(premier).toContainText("FUI");
    // En heures d'arrêt, le classement change : l'usure passe devant, dans le graphe comme dans le tableau.
    await page.getByLabel("Mesurer en").selectOption("hours");
    await expect(premier).toContainText("USU");
    await expect(page.getByRole("table", { name: "Pareto des défaillances" }).locator("tbody tr").first()).toContainText("USU");
    await expect(page.getByRole("table", { name: "Pareto des défaillances" })).toBeVisible();
    await page.getByRole("tab", { name: "Techniciens" }).click();
    // Heures : les quatre lignes du tableau ont un total positif.
    await expect(barres(page, "technicians")).toHaveCount(4);
    await expect(graphe(page, "technicians")).toContainText("non rattaché");
    await expect(page.getByRole("table", { name: "Heures par technicien" })).toBeVisible();
    expect(await sansDebordement(page)).toBeLessThanOrEqual(0);
  });

  test(`planification à ${largeur}px : charge contre capacité, surcharge écrite`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=planning");
    if (largeur >= 768) {
      // Sur grand écran, la charge se lit sous la frise du Gantt : heures prévues / capacité par période.
      const ressources = page.getByTestId("eam-gantt-load");
      await expect(ressources).toBeVisible({ timeout: 30_000 });
      await expect(ressources.getByTestId("eam-gantt-load-row").first()).toContainText("MEC");
      await expect(ressources.getByTestId("eam-gantt-load-cell").first()).toHaveText(/^\d+(,\d+)?\/\d+/);
    }
    // La surcharge est écrite en clair, pas seulement colorée ; chaque poste montre sa charge contre sa capacité.
    await expect(page.getByTestId("eam-load-over")).toContainText(/MEC : charge .* jour\(s\) en surcharge/, { timeout: 30_000 });
    await expect(page.getByRole("img", { name: /^MEC : \d+ % de la capacité/ })).toBeVisible();
    // Le poste ouvert donne sa charge dans le temps, sous le trait de sa capacité.
    await page.getByRole("button", { name: "MEC — Mécanique", exact: true }).click();
    await expect(graphe(page, "load").locator(".recharts-line-curve")).toHaveCount(1);
    await expect(graphe(page, "load").locator(".recharts-bar-rectangle path").first()).toBeVisible();
    await expect(page.getByRole("table", { name: "Opérations du poste" })).toBeVisible();
    expect(await sansDebordement(page)).toBeLessThanOrEqual(0);
  });
}

test("coûts : une barre ouvre l'ordre chiffré", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/reporting");
  await expect(barres(page, "costs")).toHaveCount(20, { timeout: 30_000 });
  await barres(page, "costs").first().click();
  await expect(page).toHaveURL(/tab=orders&order=o11/);
});

test("tableau de bord : les tuiles mènent au détail de leur chiffre et la période des tendances se choisit", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const lectures: (string | undefined)[] = [];
  page.on("request", (r) => { if (/rpc\/maintenance/.test(r.url())) { const b = r.postDataJSON(); if (b._action === "read_kpis") lectures.push(b._data.from); } });
  await page.goto("/maintenance");
  const tuiles = page.locator("[data-testid^='kpi-maintenance-']:not([data-testid='kpi-maintenance-period'])");
  await expect(tuiles).toHaveCount(8, { timeout: 30_000 });
  // Les plans en échec restent sans lien : aucun écran ne les liste.
  await expect(tuiles.getByRole("link")).toHaveCount(7);
  await expect(page.getByTestId("kpi-maintenance-failed-plans").getByRole("link")).toHaveCount(0);
  await expect(page.getByTestId("kpi-maintenance-period")).toContainText("mois en cours");
  // Un chiffre sans liste exacte mène au rapport qui le détaille, et le lien le dit.
  const retard = page.getByTestId("kpi-maintenance-overdue").getByRole("link");
  await expect(retard).toHaveAccessibleName(/Ouvrir les rapports/);

  const demandes: number[] = [];
  page.on("request", (r) => { if (/rpc\/maintenance/.test(r.url())) { const b = r.postDataJSON(); if (b._action === "read_trends") demandes.push(b._data.months); } });
  await page.getByLabel("Période").selectOption("12");
  await expect.poll(() => demandes).toContain(12);
  await expect(page.getByTestId("eam-trends-dashboard").locator(".recharts-surface")).toHaveCount(4);

  // Le rapport s'ouvre sur la période des tuiles : le mois en cours, pas l'année.
  await page.getByTestId("kpi-maintenance-mttr").getByRole("link").click();
  await expect(page).toHaveURL(/\/maintenance\/reporting\?from=\d{4}-\d{2}-01&to=/);
  const debut = new URL(page.url()).searchParams.get("from");
  await expect(page.locator("#eam-kpi-from")).toHaveValue(debut ?? "");
  await expect(page.getByTestId("eam-kpis")).toBeVisible();
  // Tableau de bord et rapport lisent la même période : aucune lecture des indicateurs sur l'année.
  expect(lectures.length).toBeGreaterThan(0);
  expect(lectures.every((from) => from === debut)).toBe(true);
});

test("Pareto au téléphone : douze codes, dix tracés, chaque code lisible sans débordement", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seedMaintenance(page);
  const damage = Array.from({ length: 12 }, (_, i) => ({ code: `DOM${String(i + 1).padStart(2, "0")}`, label: `Dommage ${i + 1}`, events: 24 - i * 2, hours: i, cumulative_pct: Math.min(100, (i + 1) * 9) }));
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
    const { _action } = r.request().postDataJSON() as { _action: string };
    return _action === "read_reliability" ? r.fulfill({ json: { period_hours: 720, equipment: [], pareto: { cause: [], damage, symptom: [], object_part: [], unqualified: 0 } } }) : r.fallback();
  });
  await page.goto("/maintenance/reporting?tab=reliability");
  await expect(barres(page, "pareto")).toHaveCount(10, { timeout: 30_000 });
  await expect(graphe(page, "pareto")).toContainText("Les 10 premiers sur 12");
  // Les dix codes sont écrits sous l'axe : aucun n'est sauté faute de place.
  const codes = graphe(page, "pareto").locator(".recharts-xAxis .recharts-cartesian-axis-tick text");
  await expect(codes).toHaveCount(10);
  // Libellés inclinés : deux voisins sont décalés d'au moins la hauteur d'une ligne, donc lisibles.
  const pas = await codes.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right).map((x, i, xs) => (i ? x - xs[i - 1] : 99)));
  expect(Math.min(...pas)).toBeGreaterThanOrEqual(14);
  expect(await sansDebordement(page)).toBeLessThanOrEqual(0);
  if (process.env.R3_CAPTURE) await graphe(page, "pareto").screenshot({ path: process.env.R3_CAPTURE });
});
