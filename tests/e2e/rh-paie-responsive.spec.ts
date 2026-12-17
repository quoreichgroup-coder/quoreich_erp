import { test, expect } from "./fixtures/test";
import { auditRoute, measureDialog } from "./fixtures/audit-module";
import { seedHr as seed } from "./fixtures/rh-paie-data";

// Audit du module RH et paie : pages, onglets et dialogues, avec des libellés longs (méthode « achever un module »).
const routes = ["/hr", "/hr/employees", "/hr/transactions", "/hr/payroll", "/hr/time", "/hr/payments", "/hr/reporting", "/hr/control", "/hr/settings", "/hr/me"];
test.describe.configure({ mode: "parallel" });
for (const width of [320, 390, 768, 1440]) for (const route of routes) {
  test(`${route} à ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await seed(page);
    const failures: string[] = [];
    await auditRoute(page, route, failures);
    if (width === 390) await page.screenshot({ path: info.outputPath("page.png"), fullPage: true });
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

test("liste des salariés en cartes sur téléphone, statut en français", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await seed(page);
  await page.goto("/hr/employees", { waitUntil: "networkidle" });
  const table = page.getByRole("table", { name: "Employés" });
  const card = table.getByRole("row").filter({ hasText: "EMP-2026-00002" });
  await expect(card).toContainText("Statut");
  await expect(card).toContainText("Suspendu");
  await expect(card).toContainText("15/03/2021");
  // Carte : la ligne s'affiche en grille, pas en ligne de tableau.
  expect(await card.evaluate((row) => getComputedStyle(row).display)).toBe("grid");
});

for (const width of [320, 390]) {
  test(`dialogue d'un cycle de paie à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(`erreur ${error.message}`));
    await page.goto("/hr/payroll", { waitUntil: "networkidle" });
    await page.getByRole("table", { name: "Cycles de paie" }).getByRole("button", { name: /Ouvrir|Voir|Détail/ }).first().click();
    await measureDialog(page, failures, "cycle de paie");
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

// Dialogues restants de la revue (3 déc. 2026) : même mesure que le cycle de paie, au format téléphone.
const ouvertures: { nom: string; route: string; ouvrir: (page: import("@playwright/test").Page) => Promise<void> }[] = [
  { nom: "fiche salarié", route: "/hr/employees", ouvrir: async (p) => { await p.getByRole("button", { name: "Modifier" }).first().click(); } },
  { nom: "mouvements RH", route: "/hr/employees", ouvrir: async (p) => { await p.getByRole("button", { name: /^Mouvements RH de / }).first().click(); } },
  { nom: "rubriques du salarié", route: "/hr/employees", ouvrir: async (p) => { await p.getByRole("button", { name: /^Rubriques de paie de / }).first().click(); } },
  { nom: "mouvement groupé", route: "/hr/employees", ouvrir: async (p) => {
    await p.getByRole("checkbox", { name: /^Sélectionner (?!tous)/ }).first().check();
    await p.getByRole("button", { name: /^Mouvement \(1\)/ }).click();
  } },
  { nom: "nouveau cycle", route: "/hr/transactions", ouvrir: async (p) => { await p.getByRole("button", { name: "Nouveau cycle" }).click(); } },
  { nom: "aperçu d'export de paie", route: "/hr/payroll", ouvrir: async (p) => {
    await p.getByRole("table", { name: "Cycles de paie" }).getByRole("button", { name: /Ouvrir|Voir|Détail/ }).first().click();
    const d = p.getByRole("dialog");
    await d.getByRole("tab", { name: /^Lignes/ }).click();
    await d.getByRole("button", { name: "Excel" }).click();
    // Radix masque le cycle sous l'aperçu : seul l'aperçu reste un dialogue accessible.
    await expect(p.getByRole("dialog", { name: /Aperçu export Excel/ })).toBeVisible();
  } },
];
for (const width of [320, 390]) for (const o of ouvertures) {
  test(`dialogue ${o.nom} à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seed(page);
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(`erreur ${error.message}`));
    await page.goto(o.route, { waitUntil: "networkidle" });
    await o.ouvrir(page);
    await measureDialog(page, failures, o.nom);
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}
