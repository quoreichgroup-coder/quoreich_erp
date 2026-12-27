import { expect, test, type Page } from "@playwright/test";
import { identifiants } from "../parcours/outils";

/*
 * Grand livre + Ventes sur site (audit 58, V452 / V453), par l'API Java et la base locale :
 *  - une livraison validée à une date saisie (hier) figure dans « livré non facturé » avec sa valeur hors taxes,
 *    à cette date et pas la veille ;
 *  - la concordance des livres porte une ligne Ventes, au niveau réglé par la société (information, écart,
 *    désactivé) ;
 *  - la facture émise fait sortir la livraison de l'état ; le pipeline ne compte que les factures émises ;
 *  - l'écran Ventes → Contrôle affiche l'état, sans appel à Supabase.
 * S'appuie sur un client du parcours 10. Les lignes sont libres (sans article) : le retour en stock et le refus de
 * contre-passation d'une écriture de livraison sont prouvés par `RetoursClientsIT` et `InventoryIntegrityIT`.
 */
const ids = identifiants();
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
const jour = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const AUJOURD_HUI = jour(new Date());
const HIER = jour(new Date(Date.now() - 86_400_000));
const AVANT_HIER = jour(new Date(Date.now() - 2 * 86_400_000));
const PRIX = 12_345;

type Ligne = { area: string; status: string; subledger: number; detail: string };
type NonFacture = { dn_id: string; dn_number: string; delivery_date: string; quantity: number; amount: number; invoice_id: string | null; invoice_status: string | null };

async function jeton(page: Page) {
  const login = await page.request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: ids!.email, password: ids!.password } });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

function outils(page: Page, headers: Record<string, string>) {
  const lire = async <T,>(chemin: string) => {
    const reponse = await page.request.get(`${API}${chemin}`, { headers });
    expect(reponse.status(), `${chemin} : ${await reponse.text()}`).toBe(200);
    return await reponse.json() as T;
  };
  const action = async (fonction: string, data: Record<string, unknown>) => {
    const reponse = await page.request.post(`${API}/api/v1/sales/actions/${fonction}`, { headers, data });
    expect(reponse.ok(), `${fonction} : ${await reponse.text()}`).toBeTruthy();
    return await reponse.json();
  };
  const regler = async (mode: string) => {
    const reponse = await page.request.put(`${API}/api/v1/sales/settings`, { headers, data: { uninvoiced_delivery_control: mode } });
    expect(reponse.ok(), `réglage ${mode} : ${await reponse.text()}`).toBeTruthy();
  };
  const ligneVentes = async (asOf: string) => (await lire<Ligne[]>(`/api/v1/gl/controls/reconciliation?asOf=${asOf}`)).find((l) => l.area === "SALES");
  /** Commande d'une ligne libre, confirmée puis livrée hier ; rend le bon de livraison. */
  const livrer = async (client: string, libelle: string) => {
    const avant = (await lire<Array<{ id: string }>>("/api/v1/sales/orders")).map((o) => o.id);
    await action("create_sales_order", { _customer_id: client, _order_date: AVANT_HIER,
      _lines: [{ description: libelle, quantity: 2, unit_price: PRIX }] });
    const commande = (await lire<Array<{ id: string }>>("/api/v1/sales/orders")).find((o) => !avant.includes(o.id));
    expect(commande, "la commande créée").toBeTruthy();
    await action("confirm_so", { _so_id: commande!.id });
    const lignes = await lire<Array<{ id: string }>>(`/api/v1/sales/orders/${commande!.id}/lines`);
    const dn = await action("post_delivery", { _so_id: commande!.id, _lines: [{ so_line_id: lignes[0].id, quantity: 2 }], _delivery_date: HIER });
    return String(dn);
  };
  return { lire, action, regler, ligneVentes, livrer };
}

test("API : livraison datée, livré non facturé, ligne Ventes de la concordance, sortie à l'émission", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const headers = await jeton(page);
  const { lire, action, regler, ligneVentes, livrer } = outils(page, headers);

  const clients = await lire<Array<{ id: string; currency?: string | null; creditLimit?: number | null }>>("/api/v1/customers");
  // En devise de la société et sans plafond : un client étranger ferait refuser la commande (QG010).
  const client = clients.find((c) => (!c.currency || c.currency === "XOF") && !c.creditLimit)?.id;
  if (!client) throw new Error("Aucun client en devise de la société, sans plafond de crédit (parcours 10).");
  const run = Date.now().toString().slice(-8);

  const dn = await livrer(client, `E2E-${run} prestation livrée`);
  const etat = (asOf: string) => lire<NonFacture[]>(`/api/v1/sales/delivered-not-invoiced?asOf=${asOf}`);
  const ligne = (await etat(AUJOURD_HUI)).find((l) => l.dn_id === dn);
  expect(ligne, "la livraison figure dans le livré non facturé").toBeTruthy();
  expect(ligne!.delivery_date, "date de livraison saisie").toBe(HIER);
  expect(Number(ligne!.amount), "2 × prix hors taxes").toBe(2 * PRIX);
  expect((await etat(AVANT_HIER)).some((l) => l.dn_id === dn), "pas encore livrée l'avant-veille").toBe(false);

  const futur = await page.request.post(`${API}/api/v1/sales/actions/post_delivery`, { headers,
    data: { _so_id: "00000000-0000-0000-0000-000000000000", _lines: [], _delivery_date: jour(new Date(Date.now() + 86_400_000)) } });
  expect(futur.ok(), "commande inconnue : refusée").toBe(false);

  // Ligne Ventes de la concordance : niveau réglé par la société.
  await regler("info");
  const info = await ligneVentes(AUJOURD_HUI);
  expect(info, "une ligne Ventes").toBeTruthy();
  expect(info!.status).toBe("info");
  expect(Number(info!.subledger), "au moins cette livraison").toBeGreaterThanOrEqual(2 * PRIX);
  await regler("warning");
  expect((await ligneVentes(AUJOURD_HUI))!.status).toBe("warning");
  await regler("off");
  expect(await ligneVentes(AUJOURD_HUI), "contrôle désactivé : pas de ligne").toBeUndefined();
  await regler("info");

  // Facture préparée (brouillon) : la livraison reste dans l'état ; émise : elle en sort.
  let facture = ligne!.invoice_id;
  if (!facture) {
    await action("invoice_from_delivery", { _dn_id: dn });
    facture = (await etat(AUJOURD_HUI)).find((l) => l.dn_id === dn)?.invoice_id ?? null;
  }
  expect(facture, "un brouillon de facture pour la livraison").toBeTruthy();
  expect((await etat(AUJOURD_HUI)).find((l) => l.dn_id === dn)?.invoice_status, "un brouillon n'est pas une facture émise").toBe("draft");
  const pipeline = async () => Number((await lire<Array<{ stage: string; docs: number }>>("/api/v1/sales/views/pipeline")).find((p) => p.stage === "invoiced")?.docs ?? 0);
  const factureesAvant = await pipeline();

  const emission = await page.request.post(`${API}/api/v1/ar/drafts/${facture}/emit`, { headers, data: {} });
  expect(emission.ok(), `émission : ${await emission.text()}`).toBeTruthy();
  expect((await etat(AUJOURD_HUI)).some((l) => l.dn_id === dn), "facturée : sortie de l'état").toBe(false);
  expect(await pipeline(), "le pipeline compte la facture une fois émise").toBe(factureesAvant + 1);

  // Une seconde livraison reste non facturée pour l'écran.
  await livrer(client, `E2E-${run} prestation à facturer`);
});

test("écran : onglet « Livré non facturé » du contrôle des ventes, sans Supabase", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const nuage: string[] = [];
  page.on("request", (r) => { if (r.url().includes(".supabase.co")) nuage.push(r.url()); });

  await page.goto("/sales/control");
  await page.getByRole("main").getByRole("tab", { name: "Livré non facturé" }).click();
  const etat = page.getByTestId("sales-uninvoiced");
  await expect(etat).toBeVisible({ timeout: 30_000 });
  await expect(etat.getByRole("row").filter({ hasText: /Aucune facture|Brouillon/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("sales-uninvoiced-total")).not.toHaveText("0");

  // À une date antérieure à toute livraison de ce parcours, l'état ne contient plus celles d'hier.
  await page.locator("#sales-uninvoiced-date").fill("2000-01-01");
  await expect(page.getByTestId("sales-uninvoiced-empty")).toBeVisible({ timeout: 30_000 });
  expect(nuage, "aucun appel à Supabase sur site").toEqual([]);
});
