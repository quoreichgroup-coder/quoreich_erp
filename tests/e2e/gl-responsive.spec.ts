import { test, expect, type Page } from "./fixtures/test";
import { seedGl } from "./fixtures/gl";

// Audit du module Grand livre : chaque page, chaque onglet, quatre largeurs, avec des
// données aux libellés longs (le contrôle global des routes ne voit que des listes vides).

const routes = ["/journal", "/journal/transactions", "/journal/master-data", "/journal/charts", "/journal/reporting", "/journal/control", "/journal/settings"];

async function measure(page: Page, where: string, failures: string[]) {
  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return { document: document.documentElement.scrollWidth - document.documentElement.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 };
  });
  if (overflow.document > 1 || overflow.main > 1) {
    const culprits = await page.evaluate(() => {
      const limit = document.querySelector("main")?.getBoundingClientRect().right ?? innerWidth;
      return [...document.querySelectorAll("main *")].filter(el => {
        const r = el.getBoundingClientRect();
        if (r.right <= limit + 1 || !r.width) return false;
        for (let p = el.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) {
          if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return false;
        }
        return true;
      }).slice(0, 4).map(el => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} «${(el.textContent ?? "").trim().slice(0, 40)}»`);
    });
    failures.push(`${where} : débordement ${JSON.stringify(overflow)} ${culprits.join(" | ")}`);
  }
  const unnamed = await page.locator("main table:visible").evaluateAll(t => t.filter(x => !x.getAttribute("aria-label") && !x.getAttribute("aria-labelledby") && !x.querySelector("caption")).length);
  if (unnamed) failures.push(`${where} : ${unnamed} tableau(x) sans nom`);
  const fields = await page.locator('main input:not([type="hidden"]):not([type="checkbox"]), main select, main textarea, main [role="combobox"]').evaluateAll(els => els
    .filter(el => el.getClientRects().length && !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby"))
    .map(el => `${el.tagName} ${el.getAttribute("placeholder") || el.id || ""}`));
  if (fields.length) failures.push(`${where} : champs sans libellé ${fields.join(", ")}`);
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    const small = await page.locator('main button:visible, main a[href]:visible, main [role="tab"]:visible, main [role="checkbox"]:visible').evaluateAll(els => els
      .filter(el => el.isConnected).map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => (r.width > 0 || r.height > 0) && r.height < 43.5 && !(el.getAttribute("role") === "switch" && parseFloat(getComputedStyle(el, "::after").height) >= 43.5) && !el.closest("nav[aria-label*='Fil'], nav[aria-label*='fil']") && !el.closest("p, li > span"))
      .map(({ el, r }) => `${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 22)} ${Math.round(r.width)}×${Math.round(r.height)}`));
    // Les éléments 0×0 (démontés pendant un changement d'onglet) ne sont pas des cibles tactiles.
    if (small.length) failures.push(`${where} : ${small.length} cible(s) < 44 px : ${[...new Set(small)].slice(0, 8).join(" ; ")}`);
  }
}

test.describe.configure({ mode: "parallel" });

for (const width of [320, 390, 768, 1440]) for (const route of routes) {
  test(`${route} à ${width}px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await seedGl(page);
    const failures: string[] = [];
    let where = route;
    page.on("pageerror", error => failures.push(`${where} : erreur ${error.message}`));
    await page.goto(route, { waitUntil: "networkidle" });
    await expect(page.locator("h1:visible").first()).toBeVisible({ timeout: 10_000 });
    await measure(page, route, failures);
    const seen = new Set<string>();
    for (let guard = 0; guard < 25; guard++) {
      const names = (await page.locator('main [role="tab"]:visible').allInnerTexts()).map(n => n.trim()).filter(Boolean);
      const next = names.find(n => !seen.has(n));
      if (!next) break;
      seen.add(next);
      where = `${route} › ${next}`;
      const tab = page.locator('main [role="tab"]:visible').filter({ hasText: next }).first();
      try { await tab.click({ timeout: 5000 }); } catch { failures.push(`${where} : onglet non cliquable`); continue; }
      // Sans cette attente, la mesure peut lire l'onglet précédent pendant qu'il disparaît (cibles « 0×0 »).
      await expect(tab, where).toHaveAttribute("aria-selected", "true");
      await page.waitForLoadState("networkidle");
      await measure(page, where, failures);
    }
    if (width === 390) await page.screenshot({ path: info.outputPath("page.png"), fullPage: true });
    if (failures.length) console.log(`CONSTATS ${width}px ${JSON.stringify(failures)}`);
    expect(failures).toEqual([]);
  });
}

// La saisie d'une écriture est une page (grille de lignes), pas un dialogue.
for (const width of [320, 390, 768]) test(`saisie « Nouvelle écriture » à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await seedGl(page);
  const failures: string[] = [];
  page.on("pageerror", error => failures.push(`erreur ${error.message}`));
  await page.goto("/journal", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Nouvelle écriture" }).first().click();
  await expect(page.getByRole("heading", { name: "Nouvelle écriture" })).toBeVisible();
  await measure(page, "Nouvelle écriture", failures);
  if (width < 768) {
    const tiny = await page.locator("main input:visible, main [role=combobox]:visible").evaluateAll(els => els
      .filter(el => parseFloat(getComputedStyle(el).fontSize) < 16).map(el => el.getAttribute("aria-label") || el.id || el.tagName));
    if (tiny.length) failures.push(`texte < 16 px (zoom iOS) : ${tiny.slice(0, 8).join(", ")}`);
  }
  if (failures.length) console.log(`CONSTATS ${width}px saisie ${JSON.stringify(failures)}`);
  expect(failures).toEqual([]);
});

const dialogs: { route: string; opener: string }[] = [
  { route: "/journal/master-data", opener: "Ajouter un compte" },
  { route: "/journal/master-data", opener: "Attributs personnalisés" },
];

for (const width of [320, 390]) for (const { route, opener } of dialogs) {
  test(`dialogue « ${opener} » à ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedGl(page);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(route, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: opener }).first().click();
    const dialog = page.getByRole("dialog").last();
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(400);
    const report = await dialog.evaluate(root => {
      const box = root.getBoundingClientRect();
      const controls = [...root.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea, button, [role="combobox"]')]
        .filter(el => el.getClientRects().length && !el.closest('[role="table"], table'));
      const small = controls
        .map(el => ({ el, r: el.getBoundingClientRect(), s: getComputedStyle(el) }))
        // Un interrupteur garde son dessin de 24 px mais offre 44 px de zone tactile (::after).
        .filter(({ el }) => !(el.getAttribute("role") === "switch" && parseFloat(getComputedStyle(el, "::after").height) >= 43.5))
        .filter(({ el, r, s }) => r.height < 43.5 || (el.matches("input, select, textarea, [role=combobox]") && parseFloat(s.fontSize) < 16))
        .map(({ el, r, s }) => `${el.tagName.toLowerCase()}«${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.id || "").trim().slice(0, 25)}» ${Math.round(r.height)}px/${s.fontSize}`);
      return { controls: controls.length, left: box.left, right: innerWidth - box.right, overflow: root.scrollWidth - root.clientWidth, small: small.slice(0, 12), smallCount: small.length };
    });
    const findings = [
      ...(report.left < -1 || report.right < -1 ? [`hors écran ${JSON.stringify(report)}`] : []),
      ...(report.overflow > 1 ? [`débordement interne ${report.overflow}px`] : []),
      ...(report.smallCount ? [`${report.smallCount} contrôle(s) < 44 px ou texte < 16 px : ${report.small.join(", ")}`] : []),
      ...errors.map(e => `erreur ${e}`),
    ];
    expect(report.controls).toBeGreaterThan(2);
    if (findings.length) console.log(`CONSTATS ${width}px ${opener} ${JSON.stringify(findings)}`);
    expect(findings).toEqual([]);
  });
}
