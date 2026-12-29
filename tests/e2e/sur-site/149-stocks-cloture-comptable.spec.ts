import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { surveiller } from "../parcours/outils";

/*
 * Stocks et grand livre (audit 74, lot D, V573) : la clôture comptable du stock, par les écrans, l'API Java et une vraie base.
 *  1. société en inventaire intermittent : stock de l'année clôturé, écriture de stock passée depuis l'écran Contrôle ;
 *  2. dépréciation : valeur de réalisation saisie, comptes choisis, dotation puis reprise, au téléphone.
 * Une société neuve par exécution (« Quincaillerie de Koudougou … ») : ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-koudougou-cloture-${marque}@quoreich-e2e.invalid`, password: `Qk-${randomBytes(12).toString("hex")}` };
const an = new Date().getFullYear();
const espace = (n: number) => new RegExp(`(^|\\D)${n.toLocaleString("fr-FR").split(/\s/).join("\\s")}\\s`);

let entetes: Record<string, string>;
let entrepot = "", peinture = "", tole = "", exercice = "";
async function api<T>(page: Page, methode: "get" | "post" | "put", chemin: string, data?: unknown): Promise<T> {
  const r = await page.request[methode](`${API}${chemin}`, { headers: entetes, data });
  expect(r.ok(), `${methode} ${chemin} : ${r.ok() ? "" : await r.text()}`).toBeTruthy();
  const texte = await r.text();
  return (texte ? JSON.parse(texte) : null) as T;
}
const ajuster = (page: Page, article: string, quantite: number, cout: number | null, date: string, motif: string) =>
  api(page, "post", "/api/v1/inventory/actions/create_stock_adjustment", { _item_id: article, _warehouse_id: entrepot, _quantity: quantite, _unit_cost: cout, _movement_date: date, _reason: motif });
async function connecter(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("vous@entreprise.com").fill(compte.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(compte.password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}
const ecran = (page: Page) => page.getByTestId("stock-closing-entries");
const solde = async (page: Page, code: string, date: string) => {
  const lignes = await api<Array<{ code: string; ledger: number }>>(page, "get", `/api/v1/inventory/accounting/reconciliation?asOf=${date}`);
  return Number(lignes.find((l) => l.code === code)?.ledger ?? 0);
};

test("l'écriture de stock de fin d'année part du stock figé", async ({ page }) => {
  const inscription = await page.request.post(`${API}/auth/v1/signup`, { data: { ...compte, data: { full_name: "Issa Zongo" } } });
  expect(inscription.ok(), await inscription.text()).toBeTruthy();
  entetes = { Authorization: `Bearer ${(await inscription.json()).access_token}` };
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Quincaillerie de Koudougou ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Quincaillerie de Koudougou ${marque} SARL`, address: "Marché central, Koudougou" });
  await api(page, "put", "/api/v1/company/setup/steps/3", { currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] });
  await api(page, "post", "/api/v1/company/setup/complete", {});
  for (const m of ["GL", "Inventory"]) {
    const apercu = await api<{ modules: string[] }>(page, "post", `/api/v1/admin/modules/${m}/preview`, {});
    await api(page, "post", `/api/v1/admin/modules/${m}/activate`, { modules: apercu.modules });
  }
  await api(page, "post", "/api/v1/accounting/frameworks/SYSCOHADA_REVISE/apply", {});
  for (const a of [an - 1, an]) {
    const id = await api<string>(page, "post", "/api/v1/fiscal-calendar/years", { start: `${a}-01-01`, end: `${a}-12-31` });
    await api(page, "post", `/api/v1/fiscal-calendar/years/${id}/open`, {});
    exercice ||= id;
  }
  const depots = await api<Array<{ id: string }>>(page, "get", "/api/v1/inventory/warehouses");
  entrepot = depots[0]?.id ?? (await api<{ id: string }>(page, "post", "/api/v1/inventory/warehouses", { code: "MAG", name: "Magasin central", is_default: true })).id;
  const article = async (name: string, unit: string) => (await api<{ id: string }>(page, "post", "/api/v1/inventory/items", { name, unit, item_type: "stock" })).id;
  peinture = await article("Peinture façade blanche, bidon de 20 litres", "bidon");
  tole = await article("Tôle ondulée 2 mètres", "feuille");
  await api(page, "post", "/api/v1/inventory/actions/set_stock_accounting_mode", { _permanent: false, _date: `${an - 1}-01-01`, _reason: "Inventaire physique en fin d'année" });
  await ajuster(page, peinture, 200, 4000, `${an - 1}-03-12`, "Arrivage de mars");
  await ajuster(page, tole, 100, 6500, `${an - 1}-11-05`, "Arrivage de novembre");
  for (let m = 1; m < 12; m++) await api(page, "post", "/api/v1/inventory/actions/close_inventory_period", { _period: `${an - 1}-${String(m).padStart(2, "0")}` });
  const avant = await api<Record<string, unknown>>(page, "get", `/api/v1/fiscal-calendar/years/${exercice}/close-preview`);
  expect(JSON.stringify(avant)).toContain('"stock_entry_missing":"warn"');

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/control");
  await page.getByPlaceholder("2026-06").fill(`${an - 1}-12`);
  await page.getByRole("button", { name: "Clôturer la période" }).click();
  await expect(ecran(page).locator("#stock-closing-period")).toHaveValue(`${an - 1}-12`, { timeout: 30_000 });
  const variation = page.getByTestId("stock-period-entry");
  await expect(variation).toContainText(espace(1_450_000));
  await variation.getByRole("button", { name: "Passer l’écriture de stock" }).click();
  await page.getByRole("alertdialog").getByRole("button").last().click();
  await expect(variation).toContainText("À jour");
  expect(await solde(page, "311", `${an - 1}-12-31`)).toBe(1_450_000);
  const apres = await api<Record<string, unknown>>(page, "get", `/api/v1/fiscal-calendar/years/${exercice}/close-preview`);
  expect(JSON.stringify(apres)).toContain('"stock_entry_missing":null');
  expect(obs.incidents).toEqual([]);
});

test("dépréciation : dotation puis reprise, au téléphone", async ({ page }) => {
  // Numéros d'exemple : la société les choisit avec son comptable.
  const comptes: Array<[string, string, string, string]> = [["391", "Dépréciation des stocks de marchandises", "asset", "STOCK_WRITEDOWN"],
    ["6590", "Dotation dépréciation des stocks (numéro à valider)", "expense", "STOCK_WRITEDOWN_EXPENSE"], ["7590", "Reprise dépréciation des stocks (numéro à valider)", "revenue", "STOCK_WRITEDOWN_INCOME"]];
  for (const [code, name, account_type, role] of comptes) {
    await api(page, "post", "/api/v1/gl/accounts", { code, name, account_type });
    const id = (await api<Array<{ id: string; code: string }>>(page, "get", "/api/v1/gl/accounts?activeOnly=true")).find((c) => c.code === code)!.id;
    await api(page, "put", `/api/v1/accounting/posting-accounts/${role}`, { glAccountId: id });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/control");
  const pertes = page.getByTestId("stock-writedown");
  const valeur = pertes.getByLabel(/^Valeur de réalisation de /);
  await expect(valeur).toHaveCount(2);
  const ligne = pertes.getByRole("row").filter({ hasText: "Peinture façade" });
  await ligne.getByLabel(/^Valeur de réalisation de /).fill("3500");
  await pertes.getByLabel("Justification des valeurs").fill("Teinte abandonnée, offre du grossiste");
  await pertes.getByRole("button", { name: "Enregistrer les valeurs (1)" }).click();
  await expect(ligne).toContainText(espace(100_000));
  const passer = async () => {
    await pertes.getByRole("button", { name: "Passer l’ajustement" }).click();
    await page.getByRole("alertdialog").getByRole("button").last().click();
    await expect(pertes).toContainText("À jour");
  };
  await passer();
  // L'offre remonte : seule la baisse passe en reprise.
  await ligne.getByLabel(/^Valeur de réalisation de /).fill("3800");
  await pertes.getByLabel("Justification des valeurs").fill("Nouvelle offre");
  await pertes.getByRole("button", { name: "Enregistrer les valeurs (1)" }).click();
  await expect(pertes.locator("dl")).toContainText(espace(60_000));
  await passer();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const ecritures = JSON.stringify(await api<unknown>(page, "get", "/api/v1/gl/journal-entries"));
  expect(ecritures.match(/"source":"stock_writedown"/g)).toHaveLength(2);
  expect(await solde(page, "311", `${an - 1}-12-31`)).toBe(1_450_000);
  // Sans écriture à passer, la base refuse aussi.
  const refus = await page.request.post(`${API}/api/v1/inventory/actions/post_stock_writedown`, { headers: entetes, data: { _period: `${an - 1}-12` } });
  expect(refus.status()).toBe(422);
  expect(obs.incidents).toEqual([]);
});
