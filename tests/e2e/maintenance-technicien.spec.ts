import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gestion des travaux, lot WM-3 (V468) : « Mes travaux » (démarrer, terminer, outils de la carte, clôture proposée),
// début et fin dans la saisie du temps, contrôles de clôture et dommage d'une panne.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const MES_TRAVAUX = "/maintenance/transactions?tab=my-work";

for (const largeur of [390, 1440]) {
  test(`Mes travaux à ${largeur}px : démarrer, puis terminer avec le début gardé ; la clôture est proposée`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(MES_TRAVAUX);
    const cartes = page.getByTestId("eam-my-work-item");
    await expect(cartes).toHaveCount(4, { timeout: 30_000 });
    // Une seule action en avant par carte : « Démarrer » tant que l'opération ne l'est pas, « Terminer » ensuite.
    await expect(cartes.nth(0).getByRole("button", { name: "Démarrer", exact: true })).toBeVisible();
    await expect(cartes.nth(0).getByRole("button", { name: "Terminer", exact: true })).toHaveCount(0);
    await expect(cartes.nth(1).getByTestId("eam-my-work-facts")).toContainText("Équipement à l’arrêt");
    await expect(cartes.nth(1).getByTestId("eam-my-work-facts")).toContainText("Démarrée le");
    await expect(cartes.nth(0).getByRole("button", { name: "Sortir des pièces (1)" })).toBeVisible();
    await expect(cartes.nth(3).getByRole("button", { name: "Saisir les contrôles (1)" })).toBeVisible();
    for (const bouton of await cartes.nth(0).getByRole("button").all()) expect((await bouton.boundingBox())!.height).toBeGreaterThanOrEqual(largeur === 390 ? 44 : 36);
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);

    const [demarrage] = await Promise.all([envoi(page, "start_operation"), cartes.nth(0).getByRole("button", { name: "Démarrer", exact: true }).click()]);
    expect(demarrage).toMatchObject({ id: "o1", operation_id: "op1", expected_version: 1 });
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Opération démarrée" })).toBeVisible();

    await cartes.nth(1).getByRole("button", { name: "Terminer", exact: true }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("heading")).toContainText("Terminer OT-2026-0003");
    await expect(d.getByLabel("Début des travaux")).not.toHaveValue("");
    await expect(d.getByTestId("eam-my-span-span")).toContainText("Durée entre début et fin : 2 h");
    // Opération terminée : pas de travail restant à saisir.
    await expect(d.getByLabel("Travail restant (heures)")).toHaveCount(0);
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
    expect(temps).toMatchObject({ id: "o2", operation_id: "op2", final: true });
    expect(temps.hours, "la durée se déduit du début et de la fin").toBeUndefined();
    expect(typeof temps.started_at).toBe("string");
    expect(typeof temps.ended_at).toBe("string");
    // Dernière opération de l'ordre : la clôture technique est proposée.
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("Toutes les opérations de l’ordre OT-2026-0003 sont terminées");
    await question.getByRole("button").last().click();
    await expect(page).toHaveURL(/order=o2/);
    expect(inconnues).toEqual([]);
  });
}

test("Mes travaux : la job card s'ouvre depuis la carte ; un temps partiel garde le travail restant", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(MES_TRAVAUX);
  const carte = page.getByTestId("eam-my-work-item").nth(2);
  await carte.getByRole("button", { name: "Job card", exact: true }).click({ timeout: 30_000 });
  const apercu = page.getByRole("dialog").filter({ hasText: "Fiche d'intervention" });
  await expect(apercu).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(apercu).toBeHidden();

  await carte.getByRole("button", { name: "Saisir mon temps" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#eam-my-hours").fill("1,5");
  await d.getByLabel("Travail restant (heures)").fill("abc");
  await expect(d.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await d.getByLabel("Travail restant (heures)").fill("2,5");
  const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(temps).toMatchObject({ hours: 1.5, remaining_hours: 2.5, final: false });
  expect(inconnues).toEqual([]);
});

test("saisie du temps de l'ordre : fin avant début refusée à l'écran, début et fin envoyés", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Saisir du temps", exact: true }).click({ timeout: 30_000 });
  const d = page.getByRole("dialog");
  await d.locator("#eam-confirm-op").selectOption("op2");
  await d.getByLabel("Début des travaux").fill("2026-12-20T10:00");
  await d.getByLabel("Fin des travaux").fill("2026-12-20T09:00");
  await expect(d.getByTestId("eam-confirm-span-span")).toContainText("La fin doit suivre le début");
  await expect(d.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await d.getByLabel("Fin des travaux").fill("2026-12-20T11:30");
  await expect(d.getByTestId("eam-confirm-span-span")).toContainText("1,5 h");
  const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(temps.hours).toBeUndefined();
  expect(typeof temps.started_at).toBe("string");
  expect(inconnues).toEqual([]);
});

for (const largeur of [390, 1440]) {
  test(`clôture technique à ${largeur}px : panne bloquée sans dommage ni cause, avertissement gardé`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=orders&order=o14");
    await page.getByTestId("eam-order-actions").getByRole("button", { name: "Clôture technique", exact: true }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    await expect(d.getByTestId("eam-close-blocked")).toContainText("Panne : dommage et cause à renseigner");
    await expect(d.getByTestId("eam-close-warnings")).toContainText("Pièces prévues non sorties (GRAISSE-EP2)");
    await d.locator("#eam-close-notes").fill("Roulement remplacé");
    await d.locator("#eam-close-condition").selectOption({ index: 1 });
    const cloturer = d.getByRole("button", { name: "Clôturer", exact: true });
    await expect(cloturer).toBeDisabled();
    await d.locator("#eam-close-cause").selectOption("r3");
    await expect(cloturer).toBeDisabled();
    await d.locator("#eam-close-damage").selectOption("r4");
    // Dommage et cause choisis : le blocage tombe, l'avertissement reste et n'empêche pas de clore.
    await expect(d.getByTestId("eam-close-blocked")).toHaveCount(0);
    await expect(d.getByTestId("eam-close-warnings")).toBeVisible();
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "close_technical"), cloturer.click()]);
    expect(donnees).toMatchObject({ id: "o14", cause_id: "r3", damage_id: "r4", closing_notes: "Roulement remplacé" });
    expect(inconnues).toEqual([]);
  });
}

test("paramètres : les contrôles de clôture se règlent à part de ceux de la libération", async ({ page }) => {
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/settings");
  const zone = page.getByTestId("eam-release-checks");
  await expect(zone.getByRole("heading", { name: "Avant la clôture technique" })).toBeVisible({ timeout: 30_000 });
  const panne = zone.getByLabel("Rigueur du contrôle : Dommage et cause renseignés pour une panne");
  await expect(panne).toContainText("Ne pas contrôler");
  await panne.click();
  const [donnees] = await Promise.all([envoi(page, "save_release_check"), page.getByRole("option", { name: "Bloquer" }).click()]);
  expect(donnees).toMatchObject({ check: "close_failure", mode: "block", expected_version: 0 });
  expect(inconnues).toEqual([]);
});

for (const largeur of [390, 1440]) {
  test(`paramètres à ${largeur}px : six rubriques numérotées, dans l'ordre de mise en route`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/settings");
    const sommaire = page.getByTestId("eam-settings-summary");
    await expect(sommaire.getByRole("link")).toHaveText(["1. Données de base", "2. Ordres de travail", "3. Exécution et préventif",
      "4. Comptabilisation", "5. Planification et équipes", "6. Garanties"], { timeout: 30_000 });
    // Chaque carte est sous sa rubrique : les référentiels et les types d'avis d'abord, la libération avec les ordres.
    const base = page.getByRole("region", { name: "1. Données de base" });
    await expect(base.getByText("Référentiels", { exact: true })).toBeVisible();
    await expect(base.getByTestId("eam-notice-types")).toBeVisible();
    const ordres = page.getByRole("region", { name: "2. Ordres de travail" });
    await expect(ordres.getByText("Libération des ordres", { exact: true })).toBeVisible();
    await expect(ordres.getByTestId("eam-release-checks")).toBeVisible();
    await sommaire.getByRole("link", { name: "6. Garanties" }).click();
    await expect(page.getByRole("heading", { name: "6. Garanties" })).toBeInViewport();
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}
