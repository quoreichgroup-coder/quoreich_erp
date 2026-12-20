import { test, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

/*
 * TUTORIEL DU GRAND LIVRE (WP30), sur site : front → API Java → PostgreSQL local, aucune requête vers Supabase.
 *
 * Cas synthétique « Tutoriel GL <run> » : chaque exécution crée DEUX comptes neufs et SA PROPRE société par les écrans,
 * comme un vrai client. Rien n'est partagé avec les autres parcours ; la réinitialisation consiste à relancer
 * (nouveau run = nouvelle société). Le guide pas à pas correspondant est docs/guides/tutoriel-grand-livre.md.
 *
 *   Administrateur (crée la société, valide)   : tuto-admin-<run>@quoreich-tutoriel.invalid
 *   Comptable (prépare, saisit)                 : tuto-compta-<run>@quoreich-tutoriel.invalid
 *
 * Lancement : voir l'en-tête de playwright.sur-site.config.ts (projet « tutoriel-grand-livre »).
 */
const RUN = process.env.TUTO_RUN ?? new Date().toISOString().replace(/\D/g, "").slice(2, 14);
const SOCIETE = `Tutoriel GL ${RUN}`;
const MOT_DE_PASSE = `Tuto-${RUN}-Grand-Livre!`;
const ADMIN = `tuto-admin-${RUN}@quoreich-tutoriel.invalid`;
const COMPTA = `tuto-compta-${RUN}@quoreich-tutoriel.invalid`;

test.describe.configure({ mode: "serial" });
test.setTimeout(20 * 60_000);

const toast = (page: Page, texte: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

/** Toute requête vers Supabase, toute réponse API ≥ 500 et toute erreur de page sont des incidents. */
function surveiller(page: Page, incidents: string[]) {
  page.on("request", (r) => { if (/supabase\.co\//.test(r.url())) incidents.push(`nuage : ${r.url()}`); });
  page.on("response", (r) => { if (r.status() >= 500) incidents.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  page.on("pageerror", (e) => incidents.push(`page : ${e.message}`));
}

async function inscrire(browser: Browser, baseURL: string, email: string, nom: string, incidents: string[]) {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", timezoneId: "Africa/Ouagadougou" });
  const page = await ctx.newPage();
  surveiller(page, incidents);
  await page.goto("/login");
  await page.getByRole("button", { name: "Créer un compte" }).click();
  await page.getByLabel(/Nom complet/).fill(nom);
  await page.getByPlaceholder("vous@entreprise.com").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.locator("button[type=submit]").click();
  await expect(page.getByRole("button", { name: "Créer un compte" })).toBeVisible();
  await page.getByPlaceholder("vous@entreprise.com").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
  await expect(page.getByText("Chargement…")).toHaveCount(0, { timeout: 60_000 });
  return { ctx, page };
}

async function activerModule(page: Page, libelle: string) {
  await page.goto("/admin/modules");
  const activer = page.getByRole("button", { name: `Activer ${libelle}`, exact: true });
  const desactiver = page.getByRole("button", { name: `Désactiver ${libelle}`, exact: true });
  await expect(activer.or(desactiver)).toBeEnabled();
  if (await desactiver.isVisible()) return;
  await activer.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirmer l’activation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(desactiver).toBeVisible();
}

let admin: { ctx: BrowserContext; page: Page };
let compta: { ctx: BrowserContext; page: Page };
const incidents: string[] = [];

test.afterAll(async () => {
  await admin?.ctx.close();
  await compta?.ctx.close();
});

test("1. l'administrateur crée la société et active le grand livre", async ({ browser }, info) => {
  admin = await inscrire(browser, info.project.use.baseURL!, ADMIN, "Awa Administratrice", incidents);
  const p = admin.page;
  await expect(p).toHaveURL(/\/onboarding/);
  await p.getByRole("button", { name: "Créer une entreprise", exact: true }).click();
  await p.getByLabel("Nom de l’entreprise *").fill(SOCIETE);
  await p.getByRole("checkbox", { name: /Je confirme être administrateur/ }).check();
  await p.getByRole("button", { name: "Créer et continuer" }).click();
  await expect(p.getByText("Étape 2 sur 4")).toBeVisible({ timeout: 60_000 });
  await p.getByLabel("Raison sociale *").fill(`${SOCIETE} SARL`);
  await p.getByLabel("Adresse *").fill("Avenue Kwame Nkrumah, Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(p.getByText("Étape 3 sur 4")).toBeVisible();
  // Préférences : XOF proposé ; langue, formats et fuseau choisis par l'administrateur.
  await p.getByRole("combobox", { name: "Langue par défaut *" }).click();
  await p.getByRole("option", { name: /^Français/ }).first().click();
  await p.getByRole("combobox", { name: "Formats régionaux *" }).click();
  await p.getByRole("option").first().click();
  await p.getByRole("combobox", { name: "Fuseau horaire *" }).fill("Africa/Ouagadougou");
  await p.getByRole("button", { name: "Enregistrer et continuer" }).click();
  await expect(p.getByText("Étape 4 sur 4")).toBeVisible();
  await p.getByRole("button", { name: "Terminer la configuration" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });
  for (const m of ["Grand livre", "Comptes clients", "Comptes fournisseurs"]) await activerModule(p, m);
  await info.attach("étape 1 — modules", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

test("2. le comptable rejoint la société par invitation", async ({ browser }, info) => {
  const p = admin.page;
  await p.goto("/settings?tab=roles");
  await p.getByTestId("authz-tab-invitations").click();
  const roles = p.getByTestId("invitation-role");
  await roles.selectOption(await roles.locator("option", { hasText: /^Comptable$/ }).getAttribute("value") ?? "");
  await p.getByTestId("invitation-note").fill("Comptable du tutoriel");
  await p.getByTestId("invitation-create").click();
  const code = (await p.getByTestId("invitation-last-code").locator("code").innerText()).trim();
  expect(code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);

  compta = await inscrire(browser, info.project.use.baseURL!, COMPTA, "Issa Comptable", incidents);
  const c = compta.page;
  await expect(c).toHaveURL(/\/onboarding/);
  await c.getByRole("button", { name: "Rejoindre une entreprise", exact: true }).click();
  await c.getByLabel(/Code d.invitation/).fill(code);
  await c.getByRole("button", { name: /Rejoindre/ }).last().click();
  await c.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });
  await expect(c.getByText(SOCIETE).first()).toBeVisible({ timeout: 60_000 });
  expect(incidents).toEqual([]);
});

test("3. plan SYSCOHADA et exercice 2025 ouvert", async ({}, info) => {
  const p = admin.page;
  await p.goto("/journal/settings?tab=posting");
  const choix = p.locator("#framework-select");
  await expect(choix).toBeVisible();
  await choix.selectOption(await choix.locator("option", { hasText: /SYSCOHADA/ }).first().getAttribute("value") ?? "");
  await p.getByTestId("btn-apply-framework").click();
  await expect(toast(p, /appliqu/i)).toBeVisible();

  await p.goto("/journal/settings?tab=fiscal");
  const nouveau = p.getByTestId("fiscal-new-year");
  await nouveau.locator("input[type=month]").fill("2025-01");
  await nouveau.locator("input[type=number]").fill("12");
  await p.getByTestId("fiscal-create-year").click();
  const ouvrir = p.locator("[data-testid^=fiscal-open-]").first();
  await ouvrir.click();
  await expect(p.locator("[data-testid^=fiscal-close-all-2025-01]")).toBeVisible();
  await info.attach("étape 3 — exercice 2025", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

/** Cas synthétique : balance de clôture de l'ancien logiciel au 31/12/2024 (équilibrée : 6 500 000 de part et d'autre). */
const BALANCE_OUVERTURE = [
  ["Compte", "Intitulé", "Débit", "Crédit"],
  ["521", "Banques", "5000000", "0"],
  ["311", "Marchandises", "1500000", "0"],
  ["101", "Capital social", "0", "5000000"],
  ["401", "Fournisseurs", "0", "1500000"],
];
const csv = (lignes: string[][]) => Buffer.from("\uFEFF" + lignes.map((l) => l.join(";")).join("\r\n"), "utf-8");

async function creerCompte(page: Page, code: string, intitule: string, type: string) {
  await page.goto("/journal/master-data");
  await page.getByRole("button", { name: "Ajouter un compte" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#acc-code").fill(code);
  await d.locator("#acc-name").fill(intitule);
  await d.locator("#acc-type").selectOption(type);
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toHaveCount(0);
}

test("4. comptes complémentaires et reprise des soldes au 31/12/2024", async ({}, info) => {
  const c = compta.page;
  await creerCompte(c, "101", "Capital social", "equity");
  await creerCompte(c, "6222", "Locations de bâtiments", "expense");

  // Le comptable prépare…
  await c.goto("/journal/settings?tab=opening");
  await c.locator("#opening-date").fill("2024-12-31");
  await c.locator("#opening-file").setInputFiles({ name: "balance-2024.csv", mimeType: "text/csv", buffer: csv(BALANCE_OUVERTURE) });
  await expect(c.getByTestId("opening-prepare")).toBeEnabled();
  await c.getByTestId("opening-prepare").click();
  await expect(c.getByTestId("opening-run").first()).toContainText(/prépar/i);
  await info.attach("étape 4 — reprise préparée", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });

  // … l'administrateur valide (seconde personne). Contrôle « avertir » : le 401 repris (1 500 000) n'a pas de dettes
  // fournisseurs reprises en face, la validation passe et l'écart est affiché.
  const p = admin.page;
  await p.goto("/journal/settings?tab=opening");
  await p.getByTestId("opening-validate").first().click();
  await expect(toast(p, /ne concorde pas/)).toBeVisible();
  await expect(p.getByTestId("opening-run").first()).toContainText("Comptabilisée");
  await expect(p.getByTestId("opening-ap-concordance-status")).toBeVisible();
  await info.attach("étape 4 — reprise validée, concordance 401", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** Choisit une date dans le calendrier de saisie en reculant mois par mois, comme l'utilisateur. */
async function choisirDate(page: Page, iso: string) {
  const [a, m, j] = iso.split("-").map(Number);
  await page.getByRole("button", { name: /\d{4}|Choisir une date/ }).first().click();
  const cible = `${MOIS[m - 1]} ${a}`;
  for (let i = 0; i < 48 && !(await page.getByText(cible, { exact: true }).isVisible()); i++) {
    await page.getByRole("button", { name: /previous month/i }).click();
  }
  // Les jours du mois voisin (« day-outside ») sont affichés en bordure de grille : ils sont exclus.
  await page.locator("button[name=day]:not(.day-outside)").getByText(String(j), { exact: true }).click();
}

type Ligne = { compte: string; debit?: number; credit?: number };

async function saisirEcriture(page: Page, date: string, libelle: string, lignes: Ligne[]) {
  await page.goto("/journal");
  await page.getByRole("button", { name: "Nouvelle écriture" }).first().click();
  await choisirDate(page, date);
  await page.getByPlaceholder("Libellé de l'écriture").fill(libelle);
  const table = page.getByRole("table", { name: "Lignes de l'écriture" });
  while ((await table.getByRole("combobox", { name: "Compte de la ligne" }).count()) < lignes.length) {
    await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  }
  for (const [i, l] of lignes.entries()) {
    await table.getByRole("combobox", { name: "Compte de la ligne" }).nth(i).click();
    await page.getByRole("option", { name: new RegExp(`^${l.compte} `) }).click();
    await table.getByRole("textbox", { name: "Libellé de la ligne" }).nth(i).fill(libelle);
    if (l.debit) await table.getByRole("spinbutton", { name: "Débit" }).nth(i).fill(String(l.debit));
    if (l.credit) await table.getByRole("spinbutton", { name: "Crédit" }).nth(i).fill(String(l.credit));
  }
  await expect(page.getByText("Équilibrée", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Comptabiliser" }).click();
  const fini = page.getByRole("heading", { name: "Nouvelle écriture" });
  try { await expect(fini).toHaveCount(0, { timeout: 30_000 }); } catch (e) {
    await test.info().attach(`saisie refusée — ${libelle}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    throw e;
  }
}

test("5. écritures de l'exercice 2025 saisies par le comptable", async ({}, info) => {
  const c = compta.page;
  await saisirEcriture(c, "2025-01-31", "Loyer de janvier 2025", [{ compte: "6222", debit: 300000 }, { compte: "521", credit: 300000 }]);
  await saisirEcriture(c, "2025-02-10", "Règlement fournisseur repris", [{ compte: "401", debit: 1500000 }, { compte: "521", credit: 1500000 }]);
  await saisirEcriture(c, "2025-02-20", "Vente au comptant", [{ compte: "521", debit: 2000000 }, { compte: "701", credit: 2000000 }]);
  await c.goto("/journal/transactions?tab=manual");
  await expect(c.getByText("Vente au comptant").first()).toBeVisible();
  await info.attach("étape 5 — écritures manuelles", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});
