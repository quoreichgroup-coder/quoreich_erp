import { expect, test } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

/** Révision finale : niveaux d'emplacement, historique en panneau, Gantt lisible sur écran étroit. */
test("Emplacements : le niveau s'affiche et le poste supérieur proposé n'est jamais sous l'emplacement", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/master-data?tab=locations");
  const ligne = page.getByRole("row").filter({ has: page.getByRole("link", { name: "SITE-BRO-L1", exact: true }) });
  await expect(ligne.getByRole("cell").nth(2)).toHaveText(/3$/);
  await page.getByRole("row").filter({ has: page.getByRole("link", { name: "SITE-BRO", exact: true }) }).getByRole("button", { name: "Modifier" }).click();
  const parents = page.getByRole("dialog").getByLabel("Emplacement parent").locator("option");
  await expect(parents.filter({ hasText: /^SITE — / })).toHaveCount(1);
  await expect(parents.filter({ hasText: "SITE-CON" }).first()).toBeAttached();
  await expect(parents.filter({ hasText: "SITE-BRO" })).toHaveCount(0);
});

for (const width of [390, 820]) test(`Historique d'un équipement : panneau lisible et liens, ${width} px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/master-data?tab=equipment");
  await page.locator("main").getByRole("button", { name: "Historique", exact: true }).first().click();
  const panneau = page.getByTestId("eam-equipment-history");
  await expect(panneau.getByText("Remise")).toBeVisible();
  await expect(panneau.getByRole("link").first()).toHaveAttribute("href", /tab=orders&order=/);
  await expect.poll(async () => { const b = (await panneau.boundingBox())!; return b.x >= 0 && b.x + b.width <= width + 1; }).toBe(true);
});

test("Gantt à 820 px : les barres gardent au moins deux cinquièmes du cadre", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=planning");
  const cadre = (await page.getByTestId("eam-gantt-frame").boundingBox())!;
  const separateur = (await page.getByTestId("eam-gantt-separator").boundingBox())!;
  expect(separateur.x + separateur.width - cadre.x).toBeLessThan(cadre.width * 0.6);
});
