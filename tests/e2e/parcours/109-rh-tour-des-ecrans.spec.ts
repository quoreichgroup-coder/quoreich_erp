import { test, expect, type Page } from "@playwright/test";
import { identifiants, surveiller } from "./outils";

/*
 * Tour du module RH et paie (3 déc. 2026) : chaque page et chacun de ses onglets s'ouvre sans erreur du navigateur,
 * sans requête refusée et sans page blanche. Lecture seule : rien n'est écrit.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const PAGES = ["/hr", "/hr/transactions", "/hr/payroll", "/hr/time", "/hr/payments", "/hr/me", "/hr/employees",
  "/hr/reporting", "/hr/control", "/hr/settings"];

test("RH : toutes les pages et tous les onglets s'ouvrent sans erreur", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const vus: string[] = [];
  for (const url of PAGES) {
    obs.etape(`page ${url}`);
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main, [role=main]").first(), `${url} : page blanche`).toBeVisible();
    const onglets = page.getByRole("tab");
    const n = await onglets.count();
    for (let i = 0; i < n; i++) {
      const onglet = onglets.nth(i);
      if (!(await onglet.isVisible()) || (await onglet.isDisabled())) continue;
      const nom = (await onglet.innerText()).trim();
      obs.etape(`page ${url} → onglet « ${nom} »`);
      vus.push(`${url} › ${nom}`);
      await onglet.click();
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main, [role=main]").first(), `${url} / ${nom} : page blanche`).toBeVisible();
    }
  }
  console.log(`onglets ouverts (${vus.length}) : ${vus.join(" | ")}`);
  expect(vus.length).toBeGreaterThanOrEqual(13);
  await obs.joindre(testInfo);
  expect(obs.inattendus()).toEqual([]);
});

/** Fenêtre entièrement dans l'écran, sans défilement horizontal, dernier bouton atteignable. */
async function verifierFenetre(page: Page, quoi: string) {
  const fenetre = page.getByRole("dialog").last();
  await expect(fenetre, quoi).toBeVisible();
  await page.waitForTimeout(250); // fin de l'animation d'ouverture (zoom)
  const vue = page.viewportSize()!;
  const b = (await fenetre.boundingBox())!;
  expect(b.x, `${quoi} : bord gauche`).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width, `${quoi} : bord droit`).toBeLessThanOrEqual(vue.width + 1);
  expect(b.y, `${quoi} : haut`).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height, `${quoi} : bas`).toBeLessThanOrEqual(vue.height + 1);
  const debord = await fenetre.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hors = [...el.querySelectorAll<HTMLElement>("input, select, textarea, button, table, label")]
      .filter((x) => x.offsetParent && !x.closest(".overflow-x-auto, .overflow-auto"))
      .filter((x) => x.getBoundingClientRect().right > r.right + 1)
      .map((x) => x.getAttribute("aria-label") || x.textContent?.trim().slice(0, 30) || x.tagName);
    return { horizontal: el.scrollWidth - el.clientWidth, hors };
  });
  expect(debord.horizontal, `${quoi} : défilement horizontal`).toBeLessThanOrEqual(1);
  expect(debord.hors, `${quoi} : contrôles coupés à droite`).toEqual([]);
  const dernier = fenetre.getByRole("button").filter({ hasNotText: /^Close$|^Fermer la fenêtre$/ }).last();
  await dernier.scrollIntoViewIfNeeded();
  await expect(dernier, `${quoi} : dernier bouton atteignable`).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${quoi} : page élargie`).toBeLessThanOrEqual(1);
}

for (const [largeur, hauteur] of [[390, 844], [768, 1024], [1366, 768]] as const) {
  test(`RH : fenêtres lisibles et complètes à ${largeur}×${hauteur}`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const obs = surveiller(page);
    await page.setViewportSize({ width: largeur, height: hauteur });
    const ouvrir = async (url: string, bouton: RegExp, quoi: string) => {
      obs.etape(`${largeur} px : ${quoi}`);
      if (!page.url().endsWith(url)) { await page.goto(url); await page.waitForLoadState("networkidle"); }
      await page.getByRole("button", { name: bouton }).first().click();
      await verifierFenetre(page, `${quoi} (${largeur} px)`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    };
    await ouvrir("/hr/employees", /^(Nouvel employé|Créer un employé)$/, "fiche salarié (création)");
    await ouvrir("/hr/employees", /Importer CSV/, "import des salariés");
    await ouvrir("/hr/employees", /^Modifier$/, "fiche salarié (modification)");
    await ouvrir("/hr/employees", /^Mouvements/, "mouvements du salarié");
    await ouvrir("/hr/employees", /^Rubriques/, "rubriques du salarié");
    await ouvrir("/hr/payroll", /^Nouveau cycle$/, "nouveau cycle");

    obs.etape(`${largeur} px : cycle et bulletin`);
    await page.getByRole("button", { name: /^Ouvrir$/ }).first().click();
    await verifierFenetre(page, `cycle de paie (${largeur} px)`);
    const lignes = page.getByRole("dialog").getByRole("tab", { name: /^Lignes/ });
    await lignes.click();
    await page.getByRole("dialog").getByRole("button", { name: /^Bulletin/ }).first().click();
    await verifierFenetre(page, `bulletin de paie (${largeur} px)`);
    await obs.joindre(testInfo);
    expect(obs.inattendus()).toEqual([]);
  });
}
