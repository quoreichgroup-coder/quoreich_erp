import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { surveiller } from "../parcours/outils";

/*
 * Stocks et grand livre (audit 74, lot E, V574), par les écrans, l'API Java et une vraie base.
 *  1. une commande de ciment reçue, vendue en partie, puis facturée plus cher : l'écart suit le stock encore présent ;
 *  2. un motif « Casse » avec son compte et sa section, puis un ajustement au téléphone.
 * Une société neuve par exécution (« Matériaux du Kadiogo … ») : ses données restent consultables.
 */
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
test.use({ storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "serial" });

const marque = new Date().toISOString().slice(5, 16).replace(/\D/g, "");
const compte = { email: `e2e-kadiogo-${marque}@quoreich-e2e.invalid`, password: `Mk-${randomBytes(12).toString("hex")}` };
const second = { email: `e2e-kadiogo-comptable-${marque}@quoreich-e2e.invalid`, password: `Mk-${randomBytes(12).toString("hex")}` };
const an = new Date().getFullYear();
const jour = new Date().toLocaleDateString("sv-SE");
const espace = (n: number) => new RegExp(`(^|\\D)${n.toLocaleString("fr-FR").split(/\s/).join("\\s")}\\s`);

let gerante: Record<string, string>, comptable: Record<string, string>;
let depot = "", ciment = "", facture = "";
async function api<T>(page: Page, methode: "get" | "post" | "put", chemin: string, data?: unknown, headers = gerante): Promise<T> {
  const r = await page.request[methode](`${API}${chemin}`, { headers, data });
  expect(r.ok(), `${methode} ${chemin} : ${r.ok() ? "" : await r.text()}`).toBeTruthy();
  const texte = await r.text();
  return (texte ? JSON.parse(texte) : null) as T;
}
async function inscrire(page: Page, c: typeof compte, nom: string) {
  const r = await page.request.post(`${API}/auth/v1/signup`, { data: { ...c, data: { full_name: nom } } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return { Authorization: `Bearer ${(await r.json()).access_token}` };
}
async function connecter(page: Page) {
  await page.goto("/login");
  await page.getByPlaceholder("vous@entreprise.com").fill(compte.email);
  await page.getByLabel("Mot de passe", { exact: true }).fill(compte.password);
  await page.locator("button[type=submit]").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 });
}
/** Le stock et le grand livre disent la même chose, compte par compte. */
async function solde(page: Page, code: string) {
  const lignes = await api<Array<{ code: string; ledger: number; difference: number }>>(page, "get", `/api/v1/inventory/accounting/reconciliation?asOf=${jour}`);
  for (const l of lignes) expect(Number(l.difference), l.code).toBe(0);
  return Number(lignes.find((l) => l.code === code)?.ledger ?? 0);
}
type Approbation = { id: string; invoice_id?: string; doc_id?: string; status: string };

test("la facture plus chère que la commande monte le coût du ciment encore en stock", async ({ page }) => {
  gerante = await inscrire(page, compte, "Mariam Kaboré");
  await api(page, "post", "/api/v1/admin/onboarding/create", { value: `Matériaux du Kadiogo ${marque}` });
  await api(page, "put", "/api/v1/company/setup/steps/2", { legal_name: `Matériaux du Kadiogo ${marque} SARL`, address: "Zone industrielle de Kossodo, Ouagadougou" });
  await api(page, "put", "/api/v1/company/setup/steps/3", { currency: "XOF", language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] });
  await api(page, "post", "/api/v1/company/setup/complete", {});
  for (const m of ["GL", "Inventory", "AP", "Procurement"]) {
    const apercu = await api<{ modules: string[] }>(page, "post", `/api/v1/admin/modules/${m}/preview`, {});
    await api(page, "post", `/api/v1/admin/modules/${m}/activate`, { modules: apercu.modules });
  }
  await api(page, "post", "/api/v1/accounting/frameworks/SYSCOHADA_REVISE/apply", {});
  const exercice = await api<string>(page, "post", "/api/v1/fiscal-calendar/years", { start: `${an}-01-01`, end: `${an}-12-31` });
  await api(page, "post", `/api/v1/fiscal-calendar/years/${exercice}/open`, {});
  const roles = (await api<{ roles: Array<{ id: string; code: string }> }>(page, "get", "/api/v1/authorizations")).roles;
  const invitation = await api<{ code: string } | string>(page, "post", "/api/v1/admin/invitations", { roleId: roles.find((r) => r.code === "admin")!.id, validDays: 1, note: "Comptable" });
  comptable = await inscrire(page, second, "Boukary Sanou");
  await api(page, "post", "/api/v1/admin/onboarding/join", { value: typeof invitation === "string" ? invitation : invitation.code }, comptable);

  const depots = await api<Array<{ id: string }>>(page, "get", "/api/v1/inventory/warehouses");
  depot = depots[0]?.id ?? (await api<{ id: string }>(page, "post", "/api/v1/inventory/warehouses", { code: "KOS", name: "Dépôt de Kossodo", is_default: true })).id;
  ciment = (await api<{ id: string }>(page, "post", "/api/v1/inventory/items", { name: "Ciment CPA 45, sac de 50 kg", unit: "sac", item_type: "stock" })).id;
  const fournisseur = (await api<{ id: string }>(page, "post", "/api/v1/ap/suppliers", { name: "Cimenterie du Faso" })).id;

  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/settings?tab=comptabilite");
  const carte = page.locator("#stock-price-variance");
  await expect(carte).toHaveValue("expense");
  await carte.selectOption("stock");
  await page.getByText("Écart de prix des factures fournisseurs").locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Paramètres mis à jour")).toBeVisible();

  // Commande directe autorisée, hausse de prix tolérée jusqu'à 10 %.
  const reglages = await api<{ id: string }>(page, "get", "/api/v1/procurement/settings");
  const patch = await page.request.patch(`${API}/api/v1/procurement/settings/${reglages.id}`, { headers: gerante, data: { require_pr_before_po: false, three_way_tolerance_pct: 10 } });
  expect(patch.ok(), await patch.text()).toBeTruthy();

  // Commande de 100 sacs à 5 000, approuvée par le comptable, reçue, 40 sacs déjà sortis.
  const po = (await api<{ id: string }>(page, "post", "/api/v1/procurement/documents/PO", { supplier_id: fournisseur, order_date: jour,
    lines: [{ item_id: ciment, description: "Ciment CPA 45, sac de 50 kg", quantity: 100, unit_cost: 5000 }] })).id;
  await api(page, "post", `/api/v1/procurement/documents/PO/${po}/submit`, {});
  for (const a of (await api<Approbation[]>(page, "get", "/api/v1/procurement/approvals?docType=PO", undefined, comptable)).filter((x) => x.doc_id === po)) {
    await api(page, "post", `/api/v1/procurement/approvals/${a.id}/approve`, { comment: "Prix négocié" }, comptable);
  }
  const lignePo = (await api<Array<{ po_line_id: string }>>(page, "get", `/api/v1/ap/purchase-orders/${po}/lines-to-invoice`))[0].po_line_id;
  await api(page, "post", "/api/v1/procurement/goods-receipts", { po_id: po, receipt_date: jour, warehouse_id: depot, complete: true, lines: [{ po_line_id: lignePo, item_id: ciment, quantity_received: 100 }] });
  await api(page, "post", "/api/v1/inventory/actions/create_stock_adjustment", { _item_id: ciment, _warehouse_id: depot, _quantity: -40, _unit_cost: null, _movement_date: jour, _reason: "Chantier de Tanghin" });
  expect(await solde(page, "311")).toBe(300_000);

  // La cimenterie facture 5 250.
  facture = (await api<{ id: string }>(page, "post", "/api/v1/ap/invoices/with-lines", { header: { supplier_id: fournisseur, po_id: po, invoice_number: `CIM-${marque}`, invoice_date: jour, due_date: `${an}-12-31` },
    lines: [{ description: "Ciment CPA 45, sac de 50 kg", quantity: 100, unit_price: 5250, discount_pct: 0, tax_code_id: null, po_line_id: lignePo }] })).id;
  await api(page, "post", `/api/v1/ap/invoices/${facture}/submit`, {});
  for (const a of (await api<Approbation[]>(page, "get", "/api/v1/ap/invoice-approvals", undefined, comptable)).filter((x) => x.invoice_id === facture)) {
    await api(page, "post", `/api/v1/ap/invoice-approvals/${a.id}/decision`, { approve: true, comment: "Hausse confirmée" }, comptable);
  }
  expect(await solde(page, "311")).toBe(315_000);

  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: `CIM-${marque}` }).first().click();
  const ecart = page.getByTestId("ap-price-variances");
  await expect(ecart.getByRole("cell").filter({ hasText: "XOF" })).toHaveText([espace(25_000), espace(15_000), espace(10_000)]);
  await expect(ecart).toContainText(/OD-\d{4}-/);
  expect(obs.incidents).toEqual([]);
});

test("un sac cassé va au compte et à la section du motif, au téléphone", async ({ page }) => {
  await api(page, "post", "/api/v1/gl/accounts", { code: "6588", name: "Pertes sur marchandises (numéro à valider)", account_type: "expense" });
  await api(page, "post", "/api/v1/analytics/axes", { code: "SITE", name: "Site" });
  const axe = (await api<{ axes: Array<{ id: string }> }>(page, "get", "/api/v1/analytics")).axes[0].id;
  await api(page, "post", `/api/v1/analytics/axes/${axe}/values`, { code: "KOS", name: "Kossodo" });
  await page.setViewportSize({ width: 390, height: 844 });
  const obs = surveiller(page);
  await connecter(page);
  await page.goto("/inventory/settings?tab=comptabilite");
  const motifs = page.getByTestId("stock-reasons");
  await motifs.getByRole("button", { name: "Ajouter un motif" }).click();
  const fenetre = page.getByRole("dialog");
  await fenetre.locator("#reason-code").fill("casse");
  await fenetre.locator("#reason-label").fill("Casse");
  await fenetre.locator("#reason-direction").selectOption("out");
  await fenetre.locator("#reason-account").selectOption({ label: "6588 Pertes sur marchandises (numéro à valider)" });
  await fenetre.locator("#reason-section").selectOption({ label: "KOS Kossodo" });
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toBeHidden();
  await expect(motifs).toContainText("6588 Pertes sur marchandises");
  await motifs.getByLabel("Motif de la liste obligatoire pour un ajustement").click();
  await expect(motifs.getByRole("switch")).toBeChecked();

  await page.goto("/inventory/transactions?tab=adjustments");
  await page.getByRole("button", { name: "Ajustement de stock" }).first().click();
  const saisie = page.getByRole("dialog");
  await saisie.locator("#adj-item").selectOption(ciment);
  await saisie.locator("#adj-warehouse").selectOption(depot);
  await saisie.locator("#adj-qty").fill("-2");
  await expect(saisie.getByRole("alert")).toContainText("Choisissez le motif dans la liste.");
  await saisie.locator("#adj-reason-list").selectOption({ label: "CASSE Casse" });
  await saisie.locator("#adj-reason").fill("Sacs tombés du camion");
  await saisie.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(saisie).toBeHidden();
  await expect(page.locator("main")).toContainText("Casse : Sacs tombés du camion");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  // 58 sacs à 5 250, et la casse au compte choisi.
  expect(await solde(page, "311")).toBe(304_500);
  expect(JSON.stringify(await api<unknown>(page, "get", "/api/v1/gl/journal-entries"))).toContain("Ajustement de stock (manquant) — Casse");
  // La base refuse aussi, sans passer par l'écran.
  const refus = await page.request.post(`${API}/api/v1/inventory/actions/create_stock_adjustment`, { headers: gerante,
    data: { _item_id: ciment, _warehouse_id: depot, _quantity: -1, _unit_cost: null, _movement_date: jour, _reason: "Sans motif" } });
  expect(refus.status()).toBe(422);
  expect(obs.incidents).toEqual([]);
});
