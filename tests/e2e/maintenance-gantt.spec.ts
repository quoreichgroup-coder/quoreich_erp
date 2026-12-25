import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gantt en lecture : tableau des ordres, frise à deux niveaux, situations, périodes ajoutées, opérations, ressources.
const PLANNING = "/maintenance/transactions?tab=planning";

test("gantt : l'échelle choisit la fenêtre, la loupe élargit, les périodes s'ajoutent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const fenetres: { from: string; to: string }[] = [];
  page.on("request", (r) => { const j = r.postDataJSON?.() as { _action?: string; _data?: { from: string; to: string } } | null;
    if (j?._action === "read_planning" && j._data) fenetres.push(j._data); });
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  const jours = (f: { from: string; to: string }) => Math.round((Date.parse(f.to) - Date.parse(f.from)) / 864e5) + 1;
  const echelle = page.getByTestId("eam-gantt-scale");
  await expect(echelle.getByRole("button", { name: "Semaine" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("eam-gantt-ticks")).toContainText(/S\d+ · \d{2}\/\d{2}/);

  // Jour : deux semaines, un repère par jour avec l'initiale du jour.
  await echelle.getByRole("button", { name: "Jour" }).click();
  await expect.poll(() => jours(fenetres.at(-1)!)).toBe(14);
  await expect(page.getByTestId("eam-gantt-ticks").locator("span")).toHaveCount(14);
  await expect(page.locator("#eam-planning-weeks")).toHaveValue("2");

  const largeur = async () => (await gantt.boundingBox())!.width;
  const avant = await largeur();
  await page.getByRole("button", { name: "Agrandir" }).click();
  expect(await largeur()).toBeGreaterThan(avant);
  await page.getByRole("button", { name: "Réduire" }).click();
  await expect(page.getByRole("button", { name: "Réduire" })).toBeDisabled();

  // « Période suivante » garde le début ; « Période précédente » garde la fin.
  const depart = fenetres.at(-1)!;
  await page.getByRole("button", { name: "Période suivante" }).click();
  await expect.poll(() => fenetres.at(-1)!.to > depart.to && fenetres.at(-1)!.from === depart.from).toBe(true);
  const milieu = fenetres.at(-1)!;
  await page.getByRole("button", { name: "Période précédente" }).click();
  await expect.poll(() => fenetres.at(-1)!.from < milieu.from && fenetres.at(-1)!.to === milieu.to).toBe(true);

  // Trimestre : six mois, la fenêtre la plus longue que la base accepte.
  await echelle.getByRole("button", { name: "Trimestre" }).click();
  await expect.poll(() => jours(fenetres.at(-1)!)).toBe(182);
});

test("gantt : tableau des ordres, situations, opérations, indicateur, légende et ressources", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });

  // Le tableau porte le numéro, l'objet, l'équipement et le statut ; la barre n'a plus de texte coupé.
  for (const titre of ["N°", "Objet", "Équipement", "Statut"]) await expect(gantt.getByText(titre, { exact: true }).first()).toBeVisible();
  const ligne = gantt.getByTestId("eam-gantt-row").first();
  await expect(ligne).toHaveAttribute("data-situation", /^(late|in_progress|released|draft)$/);
  await expect(ligne.getByRole("button", { name: /^OT[A-Z]*-/ }).first()).toBeVisible();

  await gantt.getByRole("button", { name: /Afficher les opérations de/ }).first().click();
  await expect(gantt.getByTestId("eam-gantt-operation").first()).toContainText("Intervenir");

  await expect(gantt.getByTestId("eam-gantt-indicator-value")).toHaveCount(0);
  await page.locator("#eam-gantt-indicator").selectOption("duration");
  await expect(gantt.getByTestId("eam-gantt-indicator-value").first()).toContainText(" j");

  const legende = page.getByRole("button", { name: "Légende" });
  await expect(legende).toHaveAttribute("aria-expanded", "false");
  await legende.click();
  await expect(page.locator("#eam-gantt-legend")).toContainText("En retard");
  await expect(page.locator("#eam-gantt-legend")).toContainText("Poste en surcharge");

  // Ressources : dans le même cadre que la frise, en « prévu / capacité » par période.
  const ressources = page.getByTestId("eam-gantt-frame").getByTestId("eam-gantt-load");
  await expect(ressources).toContainText("heures prévues / capacité");
  const tous = page.getByTestId("eam-gantt-load-all");
  if (await tous.count()) await tous.click();
  await expect(ressources.getByTestId("eam-gantt-load-cell").first()).toHaveText(/^(—|[\d,]+)\/[\d,]+$/);

  // Le séparateur du tableau se déplace au clavier.
  const separateur = page.getByTestId("eam-gantt-separator");
  const valeur = Number(await separateur.getAttribute("aria-valuenow"));
  await separateur.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(separateur).toHaveAttribute("aria-valuenow", String(valeur - 1));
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

  const bascule = page.getByTestId("eam-gantt-actual-toggle");
  await expect(bascule).toHaveAttribute("aria-pressed", "true");
  // L'ordre terminé de la fenêtre : situation « terminé en retard », barre du réalisé, heures prévues puis réelles.
  const fini = gantt.getByTestId("eam-gantt-row").filter({ hasText: "OT-2026-0900" });
  await expect(fini).toHaveAttribute("data-situation", "done_late");
  await expect(fini.getByTestId("eam-gantt-actual")).toHaveAttribute("title", /réalisé du .* au .*, 6/);
  await expect(fini.getByTestId("eam-gantt-actual-hours")).toContainText("6");
  await expect(gantt.getByTestId("eam-gantt-actual").first()).toBeVisible();

  // Sans le réel : une ligne par ordre, les ordres terminés disparaissent.
  await bascule.click();
  await expect(gantt.getByTestId("eam-gantt-actual")).toHaveCount(0);
  await expect(gantt.getByText("OT-2026-0900")).toHaveCount(0);
});
