import { test, expect, type Locator, type Page } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// Écrans Maintenance aux quatre largeurs de la recette (UAT-EAM-23), avec des listes longues simulées.
const LARGEURS = [320, 390, 768, 1440];
const T = "/maintenance/transactions?tab=", D = "/maintenance/master-data?tab=";
const PAGES = ["/maintenance", `${T}notifications`, `${T}orders`, `${T}orders&order=o2`, `${T}preventive`, `${T}planning`, `${T}my-work`,
  `${T}planning&view=orders`, `${T}planning&view=shutdowns`, `${T}planning&view=baselines`,
  `${D}equipment`, `${D}equipment&equipment=e0`, `${D}locations`, `${D}work-centers`, `${D}calendars`, `${D}task-lists`, `${D}classes`, `${D}crews`, `${D}critical-parts`,
  `${T}preventive&section=points`, `${T}preventive&section=alerts`, `${T}preventive&section=forecast`,
  "/maintenance/reporting", "/maintenance/reporting?tab=reliability", "/maintenance/reporting?tab=work", "/maintenance/reporting?tab=technicians",
  "/maintenance/reporting?tab=orders", "/maintenance/control", "/maintenance/settings",
  ...["orders", "execution", "planning", "reliability", "warranties"].map((x) => `/maintenance/settings?tab=${x}`)];

const cadre = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error(`invisible : ${l}`);
  return b;
};
/** Entièrement visible sans faire défiler : ni la page, ni un cadre intérieur. */
async function dansLEcran(page: Page, l: Locator, quoi: string) {
  await expect(l, quoi).toBeVisible();
  const b = await cadre(l), v = page.viewportSize()!;
  expect(b.x, `${quoi} : bord gauche`).toBeGreaterThanOrEqual(-1);
  expect(b.x + b.width, `${quoi} : bord droit`).toBeLessThanOrEqual(v.width + 1);
  expect(b.y, `${quoi} : haut`).toBeGreaterThanOrEqual(-1);
  expect(b.y + b.height, `${quoi} : bas`).toBeLessThanOrEqual(v.height + 1);
}
async function sansDebordement(page: Page, quoi: string) {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { page: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 };
  });
  expect(m, `${quoi} : débordement horizontal`).toEqual({ page: 0, main: 0 });
}
/** Tableaux dont une partie reste cachée à droite de leur cadre. */
const tableauxCoupes = (page: Page) => page.locator("main table:visible").evaluateAll((ts) => ts.filter((t) => {
  const c = t.parentElement!;
  return c.scrollWidth > c.clientWidth + 1;
}).map((t) => t.getAttribute("aria-label")));

// Revue UX R4 : 1024 px (tablette en paysage) ajouté ici, et au téléphone aucun tableau ne reste coupé à droite : chacun passe en cartes.
for (const width of [...LARGEURS, 1024]) test(`aucun débordement à ${width}px`, async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width, height: 900 });
  const inconnues = await seedMaintenance(page);
  const erreurs: string[] = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  for (const chemin of PAGES) {
    await page.goto(chemin);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.getByText("Chargement…")).toHaveCount(0);
    await sansDebordement(page, chemin);
    if (width < 768) expect(await tableauxCoupes(page), `${chemin} : tableaux coupés`).toEqual([]);
  }
  expect(erreurs).toEqual([]);
  expect(inconnues).toEqual([]);
});

// Lot E1 : graphiques de tendance dessinés, dans l'écran, empilés au téléphone (tableau de bord : 4 ; dans chaque rapport, ceux de son sujet).
for (const width of LARGEURS) test(`tendances à ${width}px : graphiques dessinés sans débordement`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const inconnues = await seedMaintenance(page);
  for (const [chemin, variante, nombre] of [["/maintenance", "dashboard", 4], ["/maintenance/reporting?tab=trends", "work", 2], ["/maintenance/reporting?tab=reliability", "reliability", 4], ["/maintenance/reporting", "costs", 1]] as const) {
    await page.goto(chemin);
    const zone = page.getByTestId(`eam-trends-${variante}`);
    await expect(zone.locator(".recharts-surface")).toHaveCount(nombre, { timeout: 30_000 });
    const cartes = await zone.locator("[data-testid^=eam-trend-]").all();
    expect(cartes).toHaveLength(nombre);
    const cadres = await Promise.all(cartes.map(cadre));
    for (const b of cadres) expect(b.x + b.width, `${chemin} : carte dans l'écran`).toBeLessThanOrEqual(width + 1);
    // Au téléphone, une colonne : chaque carte commence sous la précédente.
    if (width < 768) for (let i = 1; i < cadres.length; i++) expect(cadres[i].y).toBeGreaterThan(cadres[i - 1].y);
    await expect(zone.getByText("mois en cours, partiel", { exact: false })).toBeVisible();
    await zone.getByText("Voir les données").click();
    await expect(zone.getByRole("table", { name: "Tendances" })).toBeVisible();
    await sansDebordement(page, `${chemin} (tendances)`);
  }
  expect(inconnues).toEqual([]);
});

for (const width of [390, 768]) test(`ordre ouvert puis fermé à ${width}px : le détail remplace la liste`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}orders`);
  const ligne = page.locator("tr").filter({ hasText: "OT-2026-0003" });
  await ligne.click();
  const titre = page.getByRole("heading", { name: /^OT-2026-0003/ });
  await dansLEcran(page, titre, "titre de l'ordre");
  await dansLEcran(page, page.getByRole("button", { name: "Fermer" }), "bouton Fermer");
  await expect(titre).toBeFocused();
  await expect(ligne).toBeHidden();
  await sansDebordement(page, "ordre ouvert");
  await page.getByRole("button", { name: "Fermer" }).click();
  await expect(ligne).toBeVisible();
  await expect(page.getByRole("link", { name: /^OT-2026-0003/ })).toBeFocused();
});

test("au clavier : un ordre s'ouvre depuis la liste et garde son adresse", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}orders`);
  const lien = page.getByRole("link", { name: /^OT-2026-0003/ });
  await lien.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/order=o2/);
  await expect(page.getByRole("heading", { name: /^OT-2026-0003/ })).toBeVisible();
  await expect(page.locator("tr[data-state=selected]")).toContainText("OT-2026-0003");
});

for (const width of LARGEURS) test(`avis à ${width}px : statut et action visibles sans défilement latéral`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}notifications`);
  const ligne = page.locator("tr").filter({ hasText: "AVM-2026-0001" });
  await ligne.scrollIntoViewIfNeeded();
  for (const l of [ligne.getByText("Nouvelle", { exact: true }), ligne.getByRole("button", { name: "Créer l'ordre" })]) {
    await expect(l).toBeVisible();
    const b = await cadre(l);
    expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
  }
  expect(await tableauxCoupes(page)).toEqual([]);
});

test("planning au téléphone : agenda par jour au lieu du Gantt", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}planning`);
  const agenda = page.getByTestId("eam-agenda");
  await expect(agenda).toBeVisible();
  await expect(page.getByTestId("eam-gantt")).toBeHidden();
  // Filtres repliés : on arrive sur le planning, pas sur une page de formulaire.
  await expect(page.getByLabel("Poste de travail")).toBeHidden();
  expect((await cadre(agenda)).y).toBeLessThan(844);
  await page.getByRole("button", { name: "Filtres", exact: true }).click();
  await page.getByLabel("Priorité").selectOption({ label: "Urgente" });
  await expect(page.getByRole("button", { name: "Filtres (1)" })).toBeVisible();
  await expect(page.getByTestId("eam-planning-shown")).not.toHaveText("40 ordres sur 40");
  await page.getByRole("button", { name: "Effacer les filtres" }).click();
  const ordre = agenda.getByRole("button", { name: /^OT-/ }).first();
  expect((await cadre(ordre)).height).toBeGreaterThanOrEqual(44);
  await ordre.click();
  await expect(page).toHaveURL(/tab=orders&order=/);
});

test("planning au bureau : Gantt et charge ensemble, liste complète sans bouton coupé", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}planning`);
  await expect(page.getByTestId("eam-gantt")).toBeVisible();
  await expect(page.getByTestId("eam-agenda")).toBeHidden();
  await expect(page.getByRole("table", { name: "Charge des postes de travail" })).toBeVisible();
  await expect(page.getByTestId("eam-planning-conflicts")).not.toContainText(/\d{4}-\d{2}-\d{2} :/);
  await page.getByRole("tab", { name: "Ordres ouverts" }).click();
  await expect(page).toHaveURL(/view=orders/);
  await expect(page.getByRole("table", { name: "Ordres ouverts" })).toBeVisible();
  expect(await tableauxCoupes(page)).toEqual([]);
});

test("planning : les filtres disent quels ordres sont montrés", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}planning`);
  const resume = page.getByTestId("eam-planning-shown");
  await expect(resume).toHaveText("40 ordres sur 40");
  await page.getByLabel("Poste de travail").selectOption({ label: "MEC — Mécanique" });
  await expect(resume).toHaveText("14 ordres sur 40");
  await expect(page.getByRole("table", { name: "Charge des postes de travail" }).locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Effacer les filtres" }).click();
  await page.getByLabel("Emplacement", { exact: true }).selectOption({ label: "SITE-BRO — Broyage" });
  // Broyage, sa ligne et son poste : un emplacement couvre ses descendants.
  const total = Number((await resume.innerText()).split(" ")[0]);
  expect(total).toBeGreaterThan(0);
  expect(total).toBeLessThan(40);
});

test("équipements : 15 par page, recherche par code, nom ou emplacement", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${D}equipment`);
  const lignes = page.getByRole("table", { name: "Équipements" }).locator("tbody tr");
  await expect(lignes).toHaveCount(15);
  await page.getByLabel("Rechercher un équipement").fill("eq-0052");
  await expect(lignes).toHaveCount(1);
  await expect(lignes).toContainText("EQ-0052");
  await page.getByLabel("Rechercher un équipement").fill("SITE-ENE-GE");
  await expect(lignes.first()).toContainText("Groupes");
});

test("emplacements : arbre repliable, recherche qui garde les parents", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${D}locations`);
  const lignes = page.getByRole("table", { name: "Emplacements fonctionnels" }).locator("tbody tr");
  await expect(lignes).toHaveCount(9);
  await page.getByRole("button", { name: "Replier SITE-BRO", exact: true }).click();
  await expect(lignes).toHaveCount(7);
  await page.getByRole("button", { name: "Déplier SITE-BRO", exact: true }).click();
  await expect(lignes).toHaveCount(9);
  await page.getByLabel("Rechercher un emplacement").fill("Poste 1");
  await expect(lignes).toHaveCount(4);
});

test("ordres sur tablette : la liste tient sans colonne coupée", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}orders`);
  await expect(page.getByRole("link", { name: /^OT-2026-0003/ })).toBeVisible();
  expect(await tableauxCoupes(page)).toEqual([]);
});

test("lien direct vers un ordre : le détail et la liste s'affichent ensemble au bureau", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  await expect(page.getByRole("heading", { name: /^OT-2026-0003/ })).toBeVisible();
  await expect(page.locator("tr[data-state=selected]")).toContainText("OT-2026-0003");
});

test("cibles tactiles de 44 px au téléphone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedMaintenance(page);
  const haut = async (l: ReturnType<typeof page.getByRole>, nom: string) => expect((await cadre(l)).height, nom).toBeGreaterThanOrEqual(43.5);
  await page.goto(`${T}planning`);
  await haut(page.getByRole("button", { name: "Filtres", exact: true }), "Filtres");
  await haut(page.getByRole("tab", { name: "Ordres ouverts" }), "vue Ordres ouverts");
  await page.goto("/maintenance/master-data?tab=locations");
  await haut(page.getByRole("button", { name: "Replier SITE-BRO", exact: true }), "Replier");
  await page.goto(`${T}orders&order=o2`);
  await haut(page.getByRole("button", { name: "Fermer" }), "Fermer");
});

for (const width of [390, 1440]) test(`ordre à ${width}px : une action principale, la suite dans un menu, le blocage écrit`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  const barre = page.getByTestId("eam-order-actions");
  await expect(barre.getByRole("button")).toHaveText(width < 768 ? ["Saisir les contrôles", "Plus d'actions"]
    : ["Saisir les contrôles", "Saisir du temps", "Sortir des pièces", "Plus d'actions"]);
  await dansLEcran(page, barre.getByRole("button", { name: "Saisir les contrôles" }), "action principale");
  await expect(page.getByText("Clôture technique possible après la confirmation finale de chaque opération. Restent : 10, 20, 30, 40.")).toBeVisible();
  const menu = barre.getByRole("button", { name: "Plus d'actions" });
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Clôture technique" })).toBeDisabled();
  const prestations = page.getByRole("menuitem", { name: "Prestations" });
  await dansLEcran(page, prestations, "entrée du menu");
  // Le menu s'ouvre avec un zoom : la hauteur se mesure une fois l'animation finie.
  if (width < 768) await expect.poll(async () => (await cadre(prestations)).height).toBeGreaterThanOrEqual(43.5);
  // Une fenêtre ouverte depuis le menu se referme sans bloquer la page, et rend le focus au menu.
  await prestations.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(menu).toBeFocused();
  await barre.getByRole("button", { name: "Saisir les contrôles" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

for (const width of [320, 390]) test(`ordre à ${width}px : les actions restent à portée sans cacher la fin de l'ordre`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  await ongletOrdre(page, "Historique");
  await page.getByText(/Awa Traoré · Temps saisi/).scrollIntoViewIfNeeded();
  await dansLEcran(page, page.getByRole("button", { name: "Saisir les contrôles" }), "action principale après défilement");
  const barre = await cadre(page.getByTestId("eam-order-actions"));
  expect(Math.round(barre.y + barre.height), "rien ne dépasse sous la barre").toBe(844);
  // En bas de page, la dernière ligne reste au-dessus de la barre, même quand celle-ci passe sur deux lignes.
  await page.evaluate(() => document.querySelectorAll("main, html").forEach((e) => e.scrollTo(0, e.scrollHeight)));
  const fin = page.getByText(/Awa Traoré · Temps saisi/);
  await expect.poll(async () => { const b = await cadre(fin); return b.y + b.height; }).toBeLessThanOrEqual(barre.y);
});

test("ordre : prévu, réel et reste en tableau, avec leur total et un historique lisible", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  const operations = page.getByRole("table", { name: "Opérations" });
  await expect(operations.getByRole("columnheader")).toHaveText(["Opération", "Prévu", "Réel", "Reste"]);
  await expect(operations.locator("tbody tr").last()).toHaveText(/Total.*8 h.*2 h.*6 h/);
  await ongletOrdre(page, "Coûts et prestations");
  await expect(page.getByRole("table", { name: "Coûts" }).locator("tbody tr")).toHaveCount(4);
  await ongletOrdre(page, "Historique");
  await expect(page.getByText(/Awa Traoré · Pièces sorties/)).toBeVisible();
  expect(await tableauxCoupes(page)).toEqual([]);
});

for (const width of LARGEURS) test(`fiche équipement à ${width}px : pleine page, adresse et liens`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  await page.goto(`${D}equipment`);
  await page.getByLabel("Rechercher un équipement").fill("EQ-0003");
  await page.locator("tr").filter({ hasText: "EQ-0003" }).getByRole("button", { name: "Fiche" }).click();
  await expect(page).toHaveURL(/tab=equipment&equipment=e2/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const titre = page.getByRole("heading", { name: /^Fiche équipement EQ-0003/ });
  await expect(titre).toBeFocused();
  await dansLEcran(page, page.getByRole("button", { name: "Retour aux équipements" }), "retour");
  expect(await tableauxCoupes(page)).toEqual([]);
  await sansDebordement(page, "fiche équipement");
  await page.getByRole("button", { name: "Journal", exact: true }).click();
  await expect(page.getByText(/Mise en service · Awa Traoré/)).toBeInViewport();
  // Recharger garde la fiche ; Retour ramène à la liste, la recherche conservée.
  await page.getByRole("button", { name: "Retour aux équipements" }).click();
  await expect(page.getByLabel("Rechercher un équipement")).toHaveValue("EQ-0003");
  await expect(page.locator("tr").filter({ hasText: "EQ-0003" }).getByRole("button", { name: "Fiche" })).toBeFocused();
  await page.goBack();
  await page.reload();
  await expect(titre).toBeVisible();
  await page.getByRole("table", { name: "Ordres de travail" }).getByRole("link", { name: "OT-2026-0003" }).click();
  await expect(page.getByRole("heading", { name: /^OT-2026-0003/ })).toBeVisible();
});

test("tableau de bord et contrôle : chaque lien ouvre la liste déjà filtrée", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const demandes: unknown[] = [];
  page.on("request", (r) => { if (/rpc\/maintenance/.test(r.url())) { const b = r.postDataJSON(); if (/read_(orders|notifications)/.test(b._action)) demandes.push(b._data); } });
  await page.goto("/maintenance");
  await page.getByTestId("kpi-maintenance-backlog").getByRole("link").click();
  await expect(page.getByLabel("Statut")).toHaveValue("draft,released,in_progress");
  expect(demandes).toContainEqual(expect.objectContaining({ status: ["draft", "released", "in_progress"] }));
  await page.goto("/maintenance");
  await page.getByTestId("kpi-maintenance-new").getByRole("link").click();
  await expect(page.getByLabel("Statut")).toHaveValue("new,qualified");
  await page.goto("/maintenance");
  // Aucune liste ne montre exactement ces ordres : le chiffre mène aux rapports qui le détaillent, jamais à une autre liste.
  await expect(page.getByTestId("kpi-maintenance-overdue")).toContainText("9");
  await expect(page.getByTestId("kpi-maintenance-overdue").getByRole("link")).toHaveAttribute("href", /^\/maintenance\/reporting\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
  await page.goto("/maintenance/control?tab=notices");
  await page.getByRole("link", { name: "AVM-2026-0001", exact: true }).click();
  await expect(page.locator("#eam-notifications-search")).toHaveValue("AVM-2026-0001");
  await page.goto(`${T}planning`);
  const conflits = page.getByTestId("eam-planning-conflicts");
  await conflits.locator("summary").click();
  const lien = conflits.getByRole("link").first(), numero = await lien.innerText();
  await lien.click();
  await expect(page.locator("#eam-orders-search")).toHaveValue(numero);
});

test("fiche équipement : emplacement affecté sans installation datée, repris pour l'installation", async ({ page }) => {
  await seedMaintenance(page);
  await page.goto(`${D}equipment&equipment=e4`);
  await expect(page.getByText(/affecté à .+, sans date d'installation enregistrée/)).toBeVisible();
  await page.getByTestId("eam-equipment-sheet").getByRole("button", { name: "Installer", exact: true }).click();
  await expect(page.getByLabel("Emplacement fonctionnel *")).not.toHaveValue("");
});

/** Dernière écriture envoyée à la fonction `maintenance` pour cette action. */
function ecriture(page: Page, action: string) {
  return page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()?._action === action).then((r) => r.postDataJSON()._data);
}

for (const width of [390, 1440]) test(`lot A à ${width}px : préparer avec poste et consignes, qualifier un avis, terminer sans temps`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}orders&order=o0`);
  const barre = page.getByTestId("eam-order-actions");
  await barre.getByRole("button", { name: "Plus d'actions" }).or(barre.getByRole("button", { name: "Modifier", exact: true })).last().waitFor();
  if (await barre.getByRole("button", { name: "Modifier", exact: true }).isVisible()) await barre.getByRole("button", { name: "Modifier", exact: true }).click();
  else { await barre.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name: "Modifier", exact: true }).click(); }
  let d = page.getByRole("dialog");
  await d.getByLabel("Poste de travail 1").selectOption({ label: "MEC — Mécanique" });
  await d.getByLabel("Consignes 1").fill("Consigner la pompe");
  await sansDebordement(page, "préparation d'un ordre");
  let envoi = ecriture(page, "save_order");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  expect((await envoi).operations[0]).toMatchObject({ id: "op1", work_center_id: "MEC", instructions: "Consigner la pompe" });

  await page.goto(`${T}orders&order=o2`);
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Plus d'actions" }).waitFor();
  if (width < 768) { await page.getByRole("button", { name: "Plus d'actions" }).click(); await page.getByRole("menuitem", { name: "Saisir du temps" }).click(); }
  else await page.getByTestId("eam-order-actions").getByRole("button", { name: "Saisir du temps" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Opération").selectOption("op2");
  const enregistrer = d.getByRole("button", { name: "Enregistrer" });
  await expect(enregistrer).toBeDisabled();
  await d.getByRole("switch", { name: /Travaux terminés/ }).click();
  await expect(enregistrer).toBeDisabled();
  await d.getByLabel("Notes").fill("Déjà fait avec la dépose");
  envoi = ecriture(page, "confirm");
  await enregistrer.click();
  expect(await envoi).toMatchObject({ operation_id: "op2", hours: 0, final: true, notes: "Déjà fait avec la dépose" });

  await page.goto(`${T}notifications`);
  await page.getByRole("button", { name: "Qualifier" }).first().click();
  d = page.getByRole("dialog");
  await d.getByLabel("Priorité").selectOption("urgent");
  envoi = ecriture(page, "qualify_notification");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  expect(await envoi).toMatchObject({ priority: "urgent" });
});

for (const width of [390, 1440]) test(`lot B à ${width}px : plan détaillé, appel sauté avec motif, cycle modifié sans perdre son identifiant`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}preventive`);
  await page.getByRole("button", { name: "Ouvrir le plan PL-0" }).click();
  await expect(page).toHaveURL(/plan=p0/);
  const panneau = page.getByTestId("eam-plan-panel");
  await expect(panneau.getByText("30 jours avant l'échéance (réglage de la société)")).toBeVisible();
  // Fiche en panneau à côté de la liste, comme un ordre ou un avis : pas une fenêtre par-dessus.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const liste = page.getByRole("table", { name: "Plans de maintenance" });
  if (width >= 1280) await expect(liste).toBeVisible(); else await expect(liste).toBeHidden();
  const historique = panneau.getByTestId("eam-plan-history");
  for (let i = 0; i < 5; i++) await expect(historique.getByRole("link", { name: `OTM-2026-010${i}` })).toBeVisible();
  await expect(historique.getByText("Usine à l'arrêt")).toBeVisible();
  // Un seul appel se saute : l'autre appel ouvert a déjà un ordre libéré.
  await expect(historique.getByRole("button", { name: /Sauter l'appel/ })).toHaveCount(1);
  await sansDebordement(page, "plan ouvert");
  const largeur = await panneau.evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(largeur, "panneau : débordement horizontal").toBeLessThanOrEqual(1);

  await historique.getByRole("button", { name: /Sauter l'appel/ }).click();
  const motif = page.getByRole("dialog").filter({ has: page.getByLabel("Motif *") }).last();
  await expect(motif.getByText("L'ordre OTM-2026-0100 sera annulé.", { exact: false })).toBeVisible();
  const confirmer = motif.getByRole("button", { name: "Sauter l'appel", exact: true });
  await expect(confirmer).toBeDisabled();
  await motif.getByLabel("Motif *").fill("Machine arrêtée");
  let envoi = ecriture(page, "skip_call");
  await confirmer.click();
  expect(await envoi).toMatchObject({ id: "k0", reason: "Machine arrêtée" });

  envoi = ecriture(page, "save_plan");
  await panneau.getByRole("button", { name: "Suspendre" }).click();
  expect(await envoi).toMatchObject({ id: "p0", expected_version: 4, status: "inactive" });

  await panneau.getByRole("button", { name: "Modifier le plan" }).click();
  const d = page.getByRole("dialog", { name: "Modifier le plan PL-0" });
  await expect(d.getByLabel("Début *")).toBeDisabled();
  await expect(d.getByLabel("Intervalle")).toHaveCount(0);
  await d.getByRole("button", { name: "Ajouter un cycle" }).click();
  await expect(d.getByTestId("eam-plan-no-list")).toBeVisible();
  await d.getByLabel("Intervalle 2 *").fill("6");
  await d.getByLabel(/^Gamme .*2$/).selectOption("G-VID");
  await d.getByLabel("Dépôt de sortie des pièces *").selectOption("");
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await d.getByLabel("Dépôt de sortie des pièces *").selectOption("w1");
  envoi = ecriture(page, "save_plan");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  const donnees = await envoi;
  expect(donnees.cycles).toEqual([
    { id: "cy1", label: "Mensuel", interval_value: 30, unit: "day", task_list_code: "G-VID" },
    { interval_value: 6, unit: "month", task_list_code: "G-VID" }]);
  expect(donnees).not.toHaveProperty("start_date");
  expect(donnees).not.toHaveProperty("scheduling");
  // « Fermer » rend la liste et remet le focus sur le plan cliqué.
  await panneau.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(panneau).toHaveCount(0);
  await expect(liste).toBeVisible();
  await expect(page.getByRole("button", { name: "Ouvrir le plan PL-0" })).toBeFocused();
});

for (const width of [390, 1440]) test(`lot C à ${width}px : charge incomplète signalée, comparatif au réel, période choisie, sauts visibles`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await seedMaintenance(page);
  await page.goto(`${T}planning`);
  const manque = page.getByTestId("eam-load-missing");
  await expect(manque).toContainText(/opération\(s\) sans (poste de travail actif|jour d'exécution)/);
  await manque.locator("summary").click();
  await expect(manque.getByRole("button").first()).toBeVisible();
  await sansDebordement(page, "charge incomplète");

  await page.getByRole("tab", { name: "Références de planning" }).click();
  await page.getByRole("button", { name: "Comparer" }).click();
  const lignes = page.getByTestId("eam-baseline-items").locator("tr");
  await expect(lignes.filter({ hasText: "OT-2026-0002" })).toContainText("5,5 h");
  await expect(lignes.last()).toContainText("6 h");
  await page.keyboard.press("Escape");

  await page.goto(`${T}preventive&section=forecast`);
  await expect(page.getByText("Vidange sur 90 jours", { exact: false })).toBeVisible();
  await page.getByLabel("Période", { exact: true }).selectOption("365");
  await expect(page.getByText("Vidange sur 365 jours", { exact: false })).toBeVisible();
  await sansDebordement(page, "échéancier");

  await page.goto("/maintenance/reporting");
  await expect(page.getByTestId("eam-kpis")).toContainText("33 à temps sur 40 · 4 sauté(s)");
});

// Lot E2 : « Mes travaux » en cartes (une colonne au téléphone, boutons de 44 px), affectation visible sur l'ordre,
// heures par technicien dans Rapports avec le temps non rattaché signalé.
for (const width of LARGEURS) test(`techniciens à ${width}px : Mes travaux, affectation, heures par technicien`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(`${T}my-work`);
  const zone = page.getByTestId("eam-my-work");
  await expect(zone.getByTestId("eam-my-work-item")).toHaveCount(4, { timeout: 30_000 });
  const cartes = await zone.getByTestId("eam-my-work-item").all();
  expect(cartes).toHaveLength(4);
  await expect(zone.getByText("Sans date prévue")).toBeVisible();
  const cadres = await Promise.all(cartes.map(cadre));
  for (const b of cadres) expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
  if (width < 768) {
    for (let i = 1; i < cadres.length; i++) expect(cadres[i].y).toBeGreaterThan(cadres[i - 1].y);
    const bouton = await cadre(zone.getByRole("button", { name: "Saisir mon temps" }).first());
    expect(bouton.height).toBeGreaterThanOrEqual(43.5);
  }
  await sansDebordement(page, "Mes travaux");
  await zone.getByRole("button", { name: "Saisir mon temps" }).first().click();
  await expect(page.getByRole("dialog")).toContainText("Saisir mon temps");
  await page.keyboard.press("Escape");

  await page.goto(`${T}orders&order=o2`);
  await expect(page.getByTestId("eam-order-operations").getByText("Affectée à Issa Ouédraogo").first()).toBeVisible();
  await page.getByRole("button", { name: /^Affecter 20\./ }).first().click();
  await expect(page.getByLabel("Technicien", { exact: true })).toHaveValue(/.+/);
  await page.keyboard.press("Escape");

  await page.goto("/maintenance/reporting?tab=technicians");
  const heures = page.getByTestId("eam-technician-hours");
  await expect(heures.getByRole("table", { name: "Heures par technicien" })).toBeVisible({ timeout: 30_000 });
  await expect(heures.getByText("Équipe de nuit (non rattaché)")).toBeVisible();
  await sansDebordement(page, "Rapports (heures par technicien)");
  expect(inconnues).toEqual([]);
});

// Lot E5 : la job card s'ouvre en aperçu PDF paysage et se télécharge en Excel, à toutes les largeurs.
for (const width of LARGEURS) test(`job card à ${width}px : aperçu PDF et Excel`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  const bouton = page.getByTestId("eam-job-card-preview");
  await expect(bouton).toBeVisible({ timeout: 30_000 });
  if (width < 768) expect((await cadre(bouton)).height).toBeGreaterThanOrEqual(43.5);
  await bouton.click();
  const apercu = page.getByRole("dialog");
  await expect(apercu).toContainText("Fiche d'intervention OT-2026-0003");
  await expect(apercu.locator("iframe, object, embed").first()).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(bouton).toBeFocused();
  const [fichier] = await Promise.all([page.waitForEvent("download"), page.getByTestId("eam-job-card-xlsx").click()]);
  expect(fichier.suggestedFilename()).toBe("job-card-OT-2026-0003.xlsx");
  await sansDebordement(page, "ordre avec job card");
  expect(inconnues).toEqual([]);
});

// Lot E6 : équipes et rotations dans les paramètres ; grille du mois au bureau, liste au téléphone (pas de grille imposée).
for (const width of LARGEURS) test(`équipes et rotations à ${width}px : cycle lisible, calendrier adapté, aucun motif d'absence`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const inconnues = await seedMaintenance(page);
  // R5 : la règle de disponibilité reste un paramètre ; équipes et cycles sont un onglet des Données de base.
  await page.goto("/maintenance/settings?tab=planning");
  await expect(page.getByLabel("Retirer les jours fériés RH de la capacité des équipes")).toBeChecked({ timeout: 30_000 });
  await page.getByRole("link", { name: "Ouvrir l'onglet Équipes" }).click();
  await expect(page).toHaveURL(/master-data\?tab=crews/);
  const zone = page.getByTestId("eam-crews");
  await expect(zone.getByRole("table", { name: "Cycles de rotation" })).toBeVisible({ timeout: 30_000 });
  await expect(zone.getByText("14 j à 12 h, 14 j de repos (28 jours)")).toBeVisible();
  const calendrier = page.getByTestId("eam-crew-calendar");
  if (width >= 768) {
    await expect(calendrier.getByRole("table", { name: "Calendrier de l'équipe" })).toBeVisible();
  } else {
    await expect(calendrier.getByRole("table")).toBeHidden();
    await expect(calendrier.locator("ul").getByText("Awa Traoré")).toBeVisible();
    await expect(calendrier.getByText(/absent$/).first()).toBeVisible();
  }
  await sansDebordement(page, "paramètres avec équipes");
  await zone.getByRole("button", { name: "Nouvelle équipe" }).click();
  const fenetre = page.getByRole("dialog");
  await fenetre.getByRole("button", { name: "Ajouter un membre" }).click();
  await expect(fenetre.getByLabel("Salarié 1")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(inconnues).toEqual([]);
});

test("E6 : affectation un jour d'absence signalée sans motif ; Mes travaux prévient le technicien", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(`${T}orders&order=o2`);
  await page.getByRole("button", { name: /^Affecter 20\./ }).first().click({ timeout: 30_000 });
  const fenetre = page.getByRole("dialog");
  await fenetre.getByLabel("Technicien", { exact: true }).selectOption({ label: "Issa Ouédraogo · absent" });
  await expect(fenetre.getByTestId("eam-assign-unavailable")).toHaveText("Issa Ouédraogo : absent ce jour-là.");
  await fenetre.getByLabel("Technicien", { exact: true }).selectOption({ label: "Mariam Kaboré" });
  await expect(fenetre.getByTestId("eam-assign-unavailable")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto(`${T}my-work`);
  await expect(page.getByTestId("eam-my-work-unavailable")).toHaveText(/repos le jour prévu/, { timeout: 30_000 });
  await sansDebordement(page, "Mes travaux avec indisponibilité");
  expect(inconnues).toEqual([]);
});
