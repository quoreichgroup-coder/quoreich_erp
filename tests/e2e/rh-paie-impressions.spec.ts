import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures/test";
import { pdfText } from "./fixtures/audit-module";
import { seedHr } from "./fixtures/rh-paie-data";

// Pièces imprimées du module RH et paie : bulletin individuel et récapitulatif du cycle, relus dans le PDF produit.
const OUT = "test-results/rh-paie-impressions";

async function openRun(page: Page) {
  await seedHr(page);
  await page.goto("/hr/payroll", { waitUntil: "networkidle" });
  await page.getByRole("table", { name: "Cycles de paie" }).getByRole("row").filter({ hasText: "2026-09" }).getByRole("button", { name: /Ouvrir/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

async function saved(page: Page, click: () => Promise<void>, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), click()]);
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  return pdfText(bytes);
}

test("bulletin de paie : matricule, service, date d'entrée et dates en JJ/MM/AAAA", async ({ page }) => {
  const dialog = await openRun(page);
  await dialog.getByRole("tab", { name: /Lignes/ }).click();
  await dialog.getByRole("button", { name: /Bulletin/ }).first().click();
  const slip = page.getByRole("dialog", { name: /Bulletin de paie/ });
  await expect(slip).toBeVisible();
  const pdf = await saved(page, () => slip.getByRole("button", { name: "PDF" }).click(), "bulletin");
  expect(pdf).toContain("EMP-2026-00001");
  expect(pdf).toContain("MATRICULE");
  expect(pdf).toContain("Direction administrative, financi");
  expect(pdf).toContain("15/03/2021");
  expect(pdf).toContain("28/09/2026");
});

test("récapitulatif du cycle : montants lisibles, aucun caractère hors police", async ({ page }) => {
  const dialog = await openRun(page);
  await dialog.getByRole("tab", { name: /Lignes/ }).click();
  const pdf = await saved(page, () => dialog.getByRole("button", { name: /Récap/ }).click(), "recapitulatif");
  // L'espace fine des milliers s'imprimait « / » : le montant doit apparaître avec une espace ordinaire.
  expect(pdf).toContain("31 362 575");
  expect(pdf).not.toMatch(/31\/362/);
  expect(pdf).toContain("Brouillon > Approuv");
  expect(pdf).toContain("28/09/2026");
});
