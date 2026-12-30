import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { identifiants, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance : audit d'accessibilité outillé (axe-core, règles WCAG 2.0 / 2.1 / 2.2 niveaux A et AA) sur le contenu de
 * chaque page et onglet du module (zone <main>, la barre latérale et l'en-tête communs sont audités avec leurs modules).
 * Lecture seule. Joué dans le nuage et sur site. UAT-EAM-23.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const PAGES = [
  "/maintenance",
  "/maintenance/transactions?tab=notifications", "/maintenance/transactions?tab=orders",
  "/maintenance/transactions?tab=preventive", "/maintenance/transactions?tab=planning",
  "/maintenance/master-data?tab=equipment", "/maintenance/master-data?tab=locations", "/maintenance/master-data?tab=work-centers",
  "/maintenance/master-data?tab=calendars", "/maintenance/master-data?tab=task-lists", "/maintenance/master-data?tab=classes",
  "/maintenance/master-data?tab=crews",
  "/maintenance/transactions?tab=preventive&section=points", "/maintenance/transactions?tab=preventive&section=alerts",
  "/maintenance/transactions?tab=preventive&section=forecast",
  "/maintenance/reporting", "/maintenance/reporting?tab=reliability", "/maintenance/reporting?tab=work", "/maintenance/master-data?tab=critical-parts", "/maintenance/settings?tab=reliability",
  "/maintenance/reporting?tab=technicians", "/maintenance/reporting?tab=orders", "/maintenance/control", "/maintenance/settings",
  ...["orders", "execution", "planning", "warranties"].map((x) => `/maintenance/settings?tab=${x}`),
];
const REGLES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test("maintenance : aucune violation WCAG A / AA dans les pages du module", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  await page.goto("/");
  await verifierSocieteE2E(page);

  const violations: string[] = [];
  const details: string[] = [];
  // Un ordre ouvert et une fiche équipement réels : tableaux, pastilles de statut et barre d'actions.
  const ouverts: string[] = [];
  await page.goto("/maintenance/transactions?tab=orders");
  await page.getByRole("link", { name: /^OTM-/ }).first().click();
  await expect(page.getByTestId("eam-order-operations")).toBeVisible();
  ouverts.push(page.url());
  // Un équipement déjà décrit : celui d'un ordre d'urgence peut ne pas l'être, sa fiche serait alors presque vide.
  await page.goto("/maintenance/master-data?tab=equipment");
  await page.locator("#eam-equipment-search").fill("Compresseur");
  await page.locator('[id^="eam-sheet-open-"]:enabled').first().click();
  await expect(page.getByTestId("eam-equipment-sheet")).toBeVisible();
  ouverts.push(page.url());
  for (const chemin of [...PAGES, ...ouverts]) {
    obs.etape(chemin);
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Chargement…")).toHaveCount(0);
    const resultat = await new AxeBuilder({ page }).include("main").withTags(REGLES).analyze();
    for (const v of resultat.violations) {
      const cibles = v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ");
      violations.push(`${chemin} — ${v.id} (${v.impact}) : ${v.help} — ${v.nodes.length} élément(s) : ${cibles}`);
      for (const n of v.nodes) details.push(`${chemin} ${v.id}\n  ${n.html.slice(0, 900)}\n  ${(n.failureSummary ?? "").replace(/\n/g, " ")}`);
    }
  }

  await testInfo.attach("violations-axe.txt", { body: violations.join("\n") || "aucune", contentType: "text/plain" });
  // Écrit aussi sur disque : une pièce jointe sans chemin n'est gardée que dans le rapport HTML.
  const fichier = testInfo.outputPath("violations-axe-details.txt");
  writeFileSync(fichier, details.join("\n") || "aucune", "utf-8");
  await testInfo.attach("violations-axe-details.txt", { path: fichier, contentType: "text/plain" });
  expect(violations, violations.join("\n")).toEqual([]);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
