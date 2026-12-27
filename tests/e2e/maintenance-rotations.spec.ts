import { expect, test } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Rotations propres à chaque société : cycle choisi ou écrit, effectif sans nommer les personnes (V505).
test.beforeEach(async ({ page }) => { await seedMaintenance(page); });

for (const width of [1440, 820, 390]) test(`rotation 7/7 par effectif à ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/maintenance/master-data?tab=crews");
  await page.getByRole("button", { name: "Nouveau cycle" }).click();
  await page.getByLabel(/^Nom/).fill("Sept sur sept");
  await page.getByRole("button", { name: "7/7 à 12 h", exact: true }).click();
  await expect(page.locator("#eam-rot-cycle")).toHaveValue("7x12, 7x0");
  await expect(page.locator("#eam-rot-cycle-help")).toContainText("14 jours");
  // Le cycle reste libre : on écrit celui de la société.
  await page.locator("#eam-rot-cycle").fill("10x11, 5x0");
  await expect(page.locator("#eam-rot-cycle-help")).toContainText("15 jours");
  await page.screenshot({ path: `test-results/rotation-cycle-${width}.png` });
  const cycle = page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()._action === "save_rotation");
  await page.getByRole("button", { name: /^Enregistrer/ }).click();
  expect((await cycle).postDataJSON()._data.day_hours).toEqual([...Array(10).fill(11), ...Array(5).fill(0)]);

  await page.goto("/maintenance/master-data?tab=crews");
  await page.getByRole("button", { name: "Nouvelle équipe" }).click();
  await page.locator("#eam-crew-name").fill("Équipe C");
  await page.locator("#eam-crew-wc").selectOption("MEC");
  await page.locator("#eam-crew-rotation").selectOption("rot1");
  await page.locator("#eam-crew-start").fill("2027-01-04");
  await expect(page.locator("#eam-crew-down")).toHaveValue("2027-01-17");
  await expect(page.locator("#eam-crew-next")).toHaveValue("2027-02-01");
  const save = page.getByRole("button", { name: /^Enregistrer/ });
  await page.locator("#eam-crew-headcount").fill("0");
  await expect(save).toBeDisabled();
  await page.locator("#eam-crew-headcount").fill("4");
  await page.screenshot({ path: `test-results/rotation-equipe-${width}.png` });
  const crew = page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()._action === "save_crew");
  await save.click();
  expect((await crew).postDataJSON()._data).toMatchObject({ headcount: 4, rotation_id: "rot1", cycle_start: "2027-01-04", members: [] });

  // V508 : montée un jeudi, descente un samedi, montée suivante un mercredi. L'équipe apporte alors ses propres jours.
  await page.getByRole("button", { name: "Nouvelle équipe" }).click();
  await page.locator("#eam-crew-name").fill("Équipe D");
  await page.locator("#eam-crew-wc").selectOption("MEC");
  await page.locator("#eam-crew-rotation").selectOption({ label: "Choisir mes jours de montée et de descente" });
  await expect(save).toBeDisabled();
  await page.locator("#eam-crew-start").fill("2026-12-31");
  await expect(page.locator("#eam-crew-down")).toHaveValue("2027-01-06");
  await page.locator("#eam-crew-down").fill("2027-01-09");
  await expect(page.locator("#eam-crew-next")).toHaveValue("2027-01-17");
  await page.locator("#eam-crew-next").fill("2027-01-09");
  await expect(page.getByTestId("eam-crew-turn-summary")).toContainText("La descente suit la montée");
  await expect(save).toBeDisabled();
  await page.locator("#eam-crew-next").fill("2027-01-13");
  await expect(page.getByTestId("eam-crew-turn-summary")).toContainText("Montée jeudi 31/12/2026, descente samedi 09/01/2027, montée suivante mercredi 13/01/2027");
  await page.screenshot({ path: `test-results/montee-descente-${width}.png` });
  const own = page.waitForRequest((r) => r.url().includes("/rpc/maintenance") && r.postDataJSON()._action === "save_crew");
  await save.click();
  const sent = (await own).postDataJSON()._data;
  expect(sent).toMatchObject({ cycle_start: "2026-12-31", cycle: { name: "10/3 à 12 h", day_hours: [...Array(10).fill(12), 0, 0, 0] } });
  expect(sent).not.toHaveProperty("rotation_id");
  await expect(page.getByTestId("eam-crew-turn").first()).toContainText(/En service, descente|En repos, montée/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

for (const width of [1440, 390]) test(`légende des couleurs de charge à ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.goto("/maintenance/transactions?tab=planning");
  const table = page.getByRole("table", { name: "Charge des postes de travail" });
  await expect(table.getByTestId("eam-load-level").first()).toBeVisible();
  const legende = page.getByTestId("eam-load-legend").last();
  await expect(legende).toContainText("Bleu : sous-chargé, moins de 80 %");
  await expect(legende).toContainText("Vert : charge normale, de 80 à 100 %");
  await expect(legende).toContainText("Rouge : surcharge, plus de 100 %");
  await expect(table).toContainText("Niveau moyen");
  await legende.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `test-results/charge-legende-${width}.png` });
  if (width > 1000) { await page.getByTestId("eam-gantt-bottom").scrollIntoViewIfNeeded(); await page.screenshot({ path: "test-results/charge-gantt.png" }); }
  await page.goto("/maintenance/transactions?tab=planning&view=week");
  await expect(page.getByTestId("eam-week").getByTestId("eam-load-legend")).toBeVisible();
  await page.screenshot({ path: `test-results/charge-semaine-${width}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
