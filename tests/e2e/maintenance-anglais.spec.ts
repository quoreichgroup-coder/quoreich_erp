import { readFileSync, writeFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";
import { ECRANS_MAINTENANCE } from "./fixtures/maintenance-ecrans";

// Tout le module en anglais, à cinq largeurs : aucun débordement, aucun libellé resté en français, aucune clé brute.
type Arbre = { [k: string]: string | Arbre };
const valeurs = (langue: string) => {
  const lus = new Set<string>();
  const lire = (a: Arbre) => { for (const v of Object.values(a)) if (typeof v === "string") lus.add(v.trim()); else lire(v); };
  for (const ns of ["maintenance", "common", "modules", "nav", "documents"]) lire(JSON.parse(readFileSync(`src/i18n/locales/${langue}/${ns}.json`, "utf8")) as Arbre);
  return lus;
};
// Saisis par la société (types d'avis, motifs) : ils restent dans sa langue. Un graphe coupe « Équipement indisponible » en deux lignes.
const DONNEES = new Set(["Panne", "Demande de travaux", "Pièces", "Arrêt de l'équipement", "Équipement"]);
const anglais = valeurs("en"), francaisSeul = new Set([...valeurs("fr")].filter((v) => !anglais.has(v) && /\p{L}{3}/u.test(v)));

async function enAnglais(page: Page) {
  const contexte = { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
    tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] };
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: contexte }));
}
/** Textes et libellés d'accessibilité de l'écran, un par nœud. */
const textes = (page: Page) => page.evaluate(() => {
  const lus = new Set<string>(), w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) if (!/^(SCRIPT|STYLE)$/.test(w.currentNode.parentElement!.tagName)) lus.add(w.currentNode.textContent!.trim());
  for (const e of document.querySelectorAll("[aria-label],[placeholder],[title]")) for (const a of ["aria-label", "placeholder", "title"]) lus.add(e.getAttribute(a)?.trim() ?? "");
  return [...lus].filter(Boolean);
});

async function controler(page: Page, quoi: string, largeur: number) {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main")!, l = innerWidth;
    const coupes = [...main.querySelectorAll("table")].filter((t) => t.offsetParent && t.parentElement!.scrollWidth > t.parentElement!.clientWidth + 1).map((t) => t.getAttribute("aria-label"));
    // Un bouton dont le texte dépasse son cadre : l'anglais n'a pas la même longueur que le français.
    const boutons = [...document.querySelectorAll<HTMLElement>("main button, main a, [role=dialog] button")].filter((b) => b.offsetParent && b.innerText && b.scrollWidth > b.clientWidth + 2 && getComputedStyle(b).display !== "inline" && !b.closest("[data-testid=eam-gantt]")).map((b) => b.innerText.slice(0, 40));
    return { page: document.documentElement.scrollWidth - l, main: main.scrollWidth - main.clientWidth, coupes, boutons };
  });
  expect.soft(Math.max(m.page, m.main), `${quoi} : débordement`).toBeLessThanOrEqual(0);
  if (largeur < 768) expect.soft(m.coupes, `${quoi} : tableaux coupés`).toEqual([]);
  expect.soft(m.boutons, `${quoi} : boutons trop étroits`).toEqual([]);
  const lus = await textes(page);
  expect.soft(lus.filter((t) => francaisSeul.has(t) && !DONNEES.has(t)), `${quoi} : textes restés en français`).toEqual([]);
  expect.soft(lus.filter((t) => /^(maintenance|common|modules|nav|documents)[:.][a-z_.]+$/.test(t)), `${quoi} : clés brutes`).toEqual([]);
  return lus;
}

for (const largeur of [320, 390, 768, 1024, 1440]) test(`module en anglais à ${largeur}px`, async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: largeur, height: 900 });
  await enAnglais(page);
  await seedMaintenance(page);
  const vus = new Set<string>();
  for (const chemin of ECRANS_MAINTENANCE) {
    await page.goto(chemin);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByText(/^(Chargement|Loading)…$/)).toHaveCount(0);
    await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
    for (const t of await controler(page, chemin, largeur)) vus.add(`${chemin}\t${t}`);
  }
  if (process.env.E2E_TEXTES) writeFileSync(`${process.env.E2E_TEXTES}-${largeur}.txt`, [...vus].join("\n"));
});

for (const largeur of [390, 820, 1440]) test(`attente et réouverture en anglais à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await enAnglais(page);
  await seedMaintenance(page);
  const commande = async (nom: string) => {
    const barre = page.getByTestId("eam-order-actions");
    await barre.getByRole("button", { name: "More actions" }).click({ timeout: 30_000 });
    await page.getByRole("menuitem", { name: nom }).click();
  };
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await commande("Put on hold");
  const attente = page.getByTestId("eam-wait-order");
  await expect(attente.getByRole("button", { name: "Put on hold" })).toBeVisible();
  await controler(page, "attente", largeur);
  await page.screenshot({ path: `test-results/anglais-attente-${largeur}.png` });
  await page.goto("/maintenance/transactions?tab=orders&order=o3");
  await page.getByTestId("eam-order-actions").waitFor({ timeout: 30_000 });
  const direct = page.getByTestId("eam-order-actions").getByRole("button", { name: "Reopen the order" });
  if (await direct.count()) await direct.click(); else await commande("Reopen the order");
  await expect(page.getByTestId("eam-reopen-order")).toBeVisible();
  await controler(page, "réouverture", largeur);
  await page.screenshot({ path: `test-results/anglais-reouverture-${largeur}.png` });
});

for (const largeur of [390, 820, 1440]) test(`saisie du temps en anglais à ${largeur}px : durée calculée, technicien choisi`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await enAnglais(page);
  await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  const barre = page.getByTestId("eam-order-actions");
  await barre.waitFor({ timeout: 30_000 });
  const plus = barre.getByRole("button", { name: "More actions" }), direct = barre.getByRole("button", { name: "Record time", exact: true });
  if (await direct.count()) await direct.click();
  else { await plus.click(); await page.getByRole("menuitem", { name: "Record time", exact: true }).click(); }
  await page.locator("#eam-confirm-op").selectOption("op4");
  await page.locator("#eam-confirm-span-start").fill("2026-12-20T08:00");
  await page.locator("#eam-confirm-span-end").fill("2026-12-20T10:30");
  await expect(page.locator("#eam-confirm-hours")).toHaveValue("2.5");
  await expect(page.locator("#eam-confirm-worker optgroup").first()).toHaveAttribute("label", "Technicians of work center ELE");
  await controler(page, "saisie du temps", largeur);
  await page.screenshot({ path: `test-results/temps-anglais-${largeur}.png` });
});
