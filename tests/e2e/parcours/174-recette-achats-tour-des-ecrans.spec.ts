import { test, expect, type Page } from "@playwright/test";
import { identifiants, surveiller } from "./outils";

/*
 * Recette du module Achats et Comptes fournisseurs, sur les données laissées par les autres parcours : chaque page, chaque onglet, puis la
 * première pièce de chaque liste, au téléphone, à la tablette et au bureau, en français et en anglais. Lecture seule.
 * Cherche : débordement, chevauchement, texte coupé, clé de traduction brute, cible trop petite, erreur du navigateur, refus du serveur.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const PAGES = ["/procurement", "/procurement/transactions", "/procurement/master-data", "/procurement/reporting", "/procurement/control", "/procurement/settings",
  "/payables", "/payables/transactions", "/payables/payment-planning", "/payables/reporting", "/payables/control", "/payables/settings", "/suppliers"];
const IMAGES = process.env.E2E_IMAGES;

async function mesurer(page: Page, racine: string): Promise<string[]> {
  return page.evaluate(({ racine, largeur }) => {
    const root = [...document.querySelectorAll<HTMLElement>(racine)].at(-1);
    if (!root) return ["zone absente"];
    const out: string[] = [];
    const nom = (e: Element) => `${e.tagName.toLowerCase()} « ${(e.getAttribute("aria-label") || e.textContent || (e as HTMLInputElement).placeholder || e.id || "").replace(/\s+/g, " ").trim().slice(0, 50)} »`;
    const visible = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && e.checkVisibility() && getComputedStyle(e).visibility !== "hidden" && !e.closest("[aria-hidden=true], .sr-only"); };
    const defile = (e: Element) => { for (let p = e.parentElement; p && p !== root; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return p; return null; };
    const page_ = document.documentElement.scrollWidth - innerWidth;
    if (page_ > 1) out.push(`page élargie de ${page_}px`);
    if (root.scrollWidth - root.clientWidth > 1) {
      const bord = root.getBoundingClientRect().right;
      out.push(`débordement ${root.scrollWidth - root.clientWidth}px : ${[...root.querySelectorAll("*")].filter((e) => visible(e) && e.getBoundingClientRect().right > bord + 1 && !defile(e)).slice(0, 3).map(nom).join(" ; ")}`);
    }
    // Texte coupé sans moyen de lire la suite (ni infobulle, ni nom complet).
    const coupes = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,button,a,td,th,dt,dd,p,span,label,[role=tab]")].filter((e) => visible(e) && e.childElementCount === 0 && e.textContent!.trim()
      && e.scrollWidth - e.clientWidth > 2 && /(hidden|clip)/.test(getComputedStyle(e).overflowX) && !e.title && !e.closest("[title]"));
    if (coupes.length) out.push(`${coupes.length} texte(s) coupé(s) : ${coupes.slice(0, 4).map(nom).join(" ; ")}`);
    // Texte écrasé : quelques lettres par ligne.
    const ecrases = [...root.querySelectorAll<HTMLElement>("div,p,span,dd,td,h2,h3")].filter((e) => visible(e) && e.childElementCount === 0 && e.textContent!.trim().length > 12 && e.clientWidth > 0 && e.clientWidth < 40 && e.clientHeight > 110);
    if (ecrases.length) out.push(`${ecrases.length} texte(s) écrasé(s) : ${ecrases.slice(0, 3).map(nom).join(" ; ")}`);
    // Deux commandes qui se recouvrent.
    const cmds = [...root.querySelectorAll<HTMLElement>("button,a[href],input:not([type=hidden]),select,textarea,[role=tab],[role=switch]")].filter((e) => visible(e) && getComputedStyle(e).pointerEvents !== "none" && getComputedStyle(e).display !== "inline");
    const rects = cmds.map((e) => { const r = e.getBoundingClientRect(), s = defile(e)?.getBoundingClientRect(); return s ? { l: Math.max(r.left, s.left), r: Math.min(r.right, s.right), t: Math.max(r.top, s.top), b: Math.min(r.bottom, s.bottom) } : { l: r.left, r: r.right, t: r.top, b: r.bottom }; });
    const chev: string[] = [];
    for (let i = 0; i < cmds.length && chev.length < 4; i++) for (let j = i + 1; j < cmds.length; j++) {
      const a = rects[i], b = rects[j];
      if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 3 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3 && !cmds[i].contains(cmds[j]) && !cmds[j].contains(cmds[i])
        && !cmds[i].closest(".sticky, [data-pin]") && !cmds[j].closest(".sticky, [data-pin]")
        && !(cmds[i].parentElement === cmds[j].parentElement && getComputedStyle(cmds[j]).position === "absolute")) { chev.push(`${nom(cmds[i])} / ${nom(cmds[j])}`); break; }
    }
    if (chev.length) out.push(`chevauchement : ${chev.join(" ; ")}`);
    const cles = root.innerText.match(/\b[a-z]+(_[a-z]+)*:[a-z_]+\.[a-z_.]+|\b[a-z]+_[a-z_]+\.[a-z_]+\b|\{\{[^}]*\}\}|\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/g);
    if (cles) out.push(`texte technique : ${[...new Set(cles)].slice(0, 5).join(", ")}`);
    const muets = cmds.filter((e) => e.matches("input:not([type=checkbox]):not([type=file]),select,textarea") && !(e as HTMLInputElement).labels?.length && !e.getAttribute("aria-label") && !e.getAttribute("aria-labelledby"));
    if (muets.length) out.push(`${muets.length} champ(s) sans libellé : ${muets.slice(0, 3).map(nom).join(" ; ")}`);
    if (largeur < 768) {
      const petits = cmds.filter((e) => e.getBoundingClientRect().height < 43.5 && !e.matches("[role=switch],input[type=checkbox],input[type=radio]") && !e.closest("p, nav, label") && !(e.matches("button") && parseFloat(getComputedStyle(e, "::after").height) >= 43.5));
      if (petits.length) out.push(`${petits.length} cible(s) < 44px : ${[...new Set(petits.map(nom))].slice(0, 4).join(" ; ")}`);
    }
    return out;
  }, { racine, largeur: page.viewportSize()!.width });
}

for (const langue of ["fr", "en"] as const) for (const [largeur, hauteur] of [[390, 844], [768, 1024], [1366, 768]] as const) {
  test(`achats en ${langue} à ${largeur}px : pages, onglets et pièces`, async ({ page }, info) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: largeur, height: hauteur });
    // La langue enregistrée du compte ne change pas : préférence simulée pour cette page seulement.
    await page.route("**/api/v1/me/language", async (r) => { if (r.request().method() !== "GET") return r.continue(); const rep = await r.fetch(); return r.fulfill({ response: rep, json: { ...await rep.json(), user_language: langue, language: langue } }); });
    const obs = surveiller(page);
    const constats: string[] = [];
    let n = 0, pieces = 0;
    const noter = async (ou: string, racine = "main") => {
      for (const c of await mesurer(page, racine)) constats.push(`${ou} : ${c}`);
      if (IMAGES) await page.screenshot({ path: `${IMAGES}/${langue}-${largeur}-${String(++n).padStart(2, "0")}-${ou.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 70)}.png` });
    };
    for (const url of PAGES) {
      obs.etape(url);
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main h1:visible").first(), `${url} : page blanche`).toBeVisible();
      const vus = new Set<string>();
      for (let tour = 0; tour < 30; tour++) {
        const onglets = page.locator('main [role="tab"]:visible');
        const noms = (await onglets.allInnerTexts()).map((t) => t.replace(/\s*\(\d+\)$/, "").trim());
        const i = noms.findIndex((t) => t && !vus.has(t));
        if (i < 0 && tour > 0) break;
        const nom = i < 0 ? "" : noms[i];
        if (i >= 0) { vus.add(nom); await onglets.nth(i).click(); await page.waitForLoadState("networkidle"); await page.waitForTimeout(150); }
        const ou = `${url}${nom && ` › ${nom}`}`;
        obs.etape(ou);
        await noter(ou);
        // Première pièce de la liste : son numéro est un bouton-lien dans la première colonne utile.
        const piece = page.locator("main tbody tr button:visible").filter({ hasText: /\d{2,}|[A-Z]{2,}-/ }).first();
        if (await piece.count()) {
          const avant = page.url();
          await piece.click();
          const zone = page.getByRole("dialog").last();
          if (await zone.waitFor({ timeout: 3_000 }).then(() => true, () => false)) {
            await page.waitForLoadState("networkidle"); await page.waitForTimeout(350);
            pieces++;
            await noter(`${ou} › pièce`, '[role="dialog"]');
            await page.keyboard.press("Escape");
            await zone.waitFor({ state: "hidden", timeout: 3_000 }).catch(() => constats.push(`${ou} › pièce : Échap ne ferme pas`));
          }
          if (page.url().split("?")[0] !== avant.split("?")[0]) { await page.goto(avant); await page.waitForLoadState("networkidle"); }
        }
      }
    }
    console.log(`CONSTATS ${langue} ${largeur}px (${n || "-"} images, ${pieces} pièces) ${JSON.stringify(constats, null, 1)}`);
    await obs.joindre(info);
    expect(pieces).toBeGreaterThan(5);
    expect.soft(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
    expect(constats).toEqual([]);
  });
}
