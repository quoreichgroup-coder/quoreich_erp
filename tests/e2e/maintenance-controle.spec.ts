import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Contrôle : un onglet par contrôle, son nombre de cas, et des tableaux aux standards de l'application.
const ONGLETS = [["Avis non traités", "notices"], ["Écarts d'heures", "variances"], ["Ordres en retard", "late"], ["Séparation des tâches", "rules"]] as const;

for (const width of [390, 768, 1440]) test(`contrôle à ${width}px : quatre onglets, un tableau chacun, sans débordement`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/control");
  await expect(page.getByRole("tab", { name: /^Ordres en retard/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
  await expect(page.getByTestId("eam-control-count-late")).toHaveText(/^[1-9]\d*$/);
  for (const [nom, cle] of ONGLETS) {
    await page.getByRole("tab", { name: new RegExp(`^${nom}`) }).click();
    await expect(page).toHaveURL(new RegExp(`tab=${cle}`));
    await expect(page.getByRole("table", { name: nom })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), nom).toBeLessThanOrEqual(0);
  }
  const regles = page.getByRole("table", { name: "Séparation des tâches" });
  await expect(regles.locator("tbody tr")).toHaveCount(4);
  await regles.getByRole("link", { name: /.+/ }).first().click();
  await expect(page).toHaveURL(/\/maintenance\/settings\?tab=orders/);
});

test("contrôle : retard compté, tri, lien vers l'ordre et onglet gardé dans l'adresse", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/control?tab=late");
  const tableau = page.getByRole("table", { name: "Ordres en retard" });
  await expect(tableau).toBeVisible({ timeout: 30_000 });
  await expect(tableau.locator("tbody tr").first()).toContainText(/\d+ j/);
  const nombre = Number(await page.getByTestId("eam-control-count-late").innerText());
  await expect(tableau.locator("tbody tr")).toHaveCount(Math.min(nombre, 15));
  await page.getByTestId("grid-head-control-late-delay").click();
  await page.getByRole("button", { name: "Croissant", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(tableau.getByRole("columnheader", { name: /Retard/ })).toHaveAttribute("aria-sort", "ascending");
  await tableau.getByRole("link").first().click();
  await expect(page).toHaveURL(/tab=orders&order=/);
  await page.goBack();
  await expect(tableau).toBeVisible();
});
