import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { surveiller, toast } from "../parcours/outils";

/*
 * Stocks et grand livre (audit 74, lot A, V570), par les écrans, l'API Java et une vraie base :
 *  1. un article vidé ne laisse aucun reste en valeur, le stock concorde compte par compte et à une date passée ;
 *  2. passage en suivi intermittent, entrée sans écriture, retour au suivi permanent au téléphone avec son écriture.
 * Une société neuve par exécution (« Quincaillerie du Kadiogo … ») : ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-quincaillerie-${marque}@quoreich-e2e.invalid`, password: `Qk-${randomBytes(12).toString("hex")}` };
const jour = (recul: number) => new Date(Date.now() - recul * 864e5).toISOString().slice(0, 10);
const an = Number(jour(0).slice(0, 4));
const espace = (n: number) => new RegExp(`(^|\\D)${n.toLocaleString("fr-FR").split(/\s/).join("\\s")}\\s`);

let entetes: Record<string, string>;
let entrepot = "", huile = "";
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
const ligne311 = (page: Page) => page.getByTestId("stock-ledger-reconciliation").getByRole("row").filter({ hasText: /311/ });

test("société neuve : articles, entrées et article vidé, stock concordant", async ({ page }) => {
  const inscription = await page.request.post(`${API}/auth/v1/signup`, { data: { ...compte, data: { full_name: "Issa Kaboré" } } });
  expect(inscription.ok(), await inscription.text()).toBeTruthy();
  entetes = { Authorization: `Bearer ${(await inscription.json()).access_token}` };
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Quincaillerie du Kadiogo ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Quincaillerie du Kadiogo ${marque} SARL`, address: "Avenue de la Nation, Ouagadougou" });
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
  }
  const depots = await api<Array<{ id: string }>>(page, "get", "/api/v1/inventory/warehouses");
  entrepot = depots[0]?.id ?? (await api<{ id: string }>(page, "post", "/api/v1/inventory/warehouses", { code: "MAG", name: "Magasin central", is_default: true })).id;
  const gants = (await api<{ id: string }>(page, "post", "/api/v1/inventory/items", { name: "Gants de protection cuir", unit: "paire", item_type: "stock" })).id;
  huile = (await api<{ id: string }>(page, "post", "/api/v1/inventory/items", { name: "Huile moteur 15W40 bidon 5 L", unit: "bidon", item_type: "stock" })).id;
  await ajuster(page, gants, 7, 1000, jour(9), "Stock compté au magasin");
  await ajuster(page, gants, 3, 1333, jour(8), "Complément compté");
  await ajuster(page, huile, 20, 12750, jour(7), "Stock compté au magasin");
  await ajuster(page, gants, -4, null, jour(3), "Remise aux équipes");
  await ajuster(page, gants, -6, null, jour(2), "Fin du lot de gants");

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/control");
  await expect(ligne311(page)).toContainText("Concordant");
  await expect(ligne311(page)).toContainText(espace(255_000));
  await page.getByLabel("Date de comparaison").fill(jour(9));
  await expect(ligne311(page)).toContainText(espace(7_000));
  await expect(ligne311(page)).toContainText("Concordant");
  expect(obs.incidents).toEqual([]);
});

test("suivi intermittent puis retour au permanent au téléphone, écriture de régularisation passée", async ({ page }) => {
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/settings?tab=comptabilite");
  await page.getByRole("button", { name: "Passer en inventaire intermittent" }).click();
  const fenetre = page.getByRole("dialog");
  await fenetre.getByLabel("Motif").fill("Inventaire annuel seulement");
  await fenetre.getByRole("button", { name: "Changer de régime" }).click();
  await expect(fenetre).toBeHidden();
  await ajuster(page, huile, 5, 13000, jour(0), "Bidons retrouvés en réserve");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: "Passer en inventaire permanent" }).click();
  await expect(fenetre).toContainText(espace(65_000));
  await expect(fenetre).toContainText("6031");
  await fenetre.getByLabel("Motif").fill("Suivi permanent demandé par la direction");
  await fenetre.getByRole("button", { name: "Changer de régime" }).click();
  await toast(page, /régime/i);
  await expect(fenetre).toBeHidden();

  await page.goto("/inventory/control");
  await expect(ligne311(page)).toContainText(espace(320_000));
  await expect(ligne311(page)).toContainText("Concordant");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  expect(obs.incidents).toEqual([]);
});
