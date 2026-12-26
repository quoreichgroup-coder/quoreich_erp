import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gestion des travaux, lot WM-2 (V467) : fil d'étapes de l'ordre, fin prévue, jour et personne par opération,
// constats avant libération (avertir ou bloquer), « Libérer et imprimer », réglage des contrôles par société.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const ordre = (id: string) => `/maintenance/transactions?tab=orders&order=${id}`;

for (const largeur of [390, 1440]) {
  test(`ordre brouillon à ${largeur}px : le fil d'étapes dit où en est l'ordre, sans débordement`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(ordre("o0"));
    const fil = page.getByTestId("eam-order-steps");
    await expect(fil).toBeVisible({ timeout: 30_000 });
    await expect(fil.getByRole("listitem")).toHaveCount(6);
    await expect(fil.locator('[aria-current="step"]')).toContainText("Libéré");
    await expect(fil.locator('[data-state="done"]')).toHaveCount(2);
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}

test("préparation : fin prévue, jour et personne de l'opération partent avec l'ordre", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(ordre("o0"));
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Modifier", exact: true }).click({ timeout: 30_000 });
  const d = page.getByRole("dialog");
  await d.locator("#eam-order-start").fill("2027-02-01");
  const enregistrer = d.getByRole("button", { name: "Enregistrer", exact: true });
  // Fin avant le début : l'enregistrement est refusé à l'écran, avant la base.
  await d.locator("#eam-order-end").fill("2027-01-31");
  await expect(enregistrer).toBeDisabled();
  await d.locator("#eam-order-end").fill("2027-02-03");
  await d.getByLabel("Jour prévu (op. 1)").fill("2027-02-02");
  await d.getByLabel("Personne (op. 1)").selectOption({ label: "M-002 · Issa Ouédraogo · MEC" });
  const [donnees] = await Promise.all([envoi(page, "save_order"), enregistrer.click()]);
  expect(donnees).toMatchObject({ planned_start: "2027-02-01", planned_end: "2027-02-03" });
  expect((donnees.operations as Record<string, unknown>[])[0]).toMatchObject({ scheduled_on: "2027-02-02", assigned_to: "u-issa" });
  expect(inconnues).toEqual([]);
});

test("libération avec avertissements : les constats sont montrés, « Libérer et imprimer » ouvre la job card", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(ordre("o18"));
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Libérer", exact: true }).click({ timeout: 30_000 });
  const constats = page.getByTestId("eam-release-findings");
  await expect(constats.getByTestId("eam-release-warnings").getByRole("listitem")).toHaveCount(2);
  await expect(constats).toContainText("Pièces non disponibles (JOINT)");
  await expect(constats.getByTestId("eam-release-blocked")).toHaveCount(0);
  const [donnees] = await Promise.all([envoi(page, "release_order"), constats.getByRole("button", { name: "Libérer et imprimer" }).click()]);
  expect(donnees).toMatchObject({ id: "o18" });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Ordre libéré" })).toBeVisible();
  // L'ordre relu est libéré : l'aperçu de la job card s'ouvre seul, sans autre geste.
  await expect(page.getByRole("dialog").filter({ hasText: "OT-2026-0019" })).toBeVisible({ timeout: 30_000 });
  expect(inconnues).toEqual([]);
});

test("libération bloquée : le manque est nommé, aucune libération ne part", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const inconnues = await seedMaintenance(page);
  let liberations = 0;
  page.on("request", (r) => { if (/\/rpc\/maintenance(\?|$)/.test(r.url()) && (r.postDataJSON() as { _action?: string })?._action === "release_order") liberations += 1; });
  await page.goto(ordre("o6"));
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Libérer", exact: true }).click({ timeout: 30_000 });
  const constats = page.getByTestId("eam-release-findings");
  await expect(constats.getByRole("heading", { name: "Libération bloquée" })).toBeVisible();
  await expect(constats.getByTestId("eam-release-blocked")).toContainText("Personne non affectée (opération 10)");
  await expect(constats.getByRole("button", { name: "Libérer", exact: true })).toHaveCount(0);
  await expect(constats.getByRole("button", { name: "Libérer et imprimer" })).toHaveCount(0);
  expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
  await constats.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(constats).toHaveCount(0);
  expect(liberations).toBe(0);
  expect(inconnues).toEqual([]);
});

test("ordre sans constat : la libération part directement, sans fenêtre de plus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(ordre("o12"));
  const [donnees] = await Promise.all([envoi(page, "release_order"),
    page.getByTestId("eam-order-actions").getByRole("button", { name: "Libérer", exact: true }).click({ timeout: 30_000 })]);
  expect(donnees).toMatchObject({ id: "o12" });
  await expect(page.getByTestId("eam-release-findings")).toHaveCount(0);
  expect(inconnues).toEqual([]);
});

for (const largeur of [390, 1440]) {
  test(`paramètres à ${largeur}px : chaque contrôle se règle seul (ne pas contrôler, avertir, bloquer)`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/settings?tab=orders");
    const zone = page.getByTestId("eam-release-checks");
    await expect(zone).toBeVisible({ timeout: 30_000 });
    await expect(zone.getByRole("combobox")).toHaveCount(11);
    // Réglages de la société : affectation bloquante, dates en avertissement, le reste non contrôlé.
    await expect(zone.getByLabel("Rigueur du contrôle : Personne affectée à chaque opération")).toContainText("Bloquer");
    await expect(zone.getByLabel("Rigueur du contrôle : Début et fin prévus saisis")).toContainText("Avertir");
    const pieces = zone.getByLabel("Rigueur du contrôle : Pièces prévues disponibles au dépôt");
    await expect(pieces).toContainText("Ne pas contrôler");
    await pieces.click();
    const [donnees] = await Promise.all([envoi(page, "save_release_check"), page.getByRole("option", { name: "Avertir" }).click()]);
    expect(donnees).toMatchObject({ check: "parts", mode: "warn", expected_version: 0 });
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Contrôle enregistré" })).toBeVisible();
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}

test("sans le droit de paramétrer, les contrôles se lisent mais ne se règlent pas", async ({ page }) => {
  const inconnues = await seedMaintenance(page, ["maintenance.settings"]);
  await page.goto("/maintenance/settings?tab=orders");
  const zone = page.getByTestId("eam-release-checks");
  await expect(zone).toBeVisible({ timeout: 30_000 });
  for (const liste of await zone.getByRole("combobox").all()) await expect(liste).toBeDisabled();
  expect(inconnues).toEqual([]);
});
