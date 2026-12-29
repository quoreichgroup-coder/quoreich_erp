import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { surveiller, toast } from "../parcours/outils";

/*
 * Stocks et grand livre (audit 74, lot C, V572) : la méthode FIFO, par les écrans, l'API Java et une vraie base.
 *  1. la société choisit FIFO dans les paramètres, l'article créé à l'écran suit cette méthode ;
 *  2. deux achats à prix différents, une livraison et un retour client : au téléphone, stock et compte 311 sont égaux.
 * Une société neuve par exécution (« Dépôt de ciment du Kadiogo … ») : ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-ciment-${marque}@quoreich-e2e.invalid`, password: `Qk-${randomBytes(12).toString("hex")}` };
const jour = (recul: number) => new Date(Date.now() - recul * 864e5).toISOString().slice(0, 10);
const an = Number(jour(0).slice(0, 4));
const espace = (n: number) => new RegExp(`(^|\\D)${n.toLocaleString("fr-FR").split(/\s/).join("\\s")}\\s`);

let entetes: Record<string, string>;
let entrepot = "", ciment = "";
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

test("la société choisit FIFO, puis crée un article à l'écran", async ({ page }) => {
  const inscription = await page.request.post(`${API}/auth/v1/signup`, { data: { ...compte, data: { full_name: "Awa Ouédraogo" } } });
  expect(inscription.ok(), await inscription.text()).toBeTruthy();
  entetes = { Authorization: `Bearer ${(await inscription.json()).access_token}` };
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Dépôt de ciment du Kadiogo ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Dépôt de ciment du Kadiogo ${marque} SARL`, address: "Avenue de la Nation, Ouagadougou" });
  await api(page, "put", "/api/v1/company/setup/steps/3", { currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] });
  await api(page, "post", "/api/v1/company/setup/complete", {});
  for (const m of ["GL", "Inventory", "Sales"]) {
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
  await api(page, "post", "/api/v1/inventory/items", { name: "Fer à béton 12 mm", unit: "barre", item_type: "stock" });

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/settings?tab=comptabilite");
  await expect(page.getByTestId("valuation-method-count")).toContainText("CMP : 1");
  await page.getByLabel("Méthode de valorisation des articles").selectOption("FIFO");
  await page.getByRole("button", { name: "Enregistrer la méthode" }).click();
  // L'article sans mouvement suit la société.
  await expect(page.getByTestId("valuation-method-count")).toContainText("FIFO : 1");

  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article", exact: true }).click();
  const fiche = page.getByRole("dialog");
  await fiche.locator("#catalogue-item-name").fill("Ciment CPA 45 sac de 50 kg");
  await fiche.locator("#catalogue-item-unit_id").selectOption({ index: 1 });
  await expect(fiche.locator("#catalogue-item-valuation_method option:checked")).toHaveText("Méthode de la société");
  await fiche.locator("button[type=submit]").click();
  await expect(fiche.locator("#catalogue-item-name")).toBeHidden();
  const articles = await api<Array<{ id: string; name: string; valuation_method: string }>>(page, "get", "/api/v1/inventory/items");
  const cree = articles.find((a) => a.name.startsWith("Ciment CPA"));
  expect(cree?.valuation_method).toBe("FIFO");
  ciment = cree!.id;
  expect(obs.incidents).toEqual([]);
});

test("achats à deux prix, livraison et retour : le compte 311 suit les couches, au téléphone", async ({ page }) => {
  await ajuster(page, ciment, 40, 5200, jour(9), "Premier arrivage");
  await ajuster(page, ciment, 40, 5600, jour(6), "Second arrivage");
  // Facturation différée : le retour se fait avant la facture.
  await api(page, "put", "/api/v1/sales/settings", { auto_invoice_on_delivery: false });
  const client = await api<{ id: string }>(page, "post", "/api/v1/customers", { name: "Entreprise Sawadogo BTP" });
  const vente = (fonction: string, donnees: Record<string, unknown>) => api<unknown>(page, "post", `/api/v1/sales/actions/${fonction}`, donnees);
  const identifiant = (r: unknown) => typeof r === "string" ? r : String((r as Record<string, unknown>).id ?? Object.values(r as object)[0]);
  const commande = identifiant(await vente("create_sales_order", { _customer_id: client.id, _order_date: jour(4), _lines: [{ item_id: ciment, description: "Ciment CPA 45", quantity: 50, unit_price: 7000 }] }));
  await vente("confirm_so", { _so_id: commande });
  const ligne = (await api<Array<{ id: string }>>(page, "get", `/api/v1/sales/orders/${commande}/lines`))[0].id;
  const livraison = identifiant(await vente("post_delivery", { _so_id: commande, _lines: [{ so_line_id: ligne, quantity: 50, warehouse_id: entrepot }], _delivery_date: jour(3) }));
  const sortie = async () => (await api<Array<{ item_id: string; movement_type: string; quantity: number; unit_cost: number }>>(page, "get", "/api/v1/inventory/movements"))
    .filter((m) => m.item_id === ciment);
  // 40 sacs à 5 200 puis 10 à 5 600 : 264 000, et non 270 000 au coût moyen.
  expect((await sortie()).find((m) => m.movement_type === "delivery")).toMatchObject({ quantity: -50, unit_cost: 5280 });
  const livree = (await api<Array<{ id: string }>>(page, "get", `/api/v1/sales/deliveries/${livraison}/lines`))[0].id;
  await vente("create_customer_return", { _dn_id: livraison, _reason: "Sacs mouillés refusés", _return_date: jour(1), _with_credit_note: false,
    _lines: [{ dn_line_id: livree, quantity: 5 }] });

  await page.setViewportSize({ width: 390, height: 844 });
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/control");
  await expect(ligne311(page)).toContainText(espace(194_400));
  await expect(ligne311(page)).toContainText("Concordant");
  await page.getByLabel("Date de comparaison").fill(jour(3));
  await expect(ligne311(page)).toContainText(espace(168_000));
  await expect(ligne311(page)).toContainText("Concordant");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // La fiche d'un article qui a bougé ne propose plus la méthode ; la base la refuse aussi.
  const refus = await page.request.post(`${API}/api/v1/inventory/actions/inventory_catalog`, { headers: entetes, data: { _action: "save_item", _data: { id: ciment, valuation_method: "CMP" } } });
  expect(refus.status()).toBe(422);
  expect(await refus.text()).toContain("premier mouvement");
  expect(obs.incidents).toEqual([]);
});
