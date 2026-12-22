import { test, expect, type Page } from "@playwright/test";
import { identifiants, surveiller } from "./outils";

/*
 * Tableau de bord et rapports RH / Paie sur les données de recette du parcours 130 (15 salariés, cycles 2026-12 et
 * 2027-01 comptabilisés). Lecture seule. Vérifie :
 *  - les indicateurs (effectif, répartition par contrat, masse salariale = somme des 15 salaires),
 *  - les libellés de service (et non leurs codes de référentiel),
 *  - les couleurs de la charte dans les graphiques (les jetons --chart-N manquaient : barres noires),
 *  - la tendance (dernière paie, variation, effectif payé) et le registre avec charges et variation,
 *  - l'absence de défilement horizontal au téléphone (390 px) et au bureau (1 280 px).
 * Les captures des deux écrans sont jointes au rapport.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.setTimeout(5 * 60_000);

const MASSE_15 = 6_190_000;
const texte = async (l: ReturnType<Page["locator"]>) => (await l.innerText()).replace(/\s+/g, " ");
const montant = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/\s/g, " ");

/** Les graphiques s'animent pendant 1,5 s : la capture attend la fin pour montrer les barres. */
const capture = async (page: Page) => { await page.waitForTimeout(1_600); return page.screenshot({ fullPage: true }); };

async function sansDefilementHorizontal(page: Page, ecran: string) {
  const debord = await page.evaluate(() => Math.max(...[document.documentElement, document.querySelector("main")]
    .filter((e): e is HTMLElement => !!e).map((e) => e.scrollWidth - e.clientWidth)));
  expect(debord, `${ecran} : la page défile en largeur de ${debord} px`).toBeLessThanOrEqual(1);
}

/** Aucun texte d'indicateur coupé (« Brut 13 215 4… ») : chaque élément tient dans sa largeur. */
async function indicateursLisibles(page: Page) {
  const coupes = await page.locator("[data-testid^=hr-kpi-], [data-testid^=hr-report-kpi-]").evaluateAll((cartes) =>
    cartes.flatMap((c) => [...c.querySelectorAll<HTMLElement>("*")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText)));
  expect(coupes, "indicateur coupé").toEqual([]);
}

async function couleursDeLaCharte(page: Page, zone: string) {
  const series = page.locator(`${zone} .recharts-bar-rectangle path, ${zone} .recharts-line-curve`);
  await expect(series.first(), `${zone} : aucune série dessinée`).toBeAttached();
  const remplissages = await series.evaluateAll((els) =>
    els.map((e) => getComputedStyle(e).fill !== "none" ? getComputedStyle(e).fill : getComputedStyle(e).stroke));
  for (const c of remplissages) expect(c, `${zone} : série sans couleur de la charte`).not.toMatch(/^rgb\(0, 0, 0\)$|^$/);
  // Une barre restée à hauteur nulle (animation relancée à chaque rendu) passerait le contrôle de couleur.
  const barres = page.locator(`${zone} .recharts-bar-rectangle path`);
  if (await barres.count()) {
    await expect.poll(async () => Math.max(...await barres.evaluateAll((els) => els.map((e) => (e as SVGGraphicsElement).getBBox().height))),
      { message: `${zone} : barres sans hauteur` }).toBeGreaterThan(2);
  }
}

test("RH / Paie : tableau de bord et rapports, charte et tendances", async ({ page }, testInfo) => {
  const obs = surveiller(page);

  // Le cycle 2026-12 vient d'une recette antérieure ; aucun parcours ne le crée. Sur une base remise à zéro il
  // manque : le registre des paies (et non le tableau de bord vérifié ici) le dit, et le parcours est ignoré.
  await page.goto("/hr/reporting");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("De", { exact: true }).fill("2026-12");
  await page.getByLabel("À", { exact: true }).fill("2027-01");
  const cycles = page.getByRole("table", { name: "Cycles comptabilisés par période et devise" }).locator("tr");
  await expect(cycles.filter({ hasText: "2027-01" }), "cycle du parcours 130").toBeVisible();
  test.skip(await cycles.filter({ hasText: "2026-12" }).count() === 0, "aucun cycle 2026-12 comptabilisé dans cette base (donnée de recette)");

  for (const largeur of [1280, 390]) {
    await page.setViewportSize({ width: largeur, height: 900 });

    obs.etape(`tableau de bord à ${largeur} px`);
    await page.goto("/hr");
    await page.waitForLoadState("networkidle");
    const effectif = page.getByTestId("hr-kpi-effectif");
    await expect(effectif).toContainText("15");
    expect(await texte(effectif)).toMatch(/CDI/);
    expect(await texte(effectif)).toMatch(/CDD/);
    await expect(page.getByTestId("hr-kpi-masse")).toContainText(montant(MASSE_15), { useInnerText: true });
    await expect(page.getByTestId("hr-kpi-derniere-paie")).toContainText("2026");
    await expect(page.getByTestId("hr-trend-chart").locator(".recharts-wrapper > svg.recharts-surface")).toBeVisible();
    await expect(page.getByTestId("hr-headcount-trend")).toBeVisible();
    const pageTexte = await texte(page.locator("main"));
    expect(pageTexte, "service affiché par son code de référentiel").not.toContain("direction-generale");
    // Le graphique coupe les libellés longs sur deux lignes : on compare sans les espaces.
    await expect.poll(async () => ((await page.locator(".recharts-yAxis").allTextContents()).join("")).replace(/\s/g, "")).toContain("Directiongenerale");
    await couleursDeLaCharte(page, "[data-testid=hr-trend-chart]");
    await couleursDeLaCharte(page, "[data-testid=hr-dept-chart]");
    await indicateursLisibles(page);
    await sansDefilementHorizontal(page, `/hr ${largeur} px`);
    await testInfo.attach(`tableau-de-bord-${largeur}.png`, { body: await capture(page), contentType: "image/png" });

    obs.etape(`rapports à ${largeur} px`);
    await page.goto("/hr/reporting");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("De", { exact: true }).fill("2026-12");
    await page.getByLabel("À", { exact: true }).fill("2027-01");
    const registre = page.getByRole("table", { name: "Cycles comptabilisés par période et devise" });
    await expect(registre.locator("tr").filter({ hasText: "2027-01" })).toBeVisible();
    await expect(registre.locator("tr").filter({ hasText: "2026-12" })).toBeVisible();
    await expect(registre.locator("tr").filter({ hasText: "2027-01" }).getByTestId("trend-badge")).toBeVisible();
    await expect(page.getByTestId("hr-report-kpi-periode")).toContainText("Brut");
    await expect(page.getByTestId("hr-report-kpi-cout")).toContainText("charges patronales");
    await couleursDeLaCharte(page, "main");
    await expect(page.getByTestId("hr-report-kpi-periode")).toContainText(montant(13_215_483.92).replace(".", ","));
    await indicateursLisibles(page);
    await sansDefilementHorizontal(page, `/hr/reporting ${largeur} px`);
    await testInfo.attach(`rapports-${largeur}.png`, { body: await capture(page), contentType: "image/png" });
  }

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
