import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gantt : périodes du calendrier, tableau figé, situations, opérations, ressources jusqu'aux techniciens, indicateurs.
const PLANNING = "/maintenance/transactions?tab=planning";

test("gantt : une échelle est une période du calendrier, la loupe élargit, les périodes s'ajoutent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt"), fenetre = page.getByTestId("eam-planning-window");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  const echelle = page.getByTestId("eam-gantt-scale"), reperes = page.getByTestId("eam-gantt-ticks").locator("span");
  await expect(echelle.getByRole("button", { name: "Mois" })).toHaveAttribute("aria-pressed", "true");
  const du = page.locator("#eam-planning-from");
  await du.fill("2027-03-10");
  // Mars entier, un jour par colonne, même si l'on choisit le 10.
  await expect(fenetre).toHaveText("01/03/2027 → 31/03/2027");
  await expect(reperes).toHaveCount(31);

  // « Période suivante » garde le début ; « Période précédente » garde la fin : le planning déjà lu reste à l'écran.
  await page.getByRole("button", { name: "Période suivante" }).click();
  await expect(fenetre).toHaveText("01/03/2027 → 30/04/2027");
  // La période ajoutée est aussitôt à l'écran.
  await expect(page.getByTestId("eam-gantt-month").last()).toBeInViewport();
  await page.getByRole("button", { name: "Période précédente" }).click();
  await expect(fenetre).toHaveText("01/02/2027 → 30/04/2027");

  // Le nom du mois affiché reste lisible, juste à droite du tableau figé, quand la frise défile.
  await page.evaluate(() => { document.querySelector('[data-testid="eam-gantt"]')!.parentElement!.scrollLeft = 200; });
  const mois = page.getByTestId("eam-gantt-month").first(), separateur = page.getByTestId("eam-gantt-separator");
  await expect.poll(async () => (await mois.boundingBox())!.x - (await separateur.boundingBox())!.x).toBeGreaterThan(0);
  await expect(mois).toContainText(/février 2027/i);

  const largeur = async () => (await gantt.boundingBox())!.width;
  const avant = await largeur();
  await page.getByRole("button", { name: "Agrandir" }).click();
  expect(await largeur()).toBeGreaterThan(avant);
  await page.getByRole("button", { name: "Réduire" }).click();
  await expect(page.getByRole("button", { name: "Réduire" })).toBeDisabled();

  await du.fill("2027-03-10");
  await echelle.getByRole("button", { name: "Semaine" }).click();
  await expect(reperes).toHaveCount(7);
  await expect(page.getByTestId("eam-gantt-ticks")).toContainText(/lun\.? \d{2}\/\d{2}/i);
  await echelle.getByRole("button", { name: "Trimestre" }).click();
  await expect(page.getByTestId("eam-gantt-ticks")).toContainText(/S\d+ · \d{2}\/\d{2}/);
  // Semestre : la fenêtre la plus longue que la base accepte, aucune période à ajouter.
  await echelle.getByRole("button", { name: "Semestre" }).click();
  await expect(reperes).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Période suivante" })).toBeDisabled();
});

test("gantt : tableau des ordres, situations, opérations, indicateur, légende et ressources", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  // En début de mois, l'ordre en retard appartient au mois d'avant : l'essai ne dépend pas du jour où il tourne.
  await page.getByRole("button", { name: "Période précédente" }).click();

  // Le tableau porte le numéro, l'objet, l'équipement et le statut ; la barre n'a plus de texte coupé.
  // Équipement et statut apparaissent quand on élargit le tableau.
  const separateur = page.getByTestId("eam-gantt-separator");
  await separateur.focus();
  for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowRight");
  await expect(separateur).toHaveAttribute("aria-valuenow", "33");
  for (const titre of ["N°", "Objet", "Équipement", "Statut"]) await expect(gantt.getByText(titre, { exact: true }).first()).toBeVisible();
  const ligne = gantt.getByTestId("eam-gantt-row").filter({ hasText: "OT-2026-0001" });
  await expect(ligne).toHaveAttribute("data-situation", "late");
  await expect(ligne.getByRole("button", { name: /^OT[A-Z]*-/ }).first()).toBeVisible();

  await gantt.getByRole("button", { name: /Afficher les opérations de/ }).first().click();
  await expect(gantt.getByTestId("eam-gantt-operation").first()).toContainText("Intervenir");

  await expect(gantt.getByTestId("eam-gantt-indicator-value").first()).toContainText(" h");
  await page.locator("#eam-gantt-indicator").selectOption("none");
  await expect(gantt.getByTestId("eam-gantt-indicator-value")).toHaveCount(0);
  await page.locator("#eam-gantt-indicator").selectOption("duration");
  await expect(gantt.getByTestId("eam-gantt-indicator-value").first()).toContainText(" j");

  const legende = page.getByRole("button", { name: "Légende" });
  await expect(legende).toHaveAttribute("aria-expanded", "false");
  await legende.click();
  await expect(page.locator("#eam-gantt-legend")).toContainText("En retard");
  await expect(page.getByTestId("eam-load-legend").first()).toContainText("Rouge : surcharge, plus de 100 %");

  // Ressources : sous la frise, « prévu / capacité » par colonne, puis un poste déplié jusqu'à ses techniciens.
  const ressources = page.getByTestId("eam-gantt-load");
  await expect(ressources.getByTestId("eam-gantt-load-cell").first()).toHaveText(/^[\d,]+\/[\d,]+$/);
  await expect(ressources.locator('[data-level="over"]').first()).toBeVisible();
  await page.getByRole("button", { name: "Voir les techniciens de MEC" }).click();
  await expect(ressources.getByTestId("eam-gantt-person")).toHaveCount(3);
  await expect(ressources.getByTestId("eam-gantt-person").last()).toContainText("hors équipe");
  await expect(ressources.getByTestId("eam-gantt-person").last()).toContainText("/—");
  // V508 : l'équipe dit quand elle travaille et quand elle se repose ; un jour de repos porte sa lettre, jamais une couleur seule.
  const equipe = ressources.getByTestId("eam-gantt-crew");
  await expect(equipe).toHaveCount(1);
  await expect(equipe.locator("[data-state=work]").first()).toContainText("travail");
  await expect(equipe.locator("[data-state=rest]").first()).toHaveAttribute("title", /Équipe A · repos : .+ → .+/);
  const issa = ressources.getByTestId("eam-gantt-person").nth(1);
  await expect(issa.locator("[data-off=rest]").first()).toHaveText("R");
  await expect(page.getByTestId("eam-gantt-crew-legend")).toContainText("Repos (R)");
  await expect(ressources).toContainText("12 h sans personne affectée");

  // Les deux cadres défilent ensemble : une colonne du bas reste sous la même colonne du haut.
  const ecart = () => page.evaluate(() => { const haut = document.querySelector('[data-testid="eam-gantt"]')!.parentElement!, bas = document.getElementById("eam-gantt-bottom-panel")!;
    return Math.abs(haut.scrollLeft - bas.scrollLeft); });
  await page.evaluate(() => { document.getElementById("eam-gantt-bottom-panel")!.scrollLeft = 0; });
  await expect.poll(ecart).toBeLessThanOrEqual(1);
  await page.evaluate(() => { document.querySelector('[data-testid="eam-gantt"]')!.parentElement!.scrollLeft = 120; });
  await expect.poll(ecart).toBeLessThanOrEqual(1);

  // Indicateurs : même axe du temps, choisis au clavier.
  await page.getByRole("tab", { name: "Ressources" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Indicateurs" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("eam-gantt-figure-rate").getByTestId("eam-gantt-bottom-total")).toHaveText(/^\d+ %$/);
  await expect(page.getByTestId("eam-gantt-figure-orders").getByTestId("eam-gantt-bottom-total")).not.toHaveText("0");
});

test("gantt : prévu et réel, ordres terminés de la fenêtre", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const demandes: Record<string, unknown>[] = [];
  page.on("request", (r) => { const j = r.postDataJSON?.() as { _action?: string; _data?: Record<string, unknown> } | null;
    if (j?._action === "read_planning" && j._data) demandes.push(j._data); });
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  expect(demandes.at(-1)).toMatchObject({ with_done: true });

  // L'ordre terminé de la fenêtre : situation « terminé en retard », barre du réalisé, heures prévues puis réelles.
  const fini = gantt.getByTestId("eam-gantt-row").filter({ hasText: "OT-2026-0900" });
  await expect(fini).toHaveAttribute("data-situation", "done_late");
  await expect(fini.getByTestId("eam-gantt-actual")).toHaveAttribute("title", /réalisé du .* au .*, 6/);
  await expect(fini.getByTestId("eam-gantt-actual-hours")).toContainText("6");
  await expect(gantt.getByTestId("eam-gantt-actual").first()).toBeVisible();

  // Sans le réel : une ligne par ordre, les ordres terminés disparaissent.
  await page.getByRole("button", { name: "Réglages d'affichage" }).click();
  await page.getByTestId("eam-gantt-actual-toggle").click();
  await expect(gantt.getByTestId("eam-gantt-actual")).toHaveCount(0);
  await expect(gantt.getByText("OT-2026-0900")).toHaveCount(0);
});

test("charge des postes : tableau aux standards, un poste s'ouvre à côté", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANNING);
  const tableau = page.getByRole("table", { name: "Charge des postes de travail" });
  await expect(tableau).toBeVisible({ timeout: 30_000 });
  for (const titre of ["Poste", "Taux de charge", "Charge", "Capacité", "Heures libres", "Jour le plus chargé", "Jours surchargés"])
    await expect(tableau.getByRole("columnheader", { name: titre, exact: true })).toBeVisible();
  // Tri par le menu de l'en-tête, comme partout.
  await page.getByTestId("grid-head-planning-load-center").click();
  await page.getByRole("button", { name: "Décroissant" }).click();
  await page.keyboard.press("Escape");
  // Le menu rend le focus à son en-tête en se fermant : on l'attend avant d'ouvrir un poste.
  await expect(page.getByTestId("grid-head-planning-load-center")).toBeFocused();
  await expect(tableau.locator("tbody tr").first()).toContainText("MEC");

  const poste = page.getByRole("button", { name: "MEC — Mécanique", exact: true });
  await poste.click();
  const fiche = page.getByTestId("eam-center-panel");
  await expect(fiche.getByRole("heading", { name: /Charge de MEC/ })).toBeFocused();
  await expect(fiche.getByTestId("eam-chart-load").locator(".recharts-bar-rectangle path").first()).toBeVisible();
  await expect(fiche.getByTestId("eam-chart-load")).toContainText("Au-delà de la capacité");
  await expect(fiche.getByRole("table", { name: "Opérations du poste" }).locator("tbody tr").first()).toContainText("OT-");
  await fiche.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(fiche).toHaveCount(0);
  await expect(poste).toBeFocused();
});

test("ressources : un seul ascenseur horizontal, des dates dans l'en-tête, et la raison d'un bloc vide", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  // Aucun poste chargé : les opérations n'ont ni poste ni jour, comme dans une société qui démarre.
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, async (r) => {
    if ((r.request().postDataJSON() as { _action: string })._action !== "read_planning") return r.fallback();
    const jours = Array.from({ length: 62 }, (_, i) => ({ day: new Date(Date.now() + (i - 31) * 864e5).toISOString().slice(0, 10), capacity: 8, load: 0 }));
    const o = { title: "Vidange du réducteur", status: "released", priority: "medium", equipment_id: "e0", equipment_code: "EQ-0001", version: 1, requires_shutdown: false, planned_start: new Date().toISOString().slice(0, 10), planned_end: null, planned_hours: 4 };
    return r.fulfill({ json: { from: "", to: "", conflicts: [], shutdowns: [], calendars: [], baselines: [], done_orders: [],
      work_centers: ["MEC", "ELE"].map((c) => ({ work_center_id: c, code: c, name: c === "MEC" ? "Mécanique" : "Électricité", days: jours })),
      orders: [{ ...o, id: "a", number: "OT-1", operations: [{ id: "a1", seq: 10, work_center_id: null, planned_hours: 4, scheduled_on: null }] }, { ...o, id: "b", number: "OT-2", planned_start: null, operations: [{ id: "b1", seq: 10, work_center_id: "MEC", planned_hours: 2, scheduled_on: null }] }] } });
  });
  await page.goto("/maintenance/transactions?tab=planning");
  const bas = page.locator("#eam-gantt-bottom-panel"), vide = page.getByTestId("eam-gantt-load-empty");
  await expect(vide).toContainText("Aucun poste n'a d'heures prévues sur cette période.");
  await expect(vide).toContainText("1 opération(s) sans poste de travail actif");
  await expect(vide).toContainText("1 opération(s) sans jour, dans un ordre sans date");
  await expect(bas).toHaveCSS("overflow-x", "hidden");
  await expect(bas).toContainText(/1\s*2\s*3\s*4/);
  await bas.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/gantt-ressources-vide.png" });

  await page.getByRole("button", { name: "Montrer aussi les 2 poste(s) sans heure prévue" }).click();
  await expect(bas.getByTestId("eam-gantt-load-row")).toHaveCount(2);
  // La molette horizontale du bas déplace les deux cadres.
  const gauche = () => page.evaluate(() => [document.querySelector('[data-testid="eam-gantt"]')!.parentElement!.scrollLeft, document.getElementById("eam-gantt-bottom-panel")!.scrollLeft]);
  // Départ fixe : en début de mois, la frise s'ouvre déjà calée à gauche.
  await page.evaluate(() => { document.querySelector('[data-testid="eam-gantt"]')!.parentElement!.scrollLeft = 200; });
  await expect.poll(async () => (await gauche())[1]).toBeGreaterThan(0);
  const [avant] = await gauche();
  await bas.hover();
  await page.mouse.wheel(-120, 0);
  await expect.poll(async () => (await gauche())[0]).toBeLessThan(avant);
  await expect.poll(async () => { const [h, b] = await gauche(); return Math.abs(h - b); }).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "test-results/gantt-ressources-postes.png" });
  await page.getByRole("button", { name: "Masquer les 2 poste(s) sans heure prévue" }).click();
  await expect(vide).toBeVisible();
});
