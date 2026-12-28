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
// Saisis par la société (types d'avis, motifs, noms d'atelier et d'emplacement) : ils restent dans sa langue. Un graphe coupe « Équipement indisponible » en deux lignes.
const DONNEES = new Set(["Panne", "Demande de travaux", "Pièces", "Arrêt de l'équipement", "Équipement", "Mécanique", "Énergie"]);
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

for (const largeur of [390, 820, 1440]) test(`permis de travail en anglais à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await enAnglais(page);
  await seedMaintenance(page);
  const type = { id: "pt1", code: "LOTO", name: "Lockout", requires_isolation: true, max_hours: 12, precautions: ["Area marked off"], active: true, version: 1 };
  const cadenas = { id: "l0", seq: 1, energy: "electrical", point: "Breaker Q12", lock_number: "L-01", applied_by: "x", applied_by_name: "Issa Ouédraogo", applied_at: "2026-12-27T08:00:00Z",
    verified_by_name: "Awa Traoré", verified_at: "2026-12-27T08:05:00Z", removed_by_name: null, removed_at: null, remove_reason: null };
  const permis = { id: "p1", number: "PT-2026-0001", version: 2, status: "issued", expired: false, work_order_id: "o2", order_number: "OT-2026-0003", order_title: "Alignment", equipment_code: "EQ-0003", equipment_name: "Mill 2",
    type_id: "pt1", type_name: "Lockout", max_hours: 12, requires_isolation: true, hazards: "400 V", precautions: [{ label: "Area marked off", done: true }], prepared_by: "x", prepared_by_name: "Issa Ouédraogo",
    issued_by_name: "Awa Traoré", issued_at: "2026-12-27T08:10:00Z", valid_to: "2026-12-27T18:00:00Z", closed_by_name: null, closed_at: null, close_note: null, locks: [cadenas] };
  await page.route(/\/rest\/v1\/rpc\/maintenance(\?|$)/, (r) => (r.request().postDataJSON() as { _action: string })._action === "read_permits"
    ? r.fulfill({ json: { enabled: true, second_person: true, version: 1, types: [type], required_type_id: "pt1", blocker: null, permits: [permis] } }) : r.fallback());
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await page.getByTestId("eam-order-sections").getByRole("tab", { name: /^Permits/ }).click({ timeout: 30_000 });
  await expect(page.getByTestId("eam-permit")).toContainText("PT-2026-0001");
  await controler(page, "permis de l'ordre", largeur);
  await page.screenshot({ path: `test-results/anglais-permis-${largeur}.png`, fullPage: true });
  await page.getByRole("button", { name: "Prepare a permit" }).click();
  await controler(page, "préparation", largeur);
  for (const chemin of ["/maintenance/settings?tab=permits", "/maintenance/control?tab=permits"]) {
    await page.goto(chemin);
    await expect(page.locator("main table:visible").first()).toBeVisible({ timeout: 30_000 });
    await controler(page, chemin, largeur);
  }
});
