import { test, expect as attendre, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { champ, ligne } from "../parcours/champs";

// Poste de travail chargé (plusieurs piles Docker) : 15 s par vérification au lieu des 5 s par défaut.
const expect = attendre.configure({ timeout: 15_000 });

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
 *
 * MODE NUAGE (E2E_TUTORIEL_NUAGE=1, projet « tutoriel-grand-livre-nuage » de playwright.parcours.config.ts) : le nuage
 * exige la confirmation par e-mail, et les adresses .invalid n'en reçoivent pas. Les deux comptes sont donc créés
 * confirmés et sans société par scripts/e2e/comptes-tutoriel.sql (même TUTO_RUN, même mot de passe
 * E2E_TUTORIEL_PASSWORD), puis le tutoriel s'y CONNECTE au lieu de s'inscrire. Le reste du cas est identique.
 * Recette uniquement : la configuration refuse le projet de production (décision DIR-02).
 */
const NUAGE = process.env.E2E_TUTORIEL_NUAGE === "1";
if (NUAGE && (!process.env.TUTO_RUN || !process.env.E2E_TUTORIEL_PASSWORD)) {
  throw new Error("Mode nuage : TUTO_RUN et E2E_TUTORIEL_PASSWORD sont obligatoires (comptes créés par scripts/e2e/comptes-tutoriel.sql).");
}
const RUN = process.env.TUTO_RUN ?? new Date().toISOString().replace(/\D/g, "").slice(2, 14);
const SOCIETE = `Tutoriel GL ${RUN}`;
const MOT_DE_PASSE = NUAGE ? process.env.E2E_TUTORIEL_PASSWORD! : `Tuto-${RUN}-Grand-Livre!`;
const ADMIN = `tuto-admin-${RUN}@quoreich-tutoriel.invalid`;
const COMPTA = `tuto-compta-${RUN}@quoreich-tutoriel.invalid`;

test.describe.configure({ mode: "serial" });
test.setTimeout(20 * 60_000);

const toast = (page: Page, texte: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

/** Toute réponse ≥ 500 et toute erreur de page sont des incidents ; sur site, toute requête vers Supabase aussi. */
function surveiller(page: Page, incidents: string[]) {
  if (!NUAGE) page.on("request", (r) => { if (/supabase\.co\//.test(r.url())) incidents.push(`nuage : ${r.url()}`); });
  page.on("response", (r) => { if (r.status() >= 500) incidents.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  page.on("pageerror", (e) => incidents.push(`page : ${e.message}`));
}

async function inscrire(browser: Browser, baseURL: string, email: string, nom: string, incidents: string[]) {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", timezoneId: "Africa/Ouagadougou" });
  const page = await ctx.newPage();
  surveiller(page, incidents);
  await page.goto("/login");
  if (!NUAGE) {
    await page.getByRole("button", { name: "Créer un compte" }).click();
    await page.getByLabel(/Nom complet/).fill(nom);
  }
  await page.getByPlaceholder("vous@entreprise.com").fill(email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(MOT_DE_PASSE);
  await page.locator("button[type=submit]").click();
  // Sur site, l'inscription ouvre la session : le compte entre directement dans l'application (anomalie A2 corrigée).
  // Dans le nuage, le compte préparé (confirmé, sans société) se connecte.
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
  for (const m of ["Grand livre", "Comptes clients", "Comptes fournisseurs", "Trésorerie", "Gestion des stocks", "Centre de rapports"]) await activerModule(p, m);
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

test("3. plan SYSCOHADA et exercice 2025 ouvert", async () => {
  const info = test.info();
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
  ["571", "Caisse", "1500000", "0"],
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

test("4. comptes complémentaires et reprise des soldes au 31/12/2024", async () => {
  const info = test.info();
  const c = compta.page;
  await creerCompte(c, "101", "Capital social", "equity");
  await creerCompte(c, "6222", "Locations de bâtiments", "expense");
  await creerCompte(c, "631", "Frais bancaires", "expense");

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

test("5. écritures de l'exercice 2025 saisies par le comptable", async () => {
  const info = test.info();
  const c = compta.page;
  await saisirEcriture(c, "2025-01-31", "Loyer de janvier 2025", [{ compte: "6222", debit: 300000 }, { compte: "521", credit: 300000 }]);
  await saisirEcriture(c, "2025-02-10", "Règlement fournisseur repris", [{ compte: "401", debit: 1500000 }, { compte: "521", credit: 1500000 }]);
  await saisirEcriture(c, "2025-02-20", "Vente au comptant", [{ compte: "521", debit: 2000000 }, { compte: "701", credit: 2000000 }]);
  await c.goto("/journal/transactions?tab=manual");
  await expect(c.getByText("Vente au comptant").first()).toBeVisible();
  await info.attach("étape 5 — écritures manuelles", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

/** Ligne 1 d'une facture : libellé, quantité 1, prix HT, code TVA 18 % (codes chargés avec le formulaire). */
test("5 bis. import d'écritures depuis un fichier : préparé par le comptable, validé par l'administrateur", async () => {
  const info = test.info();
  const c = compta.page;
  // Deux pièces de juin 2025 qui se compensent (caisse ↔ banque) : le tutoriel montre l'import sans changer ses soldes
  // attendus (571 = 1 500 000, résultat 2 395 000). Une ligne par imputation ; les lignes d'une même pièce font une écriture.
  const fichier = [
    ["Pièce", "Date", "Compte", "Libellé", "Débit", "Crédit"],
    [`IMP-${RUN}-1`, "15/06/2025", "571", "Retrait pour la caisse", "100 000", ""],
    [`IMP-${RUN}-1`, "15/06/2025", "521", "Retrait pour la caisse", "", "100 000"],
    [`IMP-${RUN}-2`, "16/06/2025", "521", "Versement de la caisse", "100 000", ""],
    [`IMP-${RUN}-2`, "16/06/2025", "571", "Versement de la caisse", "", "100 000"],
  ];
  await c.goto("/journal/transactions?tab=import");
  await c.locator("#entry-import-file").setInputFiles({ name: "ecritures-juin-2025.csv", mimeType: "text/csv", buffer: csv(fichier) });
  await expect(c.getByTestId("entry-import-prepare")).toBeEnabled();
  await c.getByTestId("entry-import-prepare").click();
  await expect(c.getByTestId("entry-import-run").first()).toContainText("Préparé");
  await expect(c.getByTestId("entry-import-run").first()).toContainText("Prêt à valider");
  await info.attach("étape 5 bis — import préparé (4 lignes, 2 pièces)", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });

  const p = admin.page;
  await p.goto("/journal/transactions?tab=import");
  await p.getByTestId("entry-import-validate").first().click();
  await expect(toast(p, /Écritures importées/)).toBeVisible();
  await expect(p.getByTestId("entry-import-run").first()).toContainText("Importé");
  await p.goto("/journal/transactions?tab=manual");
  await expect(p.getByText("Versement de la caisse").first()).toBeVisible();
  await info.attach("étape 5 bis — écritures importées", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

async function ligneTva(d: Locator, libelle: string, ht: string) {
  await d.getByLabel("Libellé ligne 1").fill(libelle);
  await d.getByLabel("Quantité ligne 1").fill("1");
  await d.getByLabel("Prix unitaire ligne 1").fill(ht);
  const code = d.getByLabel("Code TVA ligne 1");
  await expect(code.locator("option", { hasText: "TVA18" })).toBeAttached();
  await code.selectOption(await code.locator("option", { hasText: "TVA18" }).getAttribute("value") ?? "");
}

const CLIENT = `Client Tutoriel ${RUN}`;
const FOURNISSEUR = `Fournisseur Tutoriel ${RUN}`;
const FACTURE_FOURNISSEUR = `FF-${RUN}`;

test("6. TVA : facture client, facture fournisseur approuvée, déclaration de mars-avril gelée", async () => {
  const info = test.info();
  const p = admin.page;
  const c = compta.page;

  // Code TVA de la société (aucun taux légal n'est pré-rempli) : réservé à l'administrateur.
  await p.goto("/settings?tab=tax");
  await p.locator("#new-tax-code").fill("TVA18");
  await p.locator("#new-tax-name").fill("TVA 18 %");
  await p.locator("#new-tax-rate").fill("18");
  await p.getByRole("button", { name: "Créer le code" }).click();
  await expect(p.getByTestId("tax-code-TVA18")).toBeVisible();

  // Société sans module Achats : une facture fournisseur ne cite pas de bon de commande.
  // Par défaut le bon de commande est obligatoire ; l'administrateur le rend optionnel (Comptes fournisseurs → Paramètres).
  await p.goto("/payables/settings");
  await p.waitForLoadState("networkidle");
  await p.locator("#ap-po-required").selectOption("optional");
  await p.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
  await expect(p.locator("[data-sonner-toast]").first()).toBeVisible();
  await p.reload();
  await expect(p.locator("#ap-po-required")).toHaveValue("optional");

  // Tiers créés par le comptable.
  await c.goto("/customers");
  await c.getByRole("button", { name: /Ajouter un client/i }).click();
  let d = c.getByRole("dialog");
  await d.getByPlaceholder("Raison sociale ou nom").fill(CLIENT);
  await d.getByRole("button", { name: "Créer le client" }).click();
  await expect(d).toBeHidden();
  await c.goto("/suppliers");
  await c.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  d = c.getByRole("dialog");
  await d.getByLabel("Nom du fournisseur *").fill(FOURNISSEUR);
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden({ timeout: 60_000 });

  // Facture client du 15/03/2025 : 1 000 000 HT + 180 000 TVA, émise à la création.
  await c.goto("/receivables/transactions");
  await c.getByRole("button", { name: /Nouvelle facture client/ }).click();
  d = c.getByRole("dialog");
  await d.locator("#ar-invoice-field-1").selectOption({ label: CLIENT });
  await d.locator("#ar-invoice-field-2").fill("2025-03-15");
  await d.locator("#ar-invoice-field-3").fill("2025-04-14");
  await ligneTva(d, "Prestation de conseil", "1000000");
  await expect(d).toContainText("1 180 000");
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden({ timeout: 60_000 });
  await expect(ligne(c, CLIENT)).toContainText("1 180 000");

  // Facture fournisseur du 10/04/2025 : 400 000 HT + 72 000 TVA ; saisie et soumise par le comptable,
  // approuvée par l'administrateur (jamais par son auteur).
  await c.goto("/payables/transactions");
  await c.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  d = c.getByRole("dialog");
  await d.locator("select").first().selectOption({ label: FOURNISSEUR });
  await champ(d, "N° Facture").fill(FACTURE_FOURNISSEUR);
  await champ(d, "Date").fill("2025-04-10");
  await champ(d, "Échéance").fill("2025-05-10");
  await ligneTva(d, "Fournitures de bureau", "400000");
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden({ timeout: 60_000 });
  const ff = ligne(c, FACTURE_FOURNISSEUR);
  await expect(ff).toContainText("Brouillon");
  await ff.getByRole("button", { name: "Soumettre" }).click();
  await expect(ff).toContainText("Soumise");
  await expect(ff.getByTestId("ap-approval-level")).toContainText("vous êtes l'auteur");
  await p.goto("/payables/transactions");
  const aApprouver = ligne(p, FACTURE_FOURNISSEUR);
  await aApprouver.getByRole("button", { name: "Approuver" }).click();
  await expect(aApprouver).toContainText("Approuvée");
  await info.attach("étape 6 — facture fournisseur approuvée", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

  // Déclaration de TVA de mars-avril : collectée 180 000, déductible 72 000, due 108 000 ; gelée, liquidation passée (4441).
  await p.goto("/journal/reporting");
  await p.getByRole("tab", { name: "Déclaration de TVA" }).click();
  await p.locator("#vat-from").fill("2025-03-01");
  await p.locator("#vat-to").fill("2025-04-30");
  await expect(p.getByTestId("vat-tva_collectee")).toContainText("180 000");
  await expect(p.getByTestId("vat-tva_deductible")).toContainText("72 000");
  await expect(p.getByTestId("vat-tva_due")).toContainText("108 000");
  await expect(p.getByTestId("vat-concordance")).toBeVisible();
  await info.attach("étape 6 — déclaration de TVA préparée", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  await p.getByTestId("btn-freeze-vat").click();
  await expect(p.getByTestId("vat-returns")).toContainText("108 000");
  await info.attach("étape 6 — déclaration gelée", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

test("7. lettrage du 401 : dette reprise soldée par le règlement", async () => {
  const info = test.info();
  const c = compta.page;
  await c.goto("/journal/transactions?tab=lettering");
  const compte = c.locator("#lettering-account");
  await compte.selectOption(await compte.locator("option", { hasText: /^401 / }).getAttribute("value") ?? "");
  // Proposition automatique : crédit repris 1 500 000 et débit du règlement 1 500 000.
  await expect(c.getByTestId("lettering-proposals")).toContainText("1 500 000");
  await c.getByTestId("lettering-accept-all").click();
  await expect(c.getByTestId("lettering-history")).toContainText("Complet");
  await info.attach("étape 7 — lettrage 401", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

const BANQUE = `Banque Tutoriel ${RUN}`;

test("8. trésorerie : compte bancaire, encaissement, règlement, relevé de mai rapproché", async () => {
  const info = test.info();
  const p = admin.page;
  // Le compte bancaire est ouvert au 30/04/2025 avec le solde du 521 à cette date (5 200 000) : le solde d'ouverture
  // ne passe pas d'écriture, le grand livre porte déjà ce solde.
  await p.goto("/treasury/master-data");
  await p.getByRole("button", { name: "Ajouter un compte de trésorerie" }).click();
  const f = p.getByRole("dialog");
  await f.locator("#ta-name").fill(BANQUE);
  await f.locator("#ta-type").selectOption("bank");
  await expect.poll(async () => f.locator("#ta-gl option").count()).toBeGreaterThan(1);
  const comptes = await f.locator("#ta-gl option").allTextContents();
  await f.locator("#ta-gl").selectOption({ label: comptes.find((o) => o.startsWith("521"))! });
  await f.locator("#ta-opening").fill("5200000");
  await f.locator("#ta-opening-date").fill("2025-04-30");
  await f.getByRole("button", { name: "Enregistrer" }).click();
  await expect(f).toHaveCount(0);
  await expect(p.getByTestId("treasury-account-row").filter({ hasText: BANQUE })).toContainText("5 200 000");

  // Encaissement de la facture client le 15/05/2025.
  await p.goto("/receivables/transactions");
  await p.getByRole("button", { name: "Encaissement client" }).click();
  const e = p.getByRole("dialog", { name: "Encaissement client" });
  await e.getByLabel("Client *").selectOption({ label: CLIENT });
  await e.locator("#st-date").fill("2025-05-15");
  await e.getByLabel("Montant du règlement (XOF)").fill("1180000");
  await e.getByRole("button", { name: "Répartir" }).click();
  await expect(e.getByTestId("settlement-remaining")).toHaveText("0");
  await e.getByLabel("Référence").fill(`ENC-${RUN}`);
  await e.getByRole("button", { name: "Enregistrer le règlement" }).click();
  await expect(e).toBeHidden();

  // Règlement de la facture fournisseur le 20/05/2025.
  await p.goto("/payables/transactions");
  await p.getByRole("button", { name: "Règlement fournisseur" }).click();
  const r = p.getByRole("dialog");
  await r.getByLabel("Fournisseur *").selectOption({ label: FOURNISSEUR });
  await r.locator("#st-date").fill("2025-05-20");
  await r.getByLabel("Montant du règlement (XOF)").fill("472000");
  await r.getByRole("button", { name: "Répartir" }).click();
  await expect(r.getByTestId("settlement-remaining")).toHaveText("0");
  await r.getByLabel("Référence").fill(`REG-${RUN}`);
  await r.getByRole("button", { name: "Enregistrer le règlement" }).click();
  await expect(r).toBeHidden();

  // Relevé de mai : les deux mouvements (même référence) se rapprochent seuls ; les frais de tenue de compte,
  // inconnus de l'ERP, sont comptabilisés sur 631 depuis la ligne du relevé.
  const csv = `Date;Libellé;Débit;Crédit;Référence\r\n15/05/2025;REMISE CLIENT;;1 180 000,00;ENC-${RUN}\r\n20/05/2025;CHEQUE FOURNISSEUR;472 000,00;;REG-${RUN}\r\n31/05/2025;FRAIS DE TENUE DE COMPTE;5 000,00;;\r\n`;
  await p.goto("/treasury/control");
  await p.getByLabel("Compte", { exact: true }).selectOption({ label: `${BANQUE} (Banque)` });
  await p.waitForLoadState("networkidle");
  await p.getByRole("button", { name: "Importer un relevé" }).click();
  const d = p.getByRole("dialog");
  await d.getByLabel("Fichier du relevé").setInputFiles({ name: `releve-mai-2025-${RUN}.csv`, mimeType: "text/csv", buffer: Buffer.from("\ufeff" + csv, "utf-8") });
  await expect(d.getByTestId("statement-file-summary")).toContainText("3 ligne(s) lue(s)");
  await d.locator("#st-from").fill("2025-05-01");
  await d.locator("#st-to").fill("2025-05-31");
  await d.locator("#st-opening").fill("5200000");
  await d.locator("#st-closing").fill("5903000");
  await expect(d.getByTestId("statement-balance-check")).toContainText("relevé équilibré");
  await d.getByRole("button", { name: "Importer et rapprocher" }).click();
  await expect(p.locator("[data-sonner-toast]").filter({ hasText: /3 ligne\(s\), 2 rapprochée\(s\) automatiquement/ }).first()).toBeVisible();

  const frais = p.getByTestId("statement-line").filter({ hasText: "FRAIS DE TENUE DE COMPTE" });
  await frais.getByRole("button", { name: "Comptabiliser" }).click();
  const c = p.getByRole("dialog");
  await expect.poll(async () => c.getByLabel("Contrepartie").locator("option").count()).toBeGreaterThan(1);
  const contreparties = await c.getByLabel("Contrepartie").locator("option").allTextContents();
  await c.getByLabel("Contrepartie").selectOption({ label: contreparties.find((o) => o.startsWith("631"))! });
  await c.getByRole("button", { name: "Comptabiliser et rapprocher" }).click();
  await expect(p.locator("[data-sonner-toast]").filter({ hasText: "Ligne comptabilisée et rapprochée" }).first()).toBeVisible();
  await expect(p.getByTestId("statement-summary")).toContainText("0 à rapprocher");

  await p.getByRole("button", { name: /^Calculer l'état au/ }).click();
  await expect(p.getByTestId("reconciliation-draft")).toBeVisible();
  await info.attach("étape 8 — état de rapprochement de mai", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  await p.getByRole("button", { name: /^Valider le rapprochement au/ }).click();
  await expect(p.getByTestId("reconciliation-draft")).toHaveCount(0);
  await expect(p.getByTestId("reconciliation-row").first()).toBeVisible();
  await p.goto("/treasury/master-data");
  await expect(p.getByTestId("treasury-account-row").filter({ hasText: BANQUE })).toContainText("5 903 000");
  expect(incidents).toEqual([]);
});

const ARTICLE = `Marchandise ${RUN}`;

test("9. stock : article, entrée en stock au 30/06/2025 (inventaire permanent)", async () => {
  const info = test.info();
  const p = admin.page;
  // Une société neuve a déjà une unité (UNIT) et un dépôt principal (MAIN) ; le code article vient de la série.
  await p.goto("/inventory/master-data");
  await p.getByRole("button", { name: "Nouvel article" }).click();
  const a = p.getByRole("dialog", { name: "Nouvel article" });
  await a.locator("#catalogue-item-name").fill(ARTICLE);
  await expect.poll(async () => a.locator("#catalogue-item-unit_id option").count()).toBeGreaterThan(1);
  const unites = await a.locator("#catalogue-item-unit_id option").evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean));
  await a.locator("#catalogue-item-unit_id").selectOption(unites[0]);
  await a.getByRole("button", { name: "Enregistrer" }).click();
  await expect(a).toHaveCount(0, { timeout: 60_000 });

  // Entrée de 100 pièces à 1 000 : inventaire permanent, écriture DR 311 / CR 6031 (100 000).
  await p.goto("/inventory/transactions");
  await p.getByRole("button", { name: "Ajustement de stock" }).click();
  const adj = p.getByRole("dialog");
  await adj.getByLabel("Article").selectOption({ label: await adj.getByLabel("Article").locator("option", { hasText: ARTICLE }).innerText() });
  await adj.getByLabel("Dépôt").selectOption({ label: "MAIN — Entrepôt principal" });
  await adj.locator("#adj-date").fill("2025-06-30");
  await adj.getByLabel("Quantité (±)").fill("100");
  await adj.getByLabel("Coût unitaire (excédent)").fill("1000");
  await adj.getByLabel(/^Motif/).fill("Stock trouvé à l'inventaire du 30/06/2025");
  await adj.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(adj).toHaveCount(0, { timeout: 60_000 });
  await info.attach("étape 9 — entrée en stock", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

const JUSTIFICATIONS: Record<string, string> = {
  "2025-01": "401 repris en solde global, sans détail des dettes dans le module fournisseurs ; soldé par le règlement du 10/02/2025.",
};

/** Clôture une période comme l'utilisateur : calendrier fiscal, puis, si le grand livre est refusé, cockpit et justification. */
async function cloturerMois(p: Page, periode: string, justification: string, captures: boolean) {
  const info = test.info();
  await p.goto("/journal/settings?tab=fiscal");
  const bouton = p.getByTestId(`fiscal-close-all-${periode}`);
  await bouton.click();
  // Soit la période se clôture (le bouton disparaît), soit le grand livre est refusé faute de justification (QG046).
  const refus = p.locator("[data-sonner-toast]").filter({ hasText: /justif/i });
  await expect(bouton.or(refus.first())).toBeVisible();
  await expect.poll(async () => (await bouton.count()) === 0 ? "clôturée" : (await refus.count()) > 0 ? "refusée" : "en cours", { timeout: 60_000 }).not.toBe("en cours");
  if ((await bouton.count()) === 0) return;

  await p.goto("/journal/control?tab=close");
  await p.locator("#gl-close-period").fill(periode);
  await expect(p.getByTestId("gl-close-check-SUBLEDGERS")).toContainText(/Modules auxiliaires/);
  if (captures) await info.attach(`cockpit de ${periode} avant justification`, { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  await p.getByRole("button", { name: "Justifier les exceptions" }).click();
  await p.locator("#gl-close-justification").fill(justification);
  await p.getByRole("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.getByRole("button", { name: "Clôturer le grand livre" }).click();
  await expect(p.getByText("Grand livre clôturé pour cette période")).toBeVisible({ timeout: 60_000 });
  if (captures) await info.attach(`${periode} clôturé, preuve enregistrée`, { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
}

test("10. clôture des douze mois de 2025 : cockpit, justification, puis clôture de chaque période", async () => {
  const info = test.info();
  const p = admin.page;
  // Contrôle → Anomalies : les écritures manuelles saisies et comptabilisées par la même personne
  // (séparation des tâches) sont examinées par l'administrateur avant les clôtures.
  await p.goto("/journal/control?tab=anomalies");
  await p.locator("#ctl-from").fill("2025-01-01");
  await p.locator("#ctl-to").fill("2025-12-31");
  // 3 saisies du comptable + 2 pièces importées (créées et comptabilisées par l'administrateur qui a validé l'import).
  await expect(p.getByTestId("gl-finding")).toHaveCount(5);
  await info.attach("étape 10 — anomalies à examiner", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  for (let i = 0; i < 5; i++) {
    await p.getByTestId("gl-finding").getByRole("button", { name: "Examiner", exact: true }).first().click();
    await p.locator("#review-comment").fill("Pièce justificative vérifiée par l'administrateur.");
    await p.getByRole("button", { name: "Enregistrer l'examen" }).click();
    await expect(p.locator("#review-comment")).toHaveCount(0);
  }
  await expect(p.getByTestId("gl-finding")).toHaveCount(0);

  // Chaque mois : « Clôturer la période » ferme les modules dans l'ordre, puis le grand livre. Si le cockpit relève des
  // écarts non bloquants (401 repris sans dettes détaillées en janvier ; trésorerie avant l'ouverture du compte
  // bancaire au 30/04), le grand livre est refusé (QG046) : la justification est enregistrée, puis il est clôturé.
  for (let m = 1; m <= 12; m++) {
    const periode = `2025-${String(m).padStart(2, "0")}`;
    await cloturerMois(p, periode, JUSTIFICATIONS[periode] ?? "Écarts examinés : sans incidence sur la période.", m === 1);
  }
  await info.attach("étape 10 — périodes 2025 clôturées", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

test("11. clôture de l'exercice 2025, exercice 2026 et état des à-nouveaux", async () => {
  const info = test.info();
  const p = admin.page;
  await p.goto("/journal/settings?tab=fiscal");
  const annee = p.locator("[data-testid^=fiscal-year-]").filter({ hasText: "2025" }).first();
  await annee.locator("[data-testid^=fiscal-preview-]").first().click();
  // Produits 2 000 000 + 1 000 000 − charges 300 000 − 400 000 − 5 000 + variation de stock 100 000 = résultat 2 395 000.
  await expect(p.locator("[data-testid^=fiscal-preview-result-]").first()).toContainText("2 395 000");
  await info.attach("étape 11 — aperçu de clôture", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  await p.locator("[data-testid^=fiscal-close-confirm-]").first().click();
  await p.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
  await expect(p.locator("[data-testid^=fiscal-result-]").first()).toContainText("2 395 000", { timeout: 60_000 });

  // Exercice suivant : 12 mois à la suite, ouvert ; à-nouveaux = soldes de bilan reportés d'eux-mêmes (pas d'écriture AN).
  await p.getByTestId("fiscal-create-year").click();
  await p.locator("[data-testid^=fiscal-open-]").first().click();
  const suivant = p.locator("[data-testid^=fiscal-year-]").filter({ hasText: "2026" }).first();
  const reponse = p.waitForResponse((r) => /opening[-_]balances/.test(r.url()) && r.request().method() !== "OPTIONS"); // API sur site, fonction Supabase dans le nuage
  await suivant.locator("[data-testid^=fiscal-opening-]").first().click();
  const anouveaux = (await (await reponse).json()) as { account_code: string; debit: number; credit: number }[];
  await expect(suivant.locator("[data-testid^=fiscal-opening-print-]").first()).toBeVisible();
  // Résultats attendus au 01/01/2026 : 521 = 5 200 000 + 1 180 000 − 472 000 − 5 000 ; clients et fournisseurs réglés ; résultat 2025 en 131.
  const solde = (code: string) => {
    const l = anouveaux.find((r) => r.account_code === code);
    return l ? Number(l.debit) - Number(l.credit) : 0;
  };
  expect(solde("521")).toBe(5_903_000);
  expect(solde("571")).toBe(1_500_000);
  expect(solde("101")).toBe(-5_000_000);
  expect(solde("411")).toBe(0);
  expect(solde("401")).toBe(0);
  expect(solde("4431")).toBe(0);
  expect(solde("4452")).toBe(0);
  expect(solde("4441")).toBe(-108_000);
  expect(solde("131")).toBe(-2_395_000);
  expect(solde("311")).toBe(100_000);
  expect(anouveaux.reduce((t, r) => t + Number(r.debit), 0)).toBe(7_503_000);
  expect(anouveaux.reduce((t, r) => t + Number(r.credit), 0)).toBe(7_503_000);
  await info.attach("étape 11 — exercice 2026 et à-nouveaux", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

/** Montant affiché d'une rubrique d'état (3e colonne), repérée par son code exact. */
async function rubrique(p: Page, code: string): Promise<string> {
  const ligneEtat = p.getByTestId("statement-line").filter({ has: p.locator("td:first-child", { hasText: new RegExp(`^${code}$`) }) });
  await expect(ligneEtat).toHaveCount(1);
  return (await ligneEtat.locator("td").nth(2).innerText()).replace(/\s/g, " ");
}

test("12. états financiers SYSCOHADA de 2025 : compte de résultat, bilan, tableau des flux", async () => {
  const info = test.info();
  const p = admin.page;
  await p.goto("/journal/reporting");
  await p.getByRole("tab", { name: /États SYSCOHADA/ }).click();

  // Compte de résultat 2025 : chiffre d'affaires 3 000 000 (701), résultat net 2 395 000 — la clôture de l'exercice
  // (écriture de résultat) n'efface pas le compte de résultat de l'exercice clos.
  await p.locator("#fs-layout").selectOption("CR_SYSCOHADA");
  await p.locator("#fs-from").fill("2025-01-01");
  await p.locator("#fs-to").fill("2025-12-31");
  await expect.poll(() => rubrique(p, "XB")).toContain("3 000 000");
  expect(await rubrique(p, "XI")).toContain("2 395 000");
  await info.attach("étape 12 — compte de résultat 2025", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

  // Bilan au 31/12/2025 : stock 100 000, trésorerie 5 903 000 + 1 500 000 ; capital 5 000 000, résultat 2 395 000, TVA due 108 000.
  await p.locator("#fs-layout").selectOption("BILAN_SYSCOHADA");
  await p.locator("#fs-to").fill("2025-12-31");
  await expect.poll(() => rubrique(p, "BT")).toContain("7 403 000");
  expect(await rubrique(p, "BZ")).toContain("7 503 000");
  expect(await rubrique(p, "CJ")).toContain("2 395 000");
  expect(await rubrique(p, "DZ")).toContain("7 503 000");
  await info.attach("étape 12 — bilan au 31/12/2025", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

  // Tableau des flux 2025 : trésorerie 6 500 000 au début, 7 403 000 à la fin, égale à celle du bilan ; contrôles nuls.
  await p.locator("#fs-layout").selectOption("TFT_SYSCOHADA");
  await p.locator("#fs-from").fill("2025-01-01");
  await p.locator("#fs-to").fill("2025-12-31");
  await expect.poll(() => rubrique(p, "ZA")).toContain("6 500 000");
  expect(await rubrique(p, "ZH")).toContain("7 403 000");
  expect(await rubrique(p, "ZK")).toContain("7 403 000");
  await info.attach("étape 12 — tableau des flux 2025", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  await expect(p.getByTestId("cash-flow-balanced")).toBeVisible();
  expect(incidents).toEqual([]);
});

test("13. lots du grand livre : un lot par journal et par mois, clôturés avec la période", async () => {
  const info = test.info();
  const p = admin.page;
  // Les écritures des livres auxiliaires sont regroupées en lots LOT-<journal>-<année>-<mois> ;
  // le lot est clôturé avec la période du grand livre.
  const lot = (numero: string) => p.locator("tr").filter({ has: p.getByText(numero, { exact: true }) });

  await p.goto("/receivables/transactions?tab=posting");
  await expect(lot("LOT-VT-2025-03")).toContainText("VT-2025-000001");
  await expect(lot("LOT-VT-2025-03")).toContainText("Période clôturée");
  await expect(lot("LOT-BQ-2025-05")).toContainText("BQ-2025-000001");
  await expect(lot("LOT-BQ-2025-05")).toContainText("BQ-2025-000003");
  await expect(lot("LOT-BQ-2025-05")).toContainText("Période clôturée");
  await info.attach("étape 13 — lots des ventes et de la banque", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

  await p.goto("/payables/transactions?tab=posting");
  await expect(lot("LOT-AC-2025-04")).toContainText("AC-2025-000001");
  await expect(lot("LOT-AC-2025-04")).toContainText("Période clôturée");
  await info.attach("étape 13 — lot des achats", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
  expect(incidents).toEqual([]);
});

/** Active ou coupe l'approbation des écritures manuelles (Grand livre → Paramètres → Contrôles). */
async function reglerApprobation(p: Page, active: boolean) {
  await p.goto("/journal/settings?tab=controls");
  const cadre = p.getByTestId("gl-manual-approval");
  await expect(cadre).toBeVisible();
  await p.waitForLoadState("networkidle"); // le formulaire reprend les valeurs enregistrées
  await cadre.locator("#ctl-approval").setChecked(active);
  await p.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(p.locator("[data-sonner-toast]").first()).toBeVisible();
  await p.reload();
  await expect(cadre.locator("#ctl-approval")).toBeChecked({ checked: active });
}

test("14. approbation des écritures manuelles : soumises par le comptable, décidées en groupe par l'administrateur", async () => {
  const info = test.info();
  const p = admin.page;
  const c = compta.page;
  const file = (page: Page) => page.getByTestId("gl-approval-row");
  await reglerApprobation(p, true);
  try {
    // Deux écritures de janvier 2026 qui se compensent, et une troisième à rejeter.
    await saisirEcriture(c, "2026-01-05", "Approbation retrait", [{ compte: "571", debit: 40000 }, { compte: "521", credit: 40000 }]);
    await saisirEcriture(c, "2026-01-06", "Approbation versement", [{ compte: "521", debit: 40000 }, { compte: "571", credit: 40000 }]);
    await saisirEcriture(c, "2026-01-07", "Approbation à rejeter", [{ compte: "6222", debit: 99000 }, { compte: "521", credit: 99000 }]);

    // L'auteur voit ses écritures en attente mais ne peut pas les décider.
    await c.goto("/journal/transactions?tab=approval");
    await expect(file(c)).toHaveCount(3);
    await expect(file(c).getByRole("checkbox")).toHaveCount(0);
    await info.attach("étape 14 — vue de l'auteur", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });

    await p.goto("/journal/transactions?tab=approval");
    await expect(file(p)).toHaveCount(3);
    await expect(p.getByTestId("gl-approval-count")).toHaveText("(3)");
    await info.attach("étape 14 — écritures à approuver", { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

    await file(p).filter({ hasText: "Approbation à rejeter" }).getByRole("checkbox").check();
    await p.getByRole("button", { name: "Rejeter (1)" }).click();
    await p.getByRole("textbox").last().fill("Justificatif manquant");
    await p.keyboard.press("Enter");
    await expect(file(p)).toHaveCount(2);

    await p.getByLabel("Sélectionner toutes les écritures à approuver").check();
    await p.getByRole("button", { name: "Approuver et comptabiliser (2)" }).click();
    await expect(toast(p, "2 écriture(s) approuvée(s) et comptabilisée(s)")).toBeVisible();
    await expect(file(p)).toHaveCount(0);

    // Résultat dans le grand livre : les deux approuvées sont comptabilisées ; la rejetée garde son motif.
    await p.goto("/journal/transactions?tab=manual");
    for (const libelle of ["Approbation retrait", "Approbation versement"]) {
      await expect(p.getByTestId("gl-entry-row").filter({ hasText: libelle })).toContainText("Comptabilisée");
    }
    await expect(p.getByTestId("gl-entry-row").filter({ hasText: "Approbation à rejeter" })).toContainText("Brouillon");
    await c.goto("/journal/transactions?tab=approval");
    await c.getByLabel("État").selectOption("rejected");
    await expect(file(c)).toContainText("Justificatif manquant");
    await info.attach("étape 14 — rejet motivé", { body: await c.screenshot({ fullPage: true }), contentType: "image/png" });
  } finally {
    await reglerApprobation(p, false);
  }
  expect(incidents).toEqual([]);
});

/** Tailles contrôlées : petit téléphone, téléphone, tablette, tablette couchée, portable. */
const ECRANS = [
  { nom: "téléphone 360", width: 360, height: 740 },
  { nom: "téléphone 390", width: 390, height: 844 },
  { nom: "tablette 768", width: 768, height: 1024 },
  { nom: "tablette 1024", width: 1024, height: 768 },
  { nom: "portable 1280", width: 1280, height: 800 },
];

/**
 * Défauts d'affichage à la taille courante. Un tableau qui défile dans son propre cadre est le comportement attendu.
 *  - page : la page entière défile de côté ;
 *  - dépasse : un élément sort de l'écran sans cadre défilant ;
 *  - inaccessible : un bouton ou un champ est coupé par un cadre masqué (on ne peut pas y défiler) ;
 *  - sort de son cadre : un bouton ou un champ est plus large que le bloc qui le contient ;
 *  - texte coupé : le libellé d'un bouton est plus large que le bouton ;
 *  - chevauchement : deux boutons ou champs se recouvrent.
 */
async function defauts(p: Page): Promise<string[]> {
  return p.evaluate(() => {
    const largeur = document.documentElement.clientWidth;
    const out = new Set<string>();
    const nom = (el: Element) => {
      const t = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.id || "").trim().replace(/\s+/g, " ").slice(0, 40);
      return `<${el.tagName.toLowerCase()}> « ${t} »`;
    };
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect(); const c = getComputedStyle(el);
      return r.width > 2 && r.height > 2 && c.visibility !== "hidden" && c.opacity !== "0" && !el.closest(".sr-only,[aria-hidden=true]");
    };
    /** Premier ancêtre qui limite l'affichage en largeur, et s'il se fait défiler. */
    const cadre = (el: Element) => {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const o = getComputedStyle(a).overflowX;
        if (o === "auto" || o === "scroll") return { el: a, defile: true };
        if (o === "hidden" || o === "clip") return { el: a, defile: false };
      }
      return null;
    };
    const exces = document.documentElement.scrollWidth - largeur;
    if (exces > 1) out.add(`page : défile de côté (+${exces} px)`);

    // Un dialogue ouvert masque la page : seul son contenu compte.
    const dialogue = document.querySelector("[role=dialog],[role=alertdialog]");
    const zones = dialogue ? [dialogue] : Array.from(document.querySelectorAll("header, main"));
    for (const zone of zones) {
      for (const el of Array.from(zone.querySelectorAll("*"))) {
        const r = el.getBoundingClientRect();
        if ((r.right <= largeur + 1 && r.left >= -1) || !visible(el) || cadre(el)) continue;
        const parent = el.parentElement!.getBoundingClientRect();
        if (el.parentElement !== zone && (parent.right > largeur + 1 || parent.left < -1)) continue; // un signalement par branche
        out.add(`dépasse de l'écran : ${nom(el)} (${Math.round(r.left)} → ${Math.round(r.right)} px)`);
      }
      const controles = Array.from(zone.querySelectorAll("button, input, select, textarea, a[href], [role=combobox], [role=tab]")).filter(visible);
      for (const el of controles) {
        const r = el.getBoundingClientRect();
        const c = cadre(el);
        if (c && !c.defile) {
          const b = c.el.getBoundingClientRect();
          if (r.right > b.right + 1 || r.left < b.left - 1) out.add(`inaccessible (coupé par son cadre) : ${nom(el)}`);
        }
        const b = el.parentElement!.getBoundingClientRect();
        if (el.matches("button, input, select, textarea") && b.width > 0 && getComputedStyle(el).position !== "absolute" && r.width > b.width + 1) {
          out.add(`sort de son cadre : ${nom(el)} (${Math.round(r.width)} px dans ${Math.round(b.width)} px)`);
        }
        if (el.matches("button:not([role=switch], [role=checkbox], [role=radio]), [role=tab]") && el.scrollWidth > el.clientWidth + 1 && !el.querySelector(".truncate") && !el.matches(".truncate")) {
          out.add(`texte coupé : ${nom(el)} (${el.scrollWidth} px dans ${el.clientWidth} px)`);
        }
      }
      for (let i = 0; i < controles.length; i++) for (let j = i + 1; j < controles.length; j++) {
        const a = controles[i], b = controles[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w <= 3 || h <= 3) continue;
        // Bouton placé à dessein dans un champ (œil, calendrier, loupe) : entièrement contenu.
        const dans = (x: DOMRect, y: DOMRect) => x.left >= y.left - 1 && x.right <= y.right + 1 && x.top >= y.top - 1 && x.bottom <= y.bottom + 1;
        if (dans(ra, rb) || dans(rb, ra)) continue;
        // Sorti (de côté ou en hauteur) de la zone visible de son cadre défilant : pas réellement affiché dessus.
        const vu = (x: Element, rx: DOMRect) => { const k = cadre(x); if (!k) return true; const q = k.el.getBoundingClientRect(); return rx.left < q.right && rx.right > q.left && rx.top < q.bottom && rx.bottom > q.top; };
        if (!vu(a, ra) || !vu(b, rb)) continue;
        out.add(`chevauchement : ${nom(a)} et ${nom(b)}`);
      }
    }
    return Array.from(out).slice(0, 12);
  });
}

test("15. affichage : chaque écran et chaque onglet du grand livre, du téléphone au portable", async () => {
  const info = test.info();
  const p = admin.page;
  const constats: string[] = [];
  const mesurer = async (ou: string) => {
    await expect(p.getByText("Chargement…")).toHaveCount(0, { timeout: 60_000 });
    await expect(p.locator("main .animate-spin")).toHaveCount(0, { timeout: 60_000 });
    for (const e of ECRANS) {
      await p.setViewportSize({ width: e.width, height: e.height });
      await p.waitForTimeout(350); // fin des animations et de la remise en page
      const d = await defauts(p);
      if (!d.length) continue;
      constats.push(...d.map((x) => `${ou} · ${e.nom} · ${x}`));
      await info.attach(`étape 15 — ${ou} — ${e.nom}`, { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });
    }
  };
  try {
    // Écrans du menu Grand livre (src/lib/navigation.ts) et calendrier fiscal central.
    for (const ecran of ["/journal", "/journal/transactions", "/journal/master-data", "/journal/charts", "/journal/reporting",
      "/journal/control", "/journal/settings", "/settings?tab=fiscal"]) {
      await p.goto(ecran);
      // Onglets lus dans la page : aucun n'est oublié quand un écran en gagne un.
      const onglets = p.locator("main [role=tablist]").first().getByRole("tab");
      await expect(p.locator("main h1, main h2").first()).toBeVisible();
      const n = await onglets.count();
      if (n === 0) await mesurer(ecran);
      for (let i = 0; i < n; i++) {
        const onglet = onglets.nth(i);
        const libelle = ((await onglet.textContent()) ?? `onglet ${i + 1}`).trim().replace(/\s*\(\d+\)$/, "");
        await onglet.click();
        await mesurer(`${ecran} › ${libelle}`);
      }
    }
    // Saisie d'une écriture : le formulaire le plus large du module.
    await p.goto("/journal");
    await p.getByRole("button", { name: "Nouvelle écriture" }).first().click();
    await mesurer("/journal › Nouvelle écriture");
  } finally {
    await p.setViewportSize({ width: 1280, height: 720 });
    await info.attach("étape 15 — constats", { body: constats.join("\n") || "aucun défaut", contentType: "text/plain" });
  }
  expect(constats).toEqual([]);
  expect(incidents).toEqual([]);
});
