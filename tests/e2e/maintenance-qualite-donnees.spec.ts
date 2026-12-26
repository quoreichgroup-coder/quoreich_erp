import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Lot B (V469) : champs attendus par type d'avis, fiche incomplète signalée, toute la fiche corrigée au même endroit,
// ordre corrigé en brouillon puis en-tête seulement après libération.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);

for (const largeur of [390, 1440]) {
  test(`avis à ${largeur}px : fiche incomplète signalée, puis complétée en une seule fenêtre`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=notifications");
    const ligne = page.locator("tr").filter({ hasText: "AVM-2026-0002" });
    await expect(ligne.getByTestId("eam-notification-incomplete")).toHaveText("À compléter : description, symptôme", { timeout: 30_000 });
    await page.getByTestId("eam-notification-open-AVM-2026-0002").click();
    const fiche = page.getByTestId("eam-notification-sheet");
    await expect(fiche.getByTestId("eam-notification-missing")).toContainText("avant de qualifier l’avis ou de créer l’ordre");
    await fiche.getByRole("button", { name: "Modifier", exact: true }).click();
    const d = page.getByRole("dialog", { name: "Modifier l’avis AVM-2026-0002" });
    // Équipement, dates souhaitées, dommage et cause se corrigent ici aussi ; rien n'est changé, rien ne s'enregistre.
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await expect(d.getByLabel("Équipement", { exact: true })).toBeEnabled();
    await d.getByLabel("Description").fill("Bruit au palier côté accouplement");
    await d.getByLabel("Début souhaité").fill("2030-02-10");
    await d.getByLabel("Fin souhaitée").fill("2030-02-01");
    await expect(d.getByRole("alert").filter({ hasText: "La fin souhaitée précède" })).toBeVisible();
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await d.getByLabel("Fin souhaitée").fill("2030-02-12");
    await d.getByLabel("Dommage").selectOption({ label: "Fuite" });
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "update_notification"), d.getByRole("button", { name: "Enregistrer" }).click()]);
    // Seules les valeurs changées partent.
    expect(donnees).toMatchObject({ id: "n1", description: "Bruit au palier côté accouplement", desired_start: "2030-02-10", desired_end: "2030-02-12", damage_id: "r4" });
    for (const cle of ["title", "priority", "equipment_id", "observed_at", "breakdown"]) expect(donnees).not.toHaveProperty(cle);
    expect(inconnues).toEqual([]);
  });

  test(`ordre libéré à ${largeur}px : l'en-tête se corrige, la préparation non`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=orders&order=o1");
    const barre = page.getByTestId("eam-order-actions");
    await barre.getByRole("button", { name: "Plus d'actions" }).click({ timeout: 30_000 });
    await expect(page.getByRole("menuitem", { name: "Modifier", exact: true })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Modifier l’en-tête" }).click();
    const d = page.getByRole("dialog", { name: "Modifier l’ordre OT-2026-0002" });
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await d.getByLabel("Objet").fill("Vidange et filtres 500 h, moteur 2");
    await d.getByLabel("Description").fill("Huile 15W40");
    const [donnees] = await Promise.all([envoi(page, "save_order"), d.getByRole("button", { name: "Enregistrer" }).click()]);
    expect(donnees).toMatchObject({ id: "o1", title: "Vidange et filtres 500 h, moteur 2", description: "Huile 15W40" });
    // Aucune ligne n'est renvoyée : la base refuserait de toucher à la préparation d'un ordre libéré.
    for (const cle of ["operations", "materials", "planned_start"]) expect(donnees).not.toHaveProperty(cle);
    expect(inconnues).toEqual([]);
  });
}

test("avis déjà converti : objet, équipement et dates figés, description corrigeable", async ({ page }) => {
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByTestId("eam-notification-open-AVM-2026-0003").click({ timeout: 30_000 });
  await page.getByTestId("eam-notification-sheet").getByRole("button", { name: "Modifier", exact: true }).click();
  const d = page.getByRole("dialog", { name: "Modifier l’avis AVM-2026-0003" });
  for (const champ of ["Objet", "Équipement", "Type d’avis", "Priorité", "Constaté le", "Début souhaité"]) await expect(d.getByLabel(champ, { exact: true })).toBeDisabled();
  await d.getByLabel("Description").fill("Joint usé");
  const [donnees] = await Promise.all([envoi(page, "update_notification"), d.getByRole("button", { name: "Enregistrer" }).click()]);
  expect(Object.keys(donnees)).not.toContain("title");
  expect(donnees).toMatchObject({ id: "n2", description: "Joint usé" });
  expect(inconnues).toEqual([]);
});

test("paramètres : champs attendus d'un type, puis contrôles de l'ordre", async ({ page }) => {
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/settings");
  const types = page.getByTestId("eam-notice-types").getByRole("table");
  await expect(types).toContainText("Attendus : description", { timeout: 30_000 });
  await types.locator("tbody tr").filter({ hasText: "PAN" }).getByRole("button", { name: "Modifier" }).click();
  const d = page.getByRole("dialog");
  // Sans champ attendu, il n'y a pas de rigueur à choisir.
  await expect(d.getByLabel("Si un champ manque")).toHaveCount(0);
  await d.getByRole("checkbox", { name: "symptôme" }).click();
  await d.getByLabel("Si un champ manque").selectOption("block");
  const [donnees] = await Promise.all([envoi(page, "save_notification_type"), d.getByRole("button", { name: "Enregistrer" }).click()]);
  expect(donnees).toMatchObject({ code: "PAN", required_fields: ["symptom"], required_mode: "block" });
  await page.getByRole("tab", { name: "Ordres de travail" }).click();
  const controles = page.getByTestId("eam-release-checks");
  for (const nom of ["Description de l’ordre saisie", "Durée prévue sur chaque opération", "Effectif sur chaque opération"]) await expect(controles.getByText(nom, { exact: true })).toBeVisible();
  expect(inconnues).toEqual([]);
});
