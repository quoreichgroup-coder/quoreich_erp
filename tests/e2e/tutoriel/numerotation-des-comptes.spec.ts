import { test, expect as attendre, type BrowserContext, type Page } from "@playwright/test";
import { activerModule, creerSociete, inscrire, toast } from "./societe";

const expect = attendre.configure({ timeout: 15_000 });

/*
 * TUTORIEL : une société qui tient déjà sa comptabilité passe à des numéros de 8 chiffres (audit 70, décisions N4 à N6).
 * Plan court et écriture existante, essai refusé, simulation, application par une deuxième personne, compte de résultat
 * inchangé, sous-compte proposé, fichier de comptes courts.
 * Guide : docs/guides/tutoriel-numerotation-des-comptes.md. Chaque passage garde sa société.
 */
const RUN = process.env.TUTO_RUN ?? new Date().toISOString().replace(/\D/g, "").slice(2, 14);
const SOCIETE = `Commerce du Mouhoun ${RUN}`;
const compte = (qui: string, nom: string) => ({ email: `${qui}-${RUN}@quoreich-tutoriel.invalid`, nom, motDePasse: `Tuto-${RUN}-Numeros!` });
const ANNEE = String(new Date().getFullYear());

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

let awa: { ctx: BrowserContext; page: Page };
let issa: { ctx: BrowserContext; page: Page };
const incidents: string[] = [];
test.afterAll(async () => { await awa?.ctx.close(); await issa?.ctx.close(); });

const photo = async (p: Page, nom: string) => test.info().attach(nom, { body: await p.screenshot({ fullPage: true }), contentType: "image/png" });

async function creerCompte(p: Page, code: string, nom: string, type: string, regroupement = false) {
  await p.goto("/journal/master-data");
  await p.getByRole("button", { name: "Ajouter un compte" }).click();
  const d = p.getByRole("dialog");
  await d.locator("#acc-code").fill(code);
  await d.locator("#acc-name").fill(nom);
  await d.locator("#acc-type").selectOption(type);
  if (regroupement) await d.getByRole("switch", { name: "Compte de regroupement" }).click();
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toHaveCount(0);
}

async function ecriture(p: Page, libelle: string, debit: string, credit: string, montant: string) {
  await p.goto("/journal");
  await p.getByRole("button", { name: "Nouvelle écriture" }).first().click();
  await p.getByPlaceholder("Libellé de l'écriture").fill(libelle);
  const table = p.getByRole("table", { name: "Lignes de l'écriture" });
  for (const [i, [code, colonne]] of ([[debit, "Débit"], [credit, "Crédit"]] as const).entries()) {
    await table.getByRole("combobox", { name: "Compte de la ligne" }).nth(i).click();
    await p.getByRole("option", { name: new RegExp(`^${code} `) }).click();
    await table.getByRole("textbox", { name: "Libellé de la ligne" }).nth(i).fill(libelle);
    await table.getByRole("spinbutton", { name: colonne }).nth(i).fill(montant);
  }
  await expect(p.getByText("Équilibrée", { exact: true })).toBeVisible();
  await p.getByRole("button", { name: "Comptabiliser" }).click();
  await expect(p.getByRole("heading", { name: "Nouvelle écriture" })).toHaveCount(0, { timeout: 30_000 });
}

/** Rubriques non nulles du compte de résultat de l'année : code et montant. */
async function resultat(p: Page): Promise<string[]> {
  await p.goto("/journal/reporting");
  await p.getByRole("tab", { name: /États SYSCOHADA/ }).click();
  await p.locator("#fs-layout").selectOption("CR_SYSCOHADA");
  await p.locator("#fs-from").fill(`${ANNEE}-01-01`);
  await p.locator("#fs-to").fill(`${ANNEE}-12-31`);
  const lignes = p.getByTestId("statement-line");
  await expect(lignes.filter({ hasText: "250 000" }).first()).toBeVisible();
  return (await lignes.allInnerTexts()).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.includes("250 000"));
}

test("1. Awa crée la société, un plan court et une première écriture ; Issa la rejoint", async ({ browser }, info) => {
  awa = await inscrire(browser, info.project.use.baseURL!, compte("awa.traore", "Awa Traoré"), incidents);
  const p = awa.page;
  await creerSociete(p, SOCIETE);
  for (const m of ["Grand livre", "Budget et prévisions", "Centre de rapports"]) await activerModule(p, m);

  await p.goto("/settings?tab=roles");
  await p.getByTestId("authz-tab-invitations").click();
  const roles = p.getByTestId("invitation-role");
  await roles.selectOption(await roles.locator("option", { hasText: /^Administrateur$/ }).getAttribute("value") ?? "");
  await p.getByTestId("invitation-create").click();
  const code = (await p.getByTestId("invitation-last-code").locator("code").innerText()).trim();
  issa = await inscrire(browser, info.project.use.baseURL!, compte("issa.ouedraogo", "Issa Ouédraogo"), incidents);
  await issa.page.getByRole("button", { name: "Rejoindre une entreprise", exact: true }).click();
  await issa.page.getByLabel(/Code d.invitation/).fill(code);
  await issa.page.getByRole("button", { name: /Rejoindre/ }).last().click();
  await issa.page.waitForURL((u) => !u.pathname.startsWith("/onboarding"), { timeout: 60_000 });

  // Longueur libre : le plan garde ses numéros courts, comme une société déjà en activité.
  await p.goto("/settings?tab=posting");
  await p.locator("#framework-code-length").selectOption("");
  await p.getByTestId("btn-apply-framework").click();
  await expect(toast(p, /appliqu/i)).toBeVisible();
  await creerCompte(p, "605", "Autres achats", "expense", true);
  await creerCompte(p, "6051", "Fournitures d'eau", "expense");
  await creerCompte(p, "2442", "Matériel informatique", "asset");
  await ecriture(p, "Facture d'eau du siège", "6051", "521", "250000");
  expect(incidents).toEqual([]);
});

test("2. simulation par Awa, application par Issa, compte de résultat inchangé", async () => {
  const p = awa.page;
  const avant = await resultat(p);
  expect(avant.length).toBeGreaterThan(0);

  await p.goto("/settings?tab=posting");
  const cadre = p.getByTestId("account-numbering");
  await cadre.getByLabel("Longueur des numéros", { exact: true }).selectOption("8");
  await expect(cadre.getByTestId("code-example")).toHaveText("2442 devient 24420000");
  await cadre.getByRole("button", { name: "Enregistrer la longueur" }).click();
  await expect(toast(p, /Compléter les numéros/)).toBeVisible();

  await cadre.locator("#complete-length").selectOption("8");
  await cadre.getByLabel("Motif", { exact: true }).fill("Passage à 8 chiffres");
  await cadre.getByRole("button", { name: "Simuler" }).click();
  await expect(cadre.getByTestId("code-completion-summary")).toContainText("0 anomalie(s) bloquante(s)");
  await expect(cadre.getByRole("button", { name: "Appliquer" })).toBeDisabled();
  await expect(cadre).toContainText("une autre personne doit l'appliquer");
  await photo(p, "2a. simulation");

  const q = issa.page;
  await q.goto("/settings?tab=posting");
  await q.getByTestId("account-numbering").getByRole("button", { name: "Appliquer" }).click();
  await expect(toast(q, /compte\(s\) complété\(s\)/)).toBeVisible();
  await expect(q.getByTestId("account-numbering").getByTestId("code-example")).toHaveText("2442 devient 24420000");
  await photo(q, "2b. application");

  expect(await resultat(p), "compte de résultat identique avant et après").toEqual(avant);
  expect(incidents).toEqual([]);
});

test("3. sous-compte proposé, numéro court complété à la saisie", async () => {
  const p = awa.page;
  await p.goto("/journal/master-data");
  await p.getByRole("textbox", { name: "Rechercher" }).first().fill("2442");
  await p.getByRole("button", { name: "24420000", exact: true }).click();
  const fiche = p.getByRole("dialog");
  await expect(fiche.getByTestId("account-reference")).toContainText("racine 2442");
  await fiche.getByRole("button", { name: "Créer un sous-compte" }).click();
  const d = p.getByRole("dialog");
  await expect(d.locator("#acc-code")).toHaveValue("24420001");
  await d.locator("#acc-name").fill("Ordinateurs portables");
  await photo(p, "3. sous-compte proposé");
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(p.getByTestId("gl-account-row").filter({ hasText: "24420001" })).toContainText("Ordinateurs portables");

  await p.getByRole("button", { name: "Ajouter un compte" }).click();
  await p.locator("#acc-code").fill("6052");
  await expect(p.getByTestId("stored-code")).toContainText("60520000");
  await p.locator("#acc-name").fill("Fournitures d'électricité");
  await p.locator("#acc-type").selectOption("expense");
  await p.getByRole("dialog").getByRole("button", { name: "Créer", exact: true }).click();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await p.getByRole("textbox", { name: "Rechercher" }).first().fill("60520000");
  await expect(p.getByTestId("gl-account-row")).toHaveCount(1);
  await ecriture(p, "Eau de l'agence de Dédougou", "60510000", "52100000", "40000");
  expect(incidents).toEqual([]);
});

test("4. fichier de comptes courts : complété, contrôlé par Awa, validé par Issa", async () => {
  const p = awa.page;
  await p.goto("/journal/charts?tab=import");
  const fichier = "\uFEFFCode;Intitulé;Type\r\n6053;Fournitures non stockables, autres énergies;Charge\r\n60510001;Eau du siège;Charge\r\n";
  await p.locator("input[type=file]").first().setInputFiles({ name: "nouveaux-comptes.csv", mimeType: "text/csv", buffer: Buffer.from(fichier, "utf-8") });
  await p.getByRole("button", { name: "Préparer l'import" }).click();
  await expect(p.getByText("Numéro complété : 6053 devient 60530000").first()).toBeVisible();
  await photo(p, "4. fichier contrôlé");
  const q = issa.page;
  await q.goto("/journal/charts?tab=import");
  await q.getByTestId("import-run-row").first().click();
  await q.getByRole("button", { name: "Valider l'import" }).click();
  await expect(q.locator("[data-sonner-toast]").first()).toBeVisible();
  await q.goto("/journal/master-data");
  await q.getByRole("textbox", { name: "Rechercher" }).first().fill("605");
  await expect(q.getByTestId("gl-account-row").filter({ hasText: "60530000" })).toBeVisible();
  await expect(q.getByTestId("gl-account-row").filter({ hasText: "60510001" })).toBeVisible();
  expect(incidents).toEqual([]);
});
