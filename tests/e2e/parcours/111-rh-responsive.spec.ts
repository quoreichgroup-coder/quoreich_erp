import { test, expect, type Page } from "@playwright/test";
import { identifiants } from "./outils";

/*
 * Présentation adaptative du module RH / Paie : chaque écran et chaque onglet, sur téléphone (360 et 390 px), tablette
 * (768 et 1024 px) et bureau (1280 et 1440 px), largeurs du gel HRP-UI-07. Échoue si la page défile en largeur, si un bouton, un champ, une liste ou un titre
 * sort de l'écran hors d'une zone défilante (tableau), ou si deux commandes se chevauchent. Lecture seule : la
 * société de test garde les données des parcours RH (95, 108-110).
 * RESPONSIVE_ECRANS=hr/time,hr/settings limite les écrans (sans « / » initial : Git Bash réécrit les chemins).
 * RESPONSIVE_LARGEURS=390,1280 limite les largeurs.
 * RESPONSIVE_AUDIT=1 relève tous les écarts sans échouer (diagnostic).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const LARGEURS = process.env.RESPONSIVE_LARGEURS ? process.env.RESPONSIVE_LARGEURS.split(",").map(Number) : [360, 390, 768, 1024, 1280, 1440];
const ECRANS = process.env.RESPONSIVE_ECRANS ? process.env.RESPONSIVE_ECRANS.split(",").map((e) => `/${e.replace(/^\//, "")}`) : ["/hr", "/hr/transactions", "/hr/payroll", "/hr/time", "/hr/payments", "/hr/employees", "/hr/reporting",
  "/hr/control", "/hr/me", "/hr/settings"];

/** Boutons qui ouvrent une boîte de dialogue, par écran ; la première occurrence visible est ouverte. */
const DIALOGUES: Record<string, (string | RegExp)[]> = {
  "/hr/transactions": ["Nouveau cycle"],
  "/hr/payroll": ["Nouveau cycle", "Ouvrir"],
  "/hr/employees": ["Nouvel employé", "Importer CSV", "Mise à jour CSV", "Contrats et échéances",
    /^Voir les détails de /, /^Mouvements RH de /, /^Rubriques de paie de /],
};

type Ecart = { type: string; quoi: string };

async function ecarts(page: Page, racine = "main"): Promise<Ecart[]> {
  return page.evaluate((racine) => {
    const vw = document.documentElement.clientWidth;
    const out: { type: string; quoi: string }[] = [];
    const nom = (el: Element) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${el.getAttribute("type") ? `[${el.getAttribute("type")}]` : ""} « ${((el as HTMLElement).innerText || (el as HTMLInputElement).placeholder
      || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 50)} »`;
    const visible = (el: Element) => {
      // checkVisibility écarte le contenu d'un <details> fermé, les éléments transparents (opacity 0, champs
      // natifs cachés derrière un composant) et ceux masqués par CSS.
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    };
    // Un élément dans une zone qui défile en largeur (tableau) peut dépasser : on fait défiler la zone.
    const dansZoneDefilante = (el: Element) => {
      // La zone mesurée (main ou la boîte de dialogue) défile elle-même : son débordement est mesuré à part.
      for (let p = el.parentElement; p && p !== zone && p !== document.body; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true;
      }
      return false;
    };
    if (document.documentElement.scrollWidth > vw + 1) out.push({ type: "page", quoi: `largeur ${document.documentElement.scrollWidth} > ${vw}` });
    const zone = document.querySelector(racine);
    if (!zone) return out;
    const boite = zone.getBoundingClientRect();
    if (zone.scrollWidth > zone.clientWidth + 1) {
      // Désigne les éléments les plus profonds qui sortent de la zone : c'est eux qu'il faut corriger.
      const sortants = [...zone.querySelectorAll("*")].filter((el) => el.getBoundingClientRect().right > boite.right + 1);
      const feuilles = sortants.filter((el) => !sortants.some((autre) => autre !== el && el.contains(autre))).slice(0, 3);
      const cause = feuilles.map((el) => `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").split(" ").slice(0, 4).join(".")} « ${((el as HTMLElement).innerText ?? "").trim().slice(0, 30)} »`).join(" ; ");
      out.push({ type: "page", quoi: `${racine} ${zone.scrollWidth} > ${zone.clientWidth} (${cause})` });
    }
    if (racine !== "main" && (boite.left < -1 || boite.right > vw + 1)) out.push({ type: "deborde", quoi: `boîte de dialogue [${Math.round(boite.left)}–${Math.round(boite.right)}]` });
    const commandes = [...zone.querySelectorAll("button, input, select, textarea, [role=combobox], [role=tab], h1, h2, h3, label")]
      .filter(visible);
    for (const el of commandes) {
      const r = el.getBoundingClientRect();
      if ((r.right > vw + 1 || r.left < -1) && !dansZoneDefilante(el)) out.push({ type: "deborde", quoi: `${nom(el)} [${Math.round(r.left)}–${Math.round(r.right)}]` });
    }
    // Chevauchement : deux commandes interactives (hors cases à cocher imbriquées) dont les rectangles se coupent.
    const actives = commandes.filter((el) => el.matches("button, input:not([type=checkbox]):not([type=hidden]), select, textarea, [role=combobox]"));
    for (let i = 0; i < actives.length; i++) {
      for (let j = i + 1; j < actives.length; j++) {
        const a = actives[i], b = actives[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 2 && h > 2) out.push({ type: "chevauche", quoi: `${nom(a)} × ${nom(b)}` });
      }
    }
    return out;
  }, racine);
}

async function onglets(page: Page): Promise<string[]> {
  return page.locator("main [role=tablist] [role=tab]").allInnerTexts();
}

test("RH / Paie : aucun débordement ni chevauchement sur téléphone, tablette et bureau", async ({ page }) => {
  test.setTimeout(45 * 60_000);
  const releve: string[] = [];
  for (const largeur of LARGEURS) {
    await page.setViewportSize({ width: largeur, height: largeur < 800 ? 900 : 860 });
    for (const ecran of ECRANS) {
      await page.goto(ecran);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main")).toBeVisible();
      const noms = await onglets(page);
      const passes = noms.length ? noms : [""];
      for (const onglet of passes) {
        if (onglet) {
          await page.locator("main [role=tablist] [role=tab]").filter({ hasText: onglet.trim() }).first().click();
          await page.waitForLoadState("networkidle");
          await page.waitForTimeout(250);
        }
        for (const e of await ecarts(page)) releve.push(`${largeur}px ${ecran}${onglet ? ` › ${onglet.trim()}` : ""} — ${e.type} : ${e.quoi}`);
      }
      for (const bouton of DIALOGUES[ecran] ?? []) {
        const declencheur = page.locator("main").getByRole("button", typeof bouton === "string" ? { name: bouton, exact: true } : { name: bouton }).first();
        if (!(await declencheur.isVisible())) { releve.push(`${largeur}px ${ecran} — absent : bouton « ${bouton} »`); continue; }
        await declencheur.click();
        const dialogue = page.getByRole("dialog").last();
        await expect(dialogue).toBeVisible();
        await page.waitForLoadState("networkidle");
        await page.waitForTimeout(400); // fin de l'animation d'ouverture (zoom)
        const ongletsDialogue = await dialogue.locator("[role=tablist] [role=tab]").allInnerTexts();
        for (const onglet of ongletsDialogue.length ? ongletsDialogue : [""]) {
          if (onglet) {
            await dialogue.locator("[role=tablist] [role=tab]").filter({ hasText: onglet.trim() }).first().click();
            await page.waitForLoadState("networkidle");
            await page.waitForTimeout(250);
          }
          for (const e of await ecarts(page, "[role=dialog]:last-of-type")) {
            releve.push(`${largeur}px ${ecran} › « ${bouton} »${onglet ? ` › ${onglet.trim()}` : ""} — ${e.type} : ${e.quoi}`);
          }
        }
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toHaveCount(0);
      }
    }
  }
  const uniques = [...new Set(releve)];
  test.info().annotations.push({ type: "écarts", description: String(uniques.length) });
  if (uniques.length) await test.info().attach("ecarts-responsive.txt", { body: uniques.join("\n"), contentType: "text/plain" });
  if (process.env.RESPONSIVE_AUDIT === "1") { console.log(uniques.join("\n")); return; }
  expect(uniques, uniques.join("\n")).toEqual([]);
});
