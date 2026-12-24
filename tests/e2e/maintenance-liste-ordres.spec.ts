import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Liste des ordres : situations, taille de page, export de toute la sélection, opérations dépliées sous la ligne.
const ORDRES = "/maintenance/transactions?tab=orders";

test("ordres : situations, lignes par page et total de la sélection", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  const lignes = page.locator("main tbody > tr");
  await expect(lignes).toHaveCount(15, { timeout: 30_000 });
  await expect(page.getByTestId("eam-orders-count")).toContainText("48");

  // Une situation pilote le filtre de statut existant : la liste déroulante suit.
  const situations = page.getByTestId("eam-orders-situations");
  await expect(situations.getByRole("button", { name: "Tous" })).toHaveAttribute("aria-pressed", "true");
  await situations.getByRole("button", { name: "Terminés" }).click();
  await expect(page.locator("#eam-orders-status")).toHaveValue("technically_closed");
  await situations.getByRole("button", { name: "Tous" }).click();
  await expect(page.locator("#eam-orders-status")).toHaveValue("");

  await page.locator("#eam-orders-size").selectOption("30");
  await expect(lignes).toHaveCount(30);
  await page.reload();
  await expect(lignes).toHaveCount(30, { timeout: 30_000 });
});

test("ordres : sans ligne cochée, l'export prend toute la sélection filtrée", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  const exporter = page.getByTestId("eam-orders-export");
  await expect(exporter.getByRole("button", { name: "Exporter la sélection (48)" })).toBeVisible({ timeout: 30_000 });
  const [fichier] = await Promise.all([page.waitForEvent("download"), exporter.getByRole("button", { name: "Exporter la sélection (48)" }).click()]);
  const texte = (await (await import("node:fs/promises")).readFile(await fichier.path(), "utf8")).trim().split(/\r?\n/);
  // Une ligne d'en-tête et les 48 ordres : pas seulement les 15 de la page.
  expect(texte).toHaveLength(49);

  await page.locator("main tbody > tr").first().getByRole("checkbox").check();
  await expect(exporter.getByRole("button", { name: "Exporter les lignes cochées (1)" })).toBeVisible();
});

test("ordres : une ligne se déplie sur ses opérations, à 1440px et à 390px", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto(ORDRES);
  const bouton = page.getByTestId("eam-order-expand-OT-2026-0001");
  await expect(bouton).toBeVisible({ timeout: 30_000 });
  await bouton.click();
  await expect(bouton).toHaveAttribute("aria-expanded", "true");
  const operations = page.getByTestId("eam-order-operations-OT-2026-0001");
  await expect(operations.getByRole("table")).toBeVisible();
  // Déplier n'ouvre pas la fiche de l'ordre.
  await expect(page).not.toHaveURL(/order=/);
  await bouton.click();
  await expect(operations).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  await bouton.click();
  await expect(operations).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});
