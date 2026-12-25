import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gestion des travaux, lot WM-1 (V466) : type d'avis à la déclaration, panne dès l'avis, dates souhaitées selon la priorité,
// clôture d'un avis sans ordre, paramétrage des types et des délais, export des ordres réservé au droit d'export.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
/** Données envoyées à la fonction `maintenance` pour une action, au moment où le geste part. */
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const AVIS = "/maintenance/transactions?tab=notifications";

for (const largeur of [390, 1440]) {
  test(`déclaration à ${largeur}px : le type vient d'abord, la panne et les dates souhaitées en découlent`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(AVIS);
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    const type = d.getByLabel("Type d’avis");
    // Le type par défaut de la société est proposé : rien à choisir pour une simple demande.
    await expect(type).toHaveValue("ty-dem");
    await expect(d.getByRole("switch", { name: "L’équipement est à l’arrêt" })).toHaveCount(0);
    await expect(d.getByTestId("eam-notify-desired")).toHaveCount(0);

    await type.selectOption({ label: "Panne" });
    const arret = d.getByRole("switch", { name: "L’équipement est à l’arrêt" });
    await expect(arret).toHaveAttribute("aria-checked", "true");
    await expect(d.getByLabel("Début de l’arrêt")).toBeVisible();
    // Seule la priorité urgente a un délai paramétré : les dates souhaitées n'apparaissent que pour elle.
    await d.locator("#eam-notify-priority").selectOption("urgent");
    await expect(d.getByTestId("eam-notify-desired")).toContainText("Dates souhaitées selon la priorité");

    const declarer = d.getByRole("button", { name: "Déclarer", exact: true });
    await expect(declarer).toBeDisabled();
    await d.locator("#eam-notify-equipment").selectOption("e3");
    await d.locator("#eam-notify-title").fill("Moteur bloqué");
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "notify"), declarer.click()]);
    expect(donnees.type_id).toBe("ty-pan");
    expect(donnees.breakdown).toBe(true);
    expect(typeof donnees.breakdown_start).toBe("string");
    expect(typeof donnees.observed_at).toBe("string");
    await expect(toast(page, "Anomalie déclarée")).toBeVisible();
    await expect(d).toBeHidden();
    expect(inconnues).toEqual([]);
  });

  test(`paramètres à ${largeur}px : types d'avis et délais par priorité`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/settings");
    const zone = page.getByTestId("eam-notice-types");
    const tableau = zone.getByRole("table", { name: "Types d’avis" });
    await expect(tableau).toBeVisible({ timeout: 30_000 });
    await expect(tableau.locator("tbody tr")).toHaveCount(3);
    await expect(tableau.locator("tbody tr").filter({ hasText: "DEM" })).toContainText("Par défaut");

    await tableau.locator("tbody tr").filter({ hasText: "PAN" }).getByRole("button", { name: "Modifier" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("heading", { name: "Modifier le type PAN" })).toBeVisible();
    // Type déjà utilisé : code et nature figés, le reste se règle.
    await expect(d.getByLabel("Code *")).toBeDisabled();
    await expect(d.getByLabel("Nature")).toBeDisabled();
    await d.getByRole("switch", { name: "Clore l’avis à la clôture technique de l’ordre" }).click();
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [type] = await Promise.all([envoi(page, "save_notification_type"), d.getByRole("button", { name: "Enregistrer" }).click()]);
    expect(type).toMatchObject({ id: "ty-pan", expected_version: 1, code: "PAN", closes_with_order: false, breakdown_default: true });
    await expect(toast(page, "Type d’avis enregistré")).toBeVisible();

    const delais = zone.getByTestId("eam-priority-delays");
    await expect(delais.locator("#eam-delay-start-urgent")).toHaveValue("0");
    await expect(delais.locator("#eam-delay-end-urgent")).toHaveValue("2");
    // Aucun délai imposé : les autres priorités sont vides tant que la société n'en saisit pas.
    await expect(delais.locator("#eam-delay-end-low")).toHaveValue("");
    const enregistrer = delais.getByTestId("eam-delay-save-low");
    await expect(enregistrer).toBeDisabled();
    await delais.locator("#eam-delay-start-low").fill("9");
    await delais.locator("#eam-delay-end-low").fill("5");
    await expect(enregistrer, "fin avant début refusée").toBeDisabled();
    await delais.locator("#eam-delay-end-low").fill("30");
    const [delai] = await Promise.all([envoi(page, "save_priority_delay"), enregistrer.click()]);
    expect(delai).toMatchObject({ priority: "low", start_days: 9, end_days: 30 });
    await expect(toast(page, "Délais enregistrés")).toBeVisible();
    expect(await debordement(page), "paramètres sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}

test("liste des avis : type, dates souhaitées, clôture sans ordre avec motif", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(AVIS);
  const tableau = page.getByRole("table", { name: "Notifications de maintenance" });
  await expect(tableau).toBeVisible({ timeout: 30_000 });
  await expect(tableau.getByRole("columnheader", { name: "Type" })).toBeVisible();
  const premiere = tableau.locator("tbody tr").filter({ hasText: "AVM-2026-0001" });
  await expect(premiere).toContainText("Demande de travaux");
  await expect(premiere.getByTestId("eam-notification-desired")).toContainText("Souhaité :");

  await premiere.getByRole("button", { name: "Clore", exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByRole("heading", { name: "Clore l’avis AVM-2026-0001 sans ordre" })).toBeVisible();
  const confirmer = d.getByRole("button", { name: "Confirmer" });
  await expect(confirmer).toBeDisabled();
  await d.getByLabel("Motif *").fill("Resserrage fait sur place");
  const [donnees] = await Promise.all([envoi(page, "close_notification"), confirmer.click()]);
  expect(donnees).toMatchObject({ id: "n0", expected_version: 1, closing_note: "Resserrage fait sur place" });
  await expect(toast(page, "Avis clos")).toBeVisible();
  // Le statut « Close » se filtre comme les autres.
  await expect(page.locator("#eam-notifications-status option", { hasText: "Close" })).toHaveCount(1);
  expect(inconnues).toEqual([]);
});

test("ordres : sans le droit d'export, aucun bouton d'export", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page, ["maintenance.export"]);
  await page.goto("/maintenance/transactions?tab=orders");
  await expect(page.locator("main tbody > tr").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("eam-orders-export")).toHaveCount(0);
  await page.locator("main tbody > tr").first().getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Exporter", exact: true })).toHaveCount(0);
});
