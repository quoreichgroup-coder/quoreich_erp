import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Lot G (V486) : urgence en un geste, travail mineur sans ordre, conduite du travail.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const AVIS = "/maintenance/transactions?tab=notifications";

for (const largeur of [390, 768, 1440]) {
  test(`urgence à ${largeur}px : un seul geste, l'ordre s'ouvre aussitôt`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(AVIS);
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    await d.locator("#eam-notify-equipment").selectOption("e3");
    await d.locator("#eam-notify-title").fill("Fuite d'huile");
    await d.getByRole("switch", { name: /Urgence : créer et libérer/ }).click();
    await expect(d.locator("#eam-notify-priority")).toHaveValue("urgent");
    await expect(d.locator("#eam-notify-priority")).toBeDisabled();
    await expect(d.locator("#eam-notify-priority option:checked"), "libellé traduit, pas une clé").toHaveText("Urgente");
    await d.locator("#eam-notify-hours").fill("1,5");
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/lot-g-urgence-${largeur}.png` });
    const [donnees] = await Promise.all([envoi(page, "emergency_order"), d.getByRole("button", { name: "Déclarer et lancer l’ordre" }).click()]);
    expect(donnees).toMatchObject({ equipment_id: "e3", planned_hours: 1.5, assigned_to: null });
    expect(donnees).not.toHaveProperty("priority");
    await expect(toast(page, "Ordre créé et libéré")).toBeVisible();
    await expect(page).toHaveURL(/order=o1/);
    expect(inconnues).toEqual([]);
  });

  test(`travail mineur et conduite du travail à ${largeur}px`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(AVIS);
    await page.getByRole("button", { name: "Travail déjà fait" }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    const enregistrer = d.getByRole("button", { name: "Enregistrer" });
    await d.locator("#eam-minor-equipment").selectOption("e3");
    await d.locator("#eam-minor-title").fill("Resserrage");
    await d.locator("#eam-minor-done").fill("Boulons resserrés");
    await d.locator("#eam-minor-hours").fill("25");
    await expect(enregistrer, "24 heures au plus").toBeDisabled();
    await d.locator("#eam-minor-hours").fill("0,5");
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "record_minor_work"), enregistrer.click()]);
    expect(donnees).toMatchObject({ equipment_id: "e3", title: "Resserrage", work_done: "Boulons resserrés", hours: 0.5 });
    await expect(toast(page, "Travail consigné")).toBeVisible();
    await expect(d).toBeHidden();

    await page.goto("/maintenance/reporting?tab=work");
    const zone = page.getByTestId("eam-work-kpis");
    await expect(zone.getByText("2,6 sem.")).toBeVisible({ timeout: 30_000 });
    // Sans opération planifiée, le taux est « Non disponible », jamais 0.
    await expect(zone).toContainText("Non disponible");
    await expect(zone).toContainText("72,5 %");
    await expect(zone.getByTestId("eam-work-gaps")).toContainText("absentes du carnet : 4");
    await expect(zone.getByRole("table", { name: "Carnet par poste de travail" }).locator("tbody tr").first()).toContainText(/MEC.*200 h.*40 h.*5 sem\./);
    expect(await debordement(page)).toBeLessThanOrEqual(0);
    await zone.screenshot({ path: `test-results/lot-g-conduite-${largeur}.png` });
    expect(inconnues).toEqual([]);
  });
}

test("urgence non libérée : le motif s'affiche et l'ordre s'ouvre en brouillon", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(AVIS);
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
  const d = page.getByRole("dialog");
  await d.locator("#eam-notify-equipment").selectOption("e3");
  await d.locator("#eam-notify-title").fill("Bruit");
  await d.getByRole("switch", { name: /Urgence : créer et libérer/ }).click();
  await d.getByRole("button", { name: "Déclarer et lancer l’ordre" }).click();
  await expect(toast(page, "libération à faire")).toContainText("Séparation des tâches");
  await expect(page).toHaveURL(/order=o1/);
});

test("sans le droit de planifier, l'urgence n'est pas proposée", async ({ page }) => {
  await seedMaintenance(page, ["maintenance.plan"]);
  await page.goto(AVIS);
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
  await expect(page.getByRole("dialog").locator("#eam-notify-title")).toBeVisible();
  await expect(page.getByTestId("eam-notify-emergency")).toHaveCount(0);
});
