import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { buildXlsx } from "../../../src/lib/xlsx";
import { surveiller, toast } from "../parcours/outils";

/*
 * Reprise du stock de départ (audit 74, lot B, V571), par les écrans, l'API Java et une vraie base :
 *  1. fichier Excel fautif refusé ligne par ligne, fichier corrigé repris contre le capital, une écriture, stock concordant ;
 *  2. au téléphone : même fichier rejoué sans effet, lot annulé avec motif, tout revient à zéro, puis reprise définitive.
 * Une société neuve par exécution (« Matériaux du Houet … ») : ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-materiaux-${marque}@quoreich-e2e.invalid`, password: `Mh-${randomBytes(12).toString("hex")}` };
const jour = (recul: number) => new Date(Date.now() - recul * 864e5).toISOString().slice(0, 10);
const an = Number(jour(0).slice(0, 4));
const espace = (n: number) => new RegExp(`(^|\\D)${n.toLocaleString("fr-FR").split(/\s/).join("\\s")}\\s`);

let entetes: Record<string, string>;
let ciment = "", disque = "";
async function api<T>(page: Page, methode: "get" | "post" | "put", chemin: string, data?: unknown): Promise<T> {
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
const ligne311 = (page: Page) => page.getByTestId("stock-ledger-reconciliation").getByRole("row").filter({ hasText: /311/ });
const COLONNES = [{ key: "a", header: "Code article" }, { key: "d", header: "Dépôt" }, { key: "q", header: "Quantité" }, { key: "c", header: "Coût unitaire" }, { key: "v", header: "Valeur" },
  { key: "l", header: "N° lot" }, { key: "p", header: "Péremption" }, { key: "s", header: "N° de série" }];
const fichier = (nom: string, lignes: Record<string, unknown>[]) => ({ name: nom, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(buildXlsx(lignes, COLONNES)) });
const justes = () => [{ a: ciment, d: "MAG", q: 400, c: 4750.5 }, { a: ciment, d: "ZONE", q: 100, c: 4750.5 }, { a: disque, d: "MAG", q: 60, v: 90000, l: "D2026-04" }];
const verser = (page: Page, f: ReturnType<typeof fichier>) => page.getByTestId("stock-opening").locator("input[type=file]").setInputFiles(f);

test("société neuve : fichier fautif refusé, fichier juste repris contre le capital, une écriture", async ({ page }) => {
  const inscription = await page.request.post(`${API}/auth/v1/signup`, { data: { ...compte, data: { full_name: "Mariam Traoré" } } });
  expect(inscription.ok(), await inscription.text()).toBeTruthy();
  entetes = { Authorization: `Bearer ${(await inscription.json()).access_token}` };
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Matériaux du Houet ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Matériaux du Houet ${marque} SARL`, address: "Avenue de la République, Bobo-Dioulasso" });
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
  await api(page, "post", "/api/v1/gl/accounts", { code: "101", name: "Capital social", account_type: "equity" }).catch(() => undefined);
  const depots = await api<Array<{ id: string; code: string }>>(page, "get", "/api/v1/inventory/warehouses");
  if (!depots.some((d) => d.code === "MAG")) await api(page, "post", "/api/v1/inventory/warehouses", { code: "MAG", name: "Magasin central", is_default: true });
  await api(page, "post", "/api/v1/inventory/warehouses", { code: "ZONE", name: "Dépôt de la zone industrielle" });
  const article = async (corps: object) => (await api<{ code: string }>(page, "post", "/api/v1/inventory/items", { item_type: "stock", ...corps })).code;
  ciment = await article({ name: "Ciment CPJ 45, sac de 50 kg", unit: "sac" });
  const suivi = await api<{ id: string }>(page, "post", "/api/v1/inventory/actions/inventory_catalog", { _action: "save_item",
    _data: { name: "Disque à tronçonner 230 mm", unit: "pièce", item_type: "stock", tracking_mode: "batch" } });
  disque = (await api<Array<{ id: string; code: string }>>(page, "get", "/api/v1/inventory/items")).find((x) => x.id === suivi.id)!.code;

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/settings?tab=comptabilite");
  const compteCapital = page.getByLabel("Compte de contrepartie");
  await compteCapital.selectOption({ label: await compteCapital.locator("option").filter({ hasText: /^101/ }).first().innerText() });
  await page.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
  await toast(page, /Paramètres mis à jour/);
  await page.getByRole("link", { name: "Reprendre le stock de départ" }).click();

  await verser(page, fichier("stock-au-depart.xlsx", [{ a: ciment, d: "MAG", q: 400, c: 4750.5 }, { a: "INCONNU", d: "MAG", q: 2, c: 10 }, { a: disque, d: "MAGASIN X", q: 1, c: 10 }]));
  const anomalies = page.getByTestId("stock-opening-anomalies");
  await expect(anomalies).toContainText("INCONNU");
  await expect(anomalies).toContainText("MAGASIN X");
  await expect(anomalies.getByRole("row")).toHaveCount(3);

  await verser(page, fichier("stock-au-depart.xlsx", justes()));
  const apercu = page.getByTestId("stock-opening-preview");
  await expect(apercu).toContainText("Une écriture de");
  await expect(apercu).toContainText(espace(2_465_250));
  await expect(page.getByTestId("stock-opening-concordance")).toContainText("concorde");
  await apercu.getByRole("button", { name: "Reprendre 2 article(s)" }).click();
  await toast(page, /REPS-\d+-1/);
  await page.getByRole("button", { name: /^Voir le lot REPS/ }).click();
  await expect(page.getByRole("dialog")).toContainText("D2026-04");
  await expect(page.getByRole("dialog")).toContainText(espace(2_465_250));
  await page.keyboard.press("Escape");

  await page.goto("/inventory/control");
  await expect(ligne311(page)).toContainText("Concordant");
  await expect(ligne311(page)).toContainText(espace(2_465_250));
  const ecritures = await api<Array<{ source: string }>>(page, "get", "/api/v1/gl/journal-entries");
  expect(ecritures.filter((e) => e.source === "stock_opening")).toHaveLength(1);
  expect(ecritures.filter((e) => e.source === "stock_movement"), "rien en variation de stock").toHaveLength(0);
  expect(obs.incidents).toEqual([]);
});

test("au téléphone : rejeu sans effet, annulation motivée, puis reprise définitive", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/transactions?tab=opening");
  await verser(page, fichier("stock-au-depart.xlsx", justes()));
  await expect(page.getByTestId("stock-opening-preview")).toContainText("3 ligne(s) déjà reprise(s)");

  await page.getByRole("button", { name: /^Annuler le lot REPS/ }).click();
  const fenetre = page.getByRole("dialog");
  await fenetre.getByRole("textbox").fill("Coût du ciment à revoir avec le comptable");
  await fenetre.getByRole("button", { name: "Confirmer", exact: true }).click();
  await toast(page, /annulé/);
  await page.goto("/inventory/control");
  await expect(page.getByTestId("stock-ledger-reconciliation")).not.toContainText(espace(2_465_250));

  await page.goto("/inventory/transactions?tab=opening");
  await verser(page, fichier("stock-au-depart-corrige.xlsx", justes().map((l) => (l.a === ciment ? { ...l, c: 4800 } : l))));
  await page.getByRole("button", { name: "Reprendre 2 article(s)" }).click();
  await toast(page, /REPS-\d+-2/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.goto("/inventory/control");
  await expect(ligne311(page)).toContainText(espace(2_490_000));
  await expect(ligne311(page)).toContainText("Concordant");
  expect(obs.incidents).toEqual([]);
});
