import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { repondreAction, surveiller, toast } from "../parcours/outils";

/*
 * Achèvement du grand livre (audit 72, V541 à V544), par les écrans, l'API Java et une vraie base :
 *  1. reprise des créances clients et concordance avec les soldes du grand livre ;
 *  2. import d'écritures avec journal et section analytique ;
 *  3. TVA à l'encaissement : en attente à la facture, déclarée pour la part encaissée ;
 *  4. clôture d'un exercice, puis réouverture exceptionnelle motivée.
 * Une société neuve par exécution (« Moulins du Faso … ») : clôturer un exercice gênerait les autres parcours.
 * Ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-moulins-${marque}@quoreich-e2e.invalid`, password: `Mf-${randomBytes(12).toString("hex")}` };
const an = new Date().getFullYear();
const clos = an - 1;
const veille = `${clos - 1}-12-31`;
const jourOuvert = `${an}-03-10`;
const espace = (n: number) => new RegExp(n.toLocaleString("fr-FR").split(/\s/).join("\\s"));

let entetes: Record<string, string>;
async function api<T>(page: Page, methode: "get" | "post" | "put" | "patch", chemin: string, data?: unknown): Promise<T> {
  const r = await page.request[methode](`${API}${chemin}`, { headers: entetes, data });
  expect(r.ok(), `${methode} ${chemin} : ${r.ok() ? "" : await r.text()}`).toBeTruthy();
  const texte = await r.text();
  return (texte ? JSON.parse(texte) : null) as T;
}
async function connecter(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("vous@entreprise.com").fill(compte.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(compte.password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}
const csv = (nom: string, lignes: string[][]) => ({ name: nom, mimeType: "text/csv", buffer: Buffer.from("\uFEFF" + lignes.map((l) => l.join(";")).join("\r\n"), "utf8") });

test("société neuve : mise en route, exercices, client et soldes d'ouverture", async ({ page }) => {
  const inscription = await page.request.post(`${API}/auth/v1/signup`, { data: { ...compte, data: { full_name: "Aminata Ouédraogo" } } });
  expect(inscription.ok(), await inscription.text()).toBeTruthy();
  entetes = { Authorization: `Bearer ${(await inscription.json()).access_token}` };
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Moulins du Faso ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Moulins du Faso ${marque} SARL`, address: "Zone industrielle de Kossodo, Ouagadougou" });
  await api(page, "put", "/api/v1/company/setup/steps/3", { currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] });
  await api(page, "post", "/api/v1/company/setup/complete", {});
  // La clôture exige Trésorerie et Gestion des stocks (décision du propriétaire, 20/12/2026, tutoriel A1).
  for (const m of ["GL", "Treasury", "AR", "AP", "Inventory"]) {
    const apercu = await api<{ modules: string[] }>(page, "post", `/api/v1/admin/modules/${m}/preview`, {});
    await api(page, "post", `/api/v1/admin/modules/${m}/activate`, { modules: apercu.modules });
  }
  await api(page, "post", "/api/v1/accounting/frameworks/SYSCOHADA_REVISE/apply", {});
  await api(page, "post", "/api/v1/gl/accounts", { code: "44391", name: "TVA facturée en attente d'encaissement", account_type: "liability" });
  await api(page, "post", "/api/v1/gl/accounts", { code: "6325", name: "Gardiennage", account_type: "expense" });
  for (const a of [clos, an]) {
    const id = await api<string>(page, "post", "/api/v1/fiscal-calendar/years", { start: `${a}-01-01`, end: `${a}-12-31` });
    await api(page, "post", `/api/v1/fiscal-calendar/years/${id}/open`, {});
  }
  const comptes = await api<Array<{ id: string; code: string }>>(page, "get", "/api/v1/gl/accounts?activeOnly=true");
  await api(page, "post", "/api/v1/treasury/accounts", { name: "Coris Bank, compte courant", account_type: "bank", bank_name: "Coris Bank International", currency: "XOF", gl_account_id: comptes.find((c) => c.code === "521")!.id, opening_balance: 0, opening_date: `${clos}-01-01` });
  await api(page, "post", "/api/v1/customers", { name: "Boulangerie Wend-Kuni", taxId: "00051234C", creditLimit: 10_000_000, paymentTerms: 30 });
  await api(page, "post", "/api/v1/customers", { name: "Cantines scolaires du Kadiogo", creditLimit: 10_000_000, paymentTerms: 60 });
  const axe = (await api<{ axes: Array<{ id: string; code: string }> }>(page, "post", "/api/v1/analytics/axes", { code: "SITE", name: "Site" })).axes.find((x) => x.code === "SITE")!;
  await api(page, "post", `/api/v1/analytics/axes/${axe.id}/values`, { code: "KOSSODO", name: "Minoterie de Kossodo" });
  await api(page, "post", "/api/v1/gl/opening-imports", { balance_date: veille, file_name: "balance-ancien-logiciel.xlsx",
    rows: [{ code: "411", debit: "1450000" }, { code: "521", debit: "3000000" }, { code: "101", credit: "4450000" }] });
});

test("reprise des créances : fichier refusé en entier, corrigé, repris, concordant avec le grand livre", async ({ page }) => {
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/receivables/transactions?tab=opening");
  const ecran = page.getByTestId("ar-opening");
  await expect(ecran.getByLabel("Date de reprise")).toHaveValue(veille);
  const entete = ["Client", "IFU / NIF", "N° facture", "Date facture", "Échéance", "Reste dû", "Montant d'origine"];
  const bonne = ["Boulangerie Wend-Kuni", "00051234C", `F-${clos - 1}-0412`, `15/11/${clos - 1}`, `15/12/${clos - 1}`, "450000", "900000"];
  const fichier = ecran.getByLabel("Fichier des créances clients");
  await fichier.setInputFiles(csv("creances.csv", [entete, bonne, ["Boulangerie inconnue", "", "F-1", `01/12/${clos - 1}`, "", "1000000", ""]]));
  await ecran.getByRole("button", { name: "Reprendre les factures" }).click();
  await expect(ecran.getByTestId("ar-opening-anomalies")).toContainText("Boulangerie inconnue");
  await expect(ecran.getByTestId("ar-opening-batch-row")).toHaveCount(0);

  await fichier.setInputFiles(csv("creances-corrigees.csv", [entete, bonne, ["Cantines scolaires du Kadiogo", "", `F-${clos - 1}-0418`, `01/12/${clos - 1}`, `30/01/${clos}`, "1000000", "1000000"]]));
  await expect(ecran.getByTestId("ar-opening-preview")).toContainText("2 facture(s), 2 client(s)");
  await ecran.getByRole("button", { name: "Reprendre les factures" }).click();
  await toast(page, /2 facture\(s\) reprise\(s\)/);
  await expect(ecran.getByTestId("ar-opening-batch-row")).toHaveCount(1);
  await expect(ecran.getByTestId("opening-ar-concordance-status")).toHaveText("Concordante");

  await page.goto("/journal/settings?tab=opening");
  await expect(page.getByTestId("opening-ar-concordance-status")).toHaveText("Concordante");
  expect(obs.incidents).toEqual([]);
});

test("import d'écritures : journal et section du fichier retrouvés sur l'écriture", async ({ page }) => {
  await api(page, "put", "/api/v1/gl/charts/import/settings", { require_second_person: false });
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/journal/transactions?tab=import");
  const ecran = page.getByTestId("gl-entry-import");
  await ecran.getByLabel("Fichier d'écritures (Excel ou CSV)").setInputFiles(csv("gardiennage.csv", [
    ["Pièce", "Date", "Compte", "Libellé", "Débit", "Crédit", "Journal", "Section analytique"],
    ["GARD-03", `31/03/${an}`, "6325", "Gardiennage de mars", "175000", "", "AC", "SITE/KOSSODO"],
    ["GARD-03", `31/03/${an}`, "401", "Gardiennage de mars", "", "175000", "AC", ""],
  ]));
  await ecran.getByTestId("entry-import-prepare").click();
  await expect(ecran.getByTestId("entry-import-rows")).toContainText("SITE/KOSSODO");
  await expect(ecran.getByTestId("entry-import-run")).toContainText("Prêt à valider");
  const [lot] = await api<Array<{ id: string }>>(page, "get", "/api/v1/gl/entry-imports");
  await api(page, "post", `/api/v1/gl/entry-imports/${lot.id}/validate`, {});
  const ecriture = (await api<Array<{ entry_number: string; piece_number: string; journal_code: string }>>(page, "get", "/api/v1/gl/journal-entries")).find((e) => e.entry_number.includes("GARD-03"))!;
  expect(ecriture.journal_code).toBe("AC");
  expect(ecriture.piece_number).toMatch(/^AC-/);
  expect(obs.incidents).toEqual([]);
});

test("TVA à l'encaissement : en attente à la facture, déclarée pour la moitié encaissée", async ({ page }) => {
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/settings?tab=tax");
  const form = page.getByTestId("new-tax-code-form");
  await form.locator("#new-tax-code").fill("TVA18ENC");
  await form.locator("#new-tax-name").fill("TVA 18 % à l'encaissement");
  await form.locator("#new-tax-rate").fill("18");
  await form.getByLabel("TVA exigible").selectOption("receipt");
  await form.getByLabel("Compte d'attente").selectOption({ label: "44391 TVA facturée en attente d'encaissement" });
  await page.getByTestId("btn-create-tax-code").click();
  await expect(page.getByTestId("tax-code-TVA18ENC")).toContainText("À l'encaissement (44391)");

  const code = (await api<Array<{ id: string; code: string }>>(page, "get", "/api/v1/accounting/tax-codes")).find((t) => t.code === "TVA18ENC")!;
  const clients = await api<{ content?: Array<{ id: string; name: string }> } & Array<{ id: string; name: string }>>(page, "get", "/api/v1/customers?size=100");
  const client = (clients.content ?? clients).find((c) => c.name === "Boulangerie Wend-Kuni")!;
  const facture = await api<{ id: string }>(page, "post", "/api/v1/ar/invoices", { customerId: client.id, invoiceDate: jourOuvert, dueDate: `${an}-04-10`, analytics: [],
    lines: [{ description: "Mouture à façon", quantity: 1, unitPrice: 1_000_000, discountPct: 0, taxCodeId: code.id }] });
  await api(page, "post", `/api/v1/ar/invoices/${facture.id}/payments`, { amount: 590_000, paymentDate: `${an}-05-12`, paymentMethod: "bank_transfer", reference: "Virement Wend-Kuni" });

  await page.goto("/journal/reporting?tab=vat");
  await page.getByRole("main").getByRole("tab", { name: "Déclaration de TVA" }).click();
  await page.locator("#vat-from").fill(`${an}-03-01`);
  await page.locator("#vat-to").fill(`${an}-03-31`);
  await expect(page.getByTestId("vat-tva_collectee")).toHaveText("0");
  await page.locator("#vat-from").fill(`${an}-05-01`);
  await page.locator("#vat-to").fill(`${an}-05-31`);
  await expect(page.getByTestId("vat-tva_collectee")).toHaveText(espace(90_000));
  await expect(page.getByTestId("vat-concordance")).toHaveText("Concordante");
  await expect(page.getByText("Encaissements clients (TVA différée)").first()).toBeVisible();
  await expect(page.getByTestId("vat-deferred")).toContainText("Boulangerie Wend-Kuni");
  await expect(page.getByTestId("vat-deferred")).toContainText(espace(90_000));
  expect(obs.incidents).toEqual([]);
});

test("exercice clos : réouverture refusée à la même personne, puis permise par le paramètre, avec motif", async ({ page }) => {
  await api(page, "put", "/api/v1/gl/controls/settings", { close_checklist_blocking: false });
  const calendrier = await api<{ years: Array<{ id: string; code: string }>; modules: Array<{ code: string }> }>(page, "get", "/api/v1/fiscal-calendar");
  const fy = calendrier.years.find((y) => y.code === String(clos))!;
  // Le grand livre se clôture en dernier.
  const modules = calendrier.modules.map((m) => m.code).filter((m) => m !== "GL").concat("GL");
  for (let m = 1; m <= 12; m++) for (const module of modules) {
    await api(page, "post", "/api/v1/fiscal-calendar/period-status", { period: `${clos}-${String(m).padStart(2, "0")}`, module, status: "closed", reason: null });
  }
  await api(page, "post", `/api/v1/fiscal-calendar/years/${fy.id}/close`, {});

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/settings?tab=fiscal");
  const annee = page.getByTestId(`fiscal-year-${clos}`);
  await expect(annee).toContainText("Clôturé");
  obs.refusAttendu(/autre personne/);
  await page.getByTestId(`fiscal-reopen-${clos}`).click();
  await repondreAction(page, "Facture d'électricité oubliée");
  await toast(page, /autre personne/);
  await page.getByLabel("Seconde personne pour rouvrir un exercice").click();
  await toast(page, "Paramètre de clôture enregistré");
  await page.getByTestId(`fiscal-reopen-${clos}`).click();
  await repondreAction(page, "Facture d'électricité oubliée");
  await toast(page, /Exercice rouvert/);
  await expect(page.getByTestId(`fiscal-reopen-${clos}`)).toHaveCount(0);
  await page.getByRole("button", { name: "Journal des clôtures" }).click();
  await expect(page.getByText("Facture d'électricité oubliée").first()).toBeVisible();
  expect(obs.inattendus()).toEqual([]);
});
