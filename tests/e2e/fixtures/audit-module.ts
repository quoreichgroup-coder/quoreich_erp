import { expect, type Page } from "./test";

/*
 * Outils d'audit d'un module (méthode « achever un module ») : chaque page et chaque onglet à une largeur donnée,
 * avec débordements, tableaux sans nom, champs sans libellé et cibles tactiles < 44 px sous 768 px.
 * Utilisés par les specs `*-responsive.spec.ts` des modules.
 */

/** Simule une table PostgREST en lecture (objet unique si le client demande `vnd.pgrst.object`). */
export async function seedTables(page: Page, rows: Record<string, unknown>) {
  for (const [table, json] of Object.entries(rows)) {
    await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET"
      ? route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? (Array.isArray(json) ? json[0] ?? null : json) : (Array.isArray(json) ? json : [json]) })
      : route.fallback());
  }
}

export async function measure(page: Page, where: string, failures: string[]) {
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
        // Les zones à défilement local sont admises : seul ce qui dépasse sans conteneur défilant compte.
        for (let p = el.parentElement; p && p.tagName !== "MAIN"; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (/(auto|scroll|hidden)/.test(s.overflowX)) return false;
        }
        return true;
      }).slice(0, 4).map(el => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")} «${(el.textContent ?? "").trim().slice(0, 40)}»`);
    });
    failures.push(`${where} : débordement ${JSON.stringify(overflow)} ${culprits.join(" | ")}`);
  }
  const unnamed = await page.locator("main table:visible").evaluateAll(t => t.filter(x => !x.getAttribute("aria-label") && !x.getAttribute("aria-labelledby") && !x.querySelector("caption")).length);
  if (unnamed) failures.push(`${where} : ${unnamed} tableau(x) sans nom`);
  const fields = await page.locator('main input:not([type="hidden"]):not([type="checkbox"]), main select, main textarea, main [role="combobox"]').evaluateAll(els => els
    .filter(el => el.getClientRects().length && !el.closest('[aria-hidden="true"]') && !(el as HTMLInputElement).labels?.length && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby"))
    .map(el => `${el.tagName} ${el.getAttribute("placeholder") || el.id || ""}`));
  if (fields.length) failures.push(`${where} : champs sans libellé ${fields.join(", ")}`);
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    // Cibles tactiles : 44 px sur téléphone (docs/design-system.md, « Densité »).
    const small = await page.locator('main button:visible, main a[href]:visible, main [role="tab"]:visible, main [role="checkbox"]:visible').evaluateAll(els => els
      // Un changement d'onglet peut retirer un élément entre sa recherche et sa mesure : il vaut alors 0×0.
      .filter(el => el.getClientRects().length)
      .map(el => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ el, r }) => r.height < 43.5 && !(/^(switch|checkbox)$/.test(el.getAttribute("role") ?? "") && parseFloat(getComputedStyle(el, "::after").height) >= 43.5) && !el.closest("nav[aria-label*='Fil'], nav[aria-label*='fil']") && !el.closest("p, li > span"))
      .map(({ el, r }) => `${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 22)} ${Math.round(r.width)}×${Math.round(r.height)}`));
    if (small.length) failures.push(`${where} : ${small.length} cible(s) < 44 px : ${[...new Set(small)].slice(0, 8).join(" ; ")}`);
  }
}

/** Ouvre une page, la mesure, puis clique chaque onglet visible (relu à chaque tour : des onglets imbriqués apparaissent). */
export async function auditRoute(page: Page, route: string, failures: string[]) {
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
    try { await page.locator('main [role="tab"]:visible').filter({ hasText: next }).first().click({ timeout: 5000 }); }
    catch { failures.push(`${where} : onglet non cliquable`); continue; }
    await page.waitForLoadState("networkidle");
    await measure(page, where, failures);
  }
}

/** Mesure un dialogue ouvert : débordement, contrôles < 44 px ou texte de saisie < 16 px (téléphone). */
export async function measureDialog(page: Page, failures: string[], label: string) {
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  const report = await dialog.evaluate(root => {
    const box = root.getBoundingClientRect();
    const controls = [...root.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), select, textarea, button, [role="combobox"]')]
      .filter(el => el.getClientRects().length && !el.closest('[role="table"], table'));
    const small = controls.map(el => ({ el, r: el.getBoundingClientRect(), s: getComputedStyle(el) }))
      // Un interrupteur garde son dessin de 24 px mais offre 44 px de zone tactile (::after, voir ui/switch.tsx).
      .filter(({ el }) => !(/^(switch|checkbox)$/.test(el.getAttribute("role") ?? "") && parseFloat(getComputedStyle(el, "::after").height) >= 43.5))
      .filter(({ el, r, s }) => r.height < 43.5 || (el.matches("input, select, textarea, [role=combobox]") && parseFloat(s.fontSize) < 16))
      .map(({ el, r, s }) => `${el.tagName.toLowerCase()}«${(el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.id || "").trim().slice(0, 25)}» ${Math.round(r.height)}px/${s.fontSize}`);
    return { controls: controls.length, left: box.left, right: innerWidth - box.right, overflow: root.scrollWidth - root.clientWidth, small };
  });
  expect(report.controls, `${label} : aucun contrôle mesuré`).toBeGreaterThan(1);
  if (report.left < -1 || report.right < -1) failures.push(`${label} : hors écran`);
  if (report.overflow > 1) failures.push(`${label} : débordement interne ${report.overflow}px`);
  if (report.small.length) failures.push(`${label} : ${report.small.length} contrôle(s) < 44 px ou < 16 px : ${report.small.slice(0, 10).join(", ")}`);
}

/**
 * Texte brut d'un PDF généré par jsPDF, flux compressés (FlateDecode) compris : suffisant pour vérifier qu'une mention
 * ASCII figure sur la pièce. Les accents peuvent être encodés autrement : vérifier de préférence des chaînes ASCII.
 */
export async function pdfText(bytes: Buffer): Promise<string> {
  const { inflateSync } = await import("node:zlib");
  const raw = bytes.toString("latin1");
  const parts: string[] = [raw];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try { parts.push(inflateSync(Buffer.from(m[1], "latin1")).toString("latin1")); } catch { /* flux non compressé */ }
  }
  // Les chaînes PDF échappent « ( », « ) » et « \ ».
  return parts.join("\n").replace(/\\([()\\])/g, "$1");
}
