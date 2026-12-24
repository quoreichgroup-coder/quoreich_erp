import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gantt en lecture : échelle, loupe, périodes ajoutées, opérations dépliées, indicateur, légende, charge sur le même axe.
const PLANNING = "/maintenance/transactions?tab=planning";

test("gantt : échelle, loupe et périodes ajoutées sans remplacer la fenêtre", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  const fenetres: { from: string; to: string }[] = [];
  page.on("request", (r) => { const j = r.postDataJSON?.() as { _action?: string; _data?: { from: string; to: string } } | null;
    if (j?._action === "read_planning" && j._data) fenetres.push(j._data); });
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });
  const largeur = async () => (await gantt.boundingBox())!.width;
  const avant = await largeur();
  await page.getByRole("button", { name: "Agrandir" }).click();
  expect(await largeur()).toBeGreaterThan(avant);
  await page.getByRole("button", { name: "Réduire" }).click();
  await expect(page.getByRole("button", { name: "Réduire" })).toBeDisabled();

  await page.locator("#eam-gantt-scale").selectOption("month");
  await expect(page.locator("#eam-gantt-scale")).toHaveValue("month");

  // « Période suivante » garde le début ; « Période précédente » garde la fin.
  const depart = fenetres.at(-1)!;
  await page.getByRole("button", { name: "Période suivante" }).click();
  await expect.poll(() => fenetres.at(-1)!.to > depart.to && fenetres.at(-1)!.from === depart.from).toBe(true);
  const milieu = fenetres.at(-1)!;
  await page.getByRole("button", { name: "Période précédente" }).click();
  await expect.poll(() => fenetres.at(-1)!.from < milieu.from && fenetres.at(-1)!.to === milieu.to).toBe(true);
});

test("gantt : opérations dépliées, indicateur, légende, charge et séparateur", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(PLANNING);
  const gantt = page.getByTestId("eam-gantt");
  await expect(gantt).toBeVisible({ timeout: 30_000 });

  const deplier = gantt.getByRole("button", { name: /Afficher les opérations de/ }).first();
  await deplier.click();
  await expect(gantt.getByTestId("eam-gantt-operation").first()).toContainText("Intervenir");

  await expect(gantt.getByTestId("eam-gantt-indicator-value")).toHaveCount(0);
  await page.locator("#eam-gantt-indicator").selectOption("duration");
  await expect(gantt.getByTestId("eam-gantt-indicator-value").first()).toContainText(" j");

  const legende = page.getByRole("button", { name: "Légende" });
  await expect(legende).toHaveAttribute("aria-expanded", "false");
  await legende.click();
  await expect(page.locator("#eam-gantt-legend")).toContainText("Poste en surcharge");

  // La charge des postes est dans le même cadre que les barres : même axe, même défilement horizontal.
  await expect(page.getByTestId("eam-gantt-frame").getByTestId("eam-gantt-load")).toBeVisible();

  // Le séparateur se déplace au clavier.
  const separateur = page.getByTestId("eam-gantt-separator");
  const valeur = Number(await separateur.getAttribute("aria-valuenow"));
  await separateur.focus();
  await page.keyboard.press("ArrowRight");
  await expect(separateur).toHaveAttribute("aria-valuenow", String(valeur + 1));
});
