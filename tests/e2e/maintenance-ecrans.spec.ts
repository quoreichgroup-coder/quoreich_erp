import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Séparation des écrans (revue UX R5) : un rapport par onglet, le préventif en rubriques, les équipes dans les Données
// de base, et la pagination des tableaux longs (recherche et lignes par page). Le menu ne change pas (décision D-E).
const debordement = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const largeur of [390, 1440]) {
  test(`rapports à ${largeur}px : sept onglets, la période d'une tuile survit au changement d'onglet`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/reporting?from=2026-03-01&to=2026-03-31");
    await expect(page.getByRole("tab")).toHaveText(["Coûts", "Conduite du travail", "Fiabilité", "Tendances", "Techniciens", "Garanties", "Ordres"], { timeout: 30_000 });
    await expect(page.getByRole("tab", { name: "Coûts" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("table", { name: "Coûts par ordre" })).toBeVisible();
    // Un seul rapport à l'écran : les autres ne sont plus empilés dessous.
    await expect(page.getByRole("table", { name: "Pareto des défaillances" })).toHaveCount(0);
    for (const [onglet, cle, tableau] of [["Conduite du travail", "work", "Carnet par poste de travail"], ["Fiabilité", "reliability", "Pareto des défaillances"], ["Techniciens", "technicians", "Heures par technicien"], ["Ordres", "orders", "Ordres de travail"]] as const) {
      await page.getByRole("tab", { name: onglet }).click();
      await expect(page).toHaveURL(new RegExp(`from=2026-03-01&to=2026-03-31&tab=${cle}`));
      await expect(page.getByRole("table", { name: tableau })).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("#eam-kpi-from")).toHaveValue("2026-03-01");
      await expect(page.getByTestId("eam-kpis")).toBeVisible();
      expect(await debordement(page), `${onglet} sans débordement`).toBeLessThanOrEqual(0);
    }
    expect(inconnues).toEqual([]);
  });

  test(`préventif à ${largeur}px : quatre rubriques, le nombre d'alertes à traiter reste sur l'onglet`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=preventive");
    const rubriques = page.getByRole("tablist", { name: "Rubriques du préventif" });
    await expect(rubriques.getByRole("tab")).toHaveCount(4, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Nouveau plan" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Nouveau point" })).toHaveCount(0);
    await expect(page.getByTestId("eam-preventive-alerts-tab")).toHaveText(/^Alertes( \(\d+\))?$/);
    await rubriques.getByRole("tab", { name: "Points de mesure" }).click();
    await expect(page).toHaveURL(/tab=preventive&section=points/);
    await expect(page.getByRole("table", { name: "Points de mesure et compteurs" })).toBeVisible();
    await page.getByTestId("eam-preventive-alerts-tab").click();
    await expect(page.getByRole("table", { name: "Alertes de seuil" })).toBeVisible();
    await rubriques.getByRole("tab", { name: "Échéancier" }).click();
    await expect(page.getByLabel("Période", { exact: true })).toBeVisible();
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    // Ouverte par son adresse, la dernière rubrique est amenée à l'écran dans sa barre.
    await page.goto("/maintenance/transactions?tab=preventive&section=forecast");
    await expect(rubriques.getByRole("tab", { name: "Échéancier" })).toBeInViewport({ ratio: 0.9, timeout: 30_000 });
    // Une adresse inconnue retombe sur la première rubrique.
    await page.goto("/maintenance/transactions?tab=preventive&section=nimporte");
    await expect(page.getByRole("button", { name: "Nouveau plan" })).toBeVisible({ timeout: 30_000 });
    expect(inconnues).toEqual([]);
  });

  test(`équipes à ${largeur}px : onglet des Données de base, règle de disponibilité restée dans Paramètres`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/master-data?tab=crews");
    await expect(page.getByRole("tab", { name: "Équipes" })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
    const zone = page.getByTestId("eam-crews");
    await expect(zone.getByRole("table", { name: "Cycles de rotation" })).toBeVisible({ timeout: 30_000 });
    await expect(zone.getByLabel("Retirer les jours fériés RH de la capacité des équipes")).toHaveCount(0);
    // Au téléphone la barre d'onglets défile : l'onglet ouvert par l'adresse est amené à l'écran.
    await expect(page.getByRole("tab", { name: "Équipes" })).toBeInViewport({ ratio: 0.9 });
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await page.goto("/maintenance/settings?tab=planning");
    await expect(page.getByLabel("Retirer les jours fériés RH de la capacité des équipes")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("eam-crews")).toHaveCount(0);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });

  test(`pagination à ${largeur}px : 15 lignes, recherche d'une ligne lointaine, lignes par page gardées`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    await seedMaintenance(page);
    const equipment = Array.from({ length: 40 }, (_, i) => ({ equipment_id: `e${i}`, equipment_code: `EQ-${String(i).padStart(3, "0")}`, equipment_name: i === 33 ? "Concasseur giratoire" : "Pompe",
      failures: i, operating_hours: 700, downtime_hours: i, mttr_hours: 2, mtbf_hours: 300, availability_pct: 97, risk_score: null }));
    await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => {
      const { _action } = r.request().postDataJSON() as { _action: string };
      return _action === "read_reliability" ? r.fulfill({ json: { period_hours: 720, equipment, pareto: { cause: [], damage: [], symptom: [], object_part: [], unqualified: 0 } } }) : r.fallback();
    });
    await page.goto("/maintenance/reporting?tab=reliability");
    const tableau = page.getByRole("table", { name: "Fiabilité par équipement" });
    const lignes = tableau.locator("tbody tr");
    await expect(lignes).toHaveCount(15, { timeout: 30_000 });
    await expect(tableau).not.toContainText("Concasseur giratoire");
    const recherche = page.getByTestId("eam-paged-search").first().getByRole("searchbox");
    await recherche.fill("giratoire");
    await expect(lignes).toHaveCount(1);
    await expect(lignes.first()).toContainText("EQ-033");
    await expect(page.getByText("1 ligne(s) trouvée(s) sur 40")).toBeVisible();
    await recherche.fill("");
    const parPage = page.getByLabel("Lignes par page").first();
    if (largeur < 768) expect((await parPage.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await parPage.selectOption("50");
    await expect(lignes).toHaveCount(40);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    // Le choix est gardé : après rechargement, les 40 lignes sont là sans rien régler.
    await page.reload();
    await expect(lignes).toHaveCount(40, { timeout: 30_000 });
  });
}
