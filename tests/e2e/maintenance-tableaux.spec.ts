import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Lot F : les listes secondaires de la Maintenance ont le même comportement que les listes principales
// (tri, filtre, déplacement, dispositions). Une seule règle à apprendre pour l'utilisateur.
const tete = (page: Page, liste: string, colonne: string) => page.getByTestId(`grid-head-${liste}-${colonne}`);
const menu = (page: Page, liste: string, colonne: string) => page.getByTestId(`grid-menu-${liste}-${colonne}`);
const sansDebordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const ECRANS: [string, [string, string][]][] = [
  ["/maintenance/transactions?tab=claims", [["unclaimed-orders", "order"], ["claims", "number"]]],
  ["/maintenance/transactions?tab=preventive&section=points", [["measuring-points", "equipment"]]],
  ["/maintenance/transactions?tab=preventive&section=alerts", [["threshold-alerts", "reading"]]],
  ["/maintenance/transactions?tab=preventive&section=forecast", [["forecast-dues", "due"]]],
  ["/maintenance/master-data?tab=task-lists", [["task-lists", "code"]]],
  ["/maintenance/master-data?tab=classes", [["characteristics", "code"], ["equipment-classes", "code"]]],
  ["/maintenance/master-data?tab=warranties", [["warranties", "equipment"]]],
  ["/maintenance/reporting?tab=costs", [["order-costs", "number"]]],
  ["/maintenance/reporting?tab=reliability", [["reliability", "equipment"]]],
  ["/maintenance/reporting?tab=orders", [["report-orders", "number"]]],
  ["/maintenance/reporting?tab=warranties", [["warranties-report", "equipment"]]],
  ["/maintenance/settings", [["references", "code"]]],
];

test("chaque liste a ses menus d'en-tête et ses dispositions, sans élargir la page", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  for (const [adresse, listes] of ECRANS) {
    await page.goto(adresse);
    for (const [liste, colonne] of listes) {
      await expect(tete(page, liste, colonne), `${adresse} : ${liste}`).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId(`grid-layout-${liste}`)).toBeVisible();
    }
    expect(await sansDebordement(page), adresse).toBeLessThanOrEqual(0);
  }
});

test("garanties : trier par fin de période, filtrer par état, puis tout effacer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/master-data?tab=warranties");
  const lignes = page.getByTestId("eam-warranties").locator("tbody tr");
  await expect(lignes.first()).toContainText("EQ-0001", { timeout: 30_000 });

  await tete(page, "warranties", "period").click();
  await menu(page, "warranties", "period").getByRole("button", { name: "Croissant", exact: true }).click();
  await page.keyboard.press("Escape");
  // La garantie déjà expirée (troisième équipement) finit la première.
  await expect(lignes.first()).toContainText("EQ-0003");

  await tete(page, "warranties", "guarantor").click();
  await menu(page, "warranties", "guarantor").getByLabel("Filtrer : contient").fill("CT-2026-014");
  await page.keyboard.press("Escape");
  await expect(lignes).toHaveCount(1);
  await expect(lignes.first()).toContainText("EQ-0001");
  await page.getByTestId("grid-status-warranties").getByRole("button", { name: /^Effacer/ }).click();
  await expect(lignes.first()).toContainText("EQ-0003");
});

test("coûts par ordre : le tri suit le montant, pas le texte", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page);
  await page.goto("/maintenance/reporting?tab=costs");
  // Le graphique se charge après le tableau et le pousse vers le bas : on l’attend avant de cliquer.
  await expect(page.getByText("Cliquez sur une barre")).toBeVisible({ timeout: 30_000 });
  await tete(page, "order-costs", "actual").click();
  await menu(page, "order-costs", "actual").getByRole("button", { name: "Décroissant" }).click();
  await page.keyboard.press("Escape");
  // La page porte aussi le tableau du graphique : on lit celui des ordres.
  const premiers = page.getByRole("table").filter({ has: tete(page, "order-costs", "actual") }).locator("tbody tr td:first-child");
  await expect(premiers.first()).toContainText("OT-2026-0012");
});

test("garanties et réclamations à 390px : une fiche par ligne, sans défilement horizontal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedMaintenance(page);
  for (const adresse of ["/maintenance/master-data?tab=warranties", "/maintenance/transactions?tab=claims"]) {
    await page.goto(adresse);
    await expect(page.locator("main tbody tr").first()).toBeVisible({ timeout: 30_000 });
    expect(await sansDebordement(page), adresse).toBeLessThanOrEqual(0);
  }
});
