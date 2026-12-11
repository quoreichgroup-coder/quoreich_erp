import { test, expect, type Page } from "@playwright/test";
import { identifiants, SUR_SITE, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance (module « en développement ») à la largeur d'un téléphone (390 px) : aucune page ni aucun onglet ne
 * fait défiler la page horizontalement ; les tableaux larges défilent dans leur propre cadre. Lecture seule.
 * Parcours sur site seulement (V231–V254 ne sont pas déployées dans le nuage).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.skip(!SUR_SITE, "V231–V254 ne sont pas déployées dans le nuage : parcours sur site seulement");

const LARGEUR = 390;
const PAGES = [
  "/maintenance",
  "/maintenance/transactions?tab=notifications", "/maintenance/transactions?tab=orders",
  "/maintenance/transactions?tab=preventive", "/maintenance/transactions?tab=planning",
  "/maintenance/master-data?tab=equipment", "/maintenance/master-data?tab=locations", "/maintenance/master-data?tab=work-centers",
  "/maintenance/master-data?tab=calendars", "/maintenance/master-data?tab=task-lists", "/maintenance/master-data?tab=classes",
  "/maintenance/reporting", "/maintenance/control", "/maintenance/settings",
];

/** Largeur de la page et, si elle déborde, les éléments les plus profonds qui dépassent l'écran (pour corriger). */
const mesurer = (page: Page) => page.evaluate((max) => {
  const largeur = document.documentElement.scrollWidth;
  if (largeur <= max) return { largeur, fautifs: [] as string[] };
  const fautifs = [...document.querySelectorAll<HTMLElement>("body *")]
    .filter((e) => e.getBoundingClientRect().right > max + 1 && ![...e.children].some((c) => c.getBoundingClientRect().right > max + 1))
    .filter((e) => !e.closest(".overflow-x-auto, .overflow-auto, [data-radix-scroll-area-viewport]"))
    .slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} « ${(e.textContent ?? "").trim().slice(0, 40)} »`);
  return { largeur, fautifs };
}, LARGEUR);

test("maintenance : pages et onglets à la largeur d'un téléphone", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.setViewportSize({ width: LARGEUR, height: 844 });

  const debordements: string[] = [];
  for (const chemin of PAGES) {
    obs.etape(chemin);
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Chargement…")).toHaveCount(0);
    const m = await mesurer(page);
    if (m.largeur > LARGEUR) debordements.push(`${chemin} : ${m.largeur} px — ${m.fautifs.join(" | ")}`);
  }

  obs.etape("dialogue « Identifier » contenu dans l'écran");
  await page.goto("/maintenance/master-data");
  await page.getByRole("button", { name: "Identifier" }).click();
  const d = page.getByRole("dialog", { name: "Identifier un équipement" });
  await expect(d).toBeVisible();
  await page.waitForTimeout(300); // fin de l'animation d'ouverture (zoom) avant la mesure
  const boite = await d.boundingBox();
  expect(boite!.x).toBeGreaterThanOrEqual(0);
  expect(boite!.x + boite!.width).toBeLessThanOrEqual(LARGEUR);

  expect(debordements, debordements.join("\n")).toEqual([]);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
