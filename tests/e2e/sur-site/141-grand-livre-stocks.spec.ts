import { expect, test, type Page } from "@playwright/test";
import { identifiants } from "../parcours/outils";

/*
 * Grand livre + Stocks sur site (audit 57, V451), par l'API Java et la base locale :
 *  - la concordance des livres répond pour le stock ; à une date passée, la ligne Stock est « info »
 *    (non comparable : la valeur du stock n'est connue qu'à l'instant présent), jamais un faux écart ;
 *  - aujourd'hui, une société sans mouvement de stock n'a pas d'écart de stock ;
 *  - l'écran Contrôle du grand livre affiche « Non comparable » et ne compte pas cette ligne parmi les
 *    livres non concordants, sans appel à Supabase.
 * La contre-passation refusée d'une répartition de frais d'approche est prouvée par
 * `DossiersImportFraisApprocheIT` (elle demande un dossier d'import réparti).
 */
const ids = identifiants();
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
const jour = (d: Date) => d.toISOString().slice(0, 10);
const AUJOURD_HUI = jour(new Date());
// Dernier jour du mois précédent : une date passée dans tous les cas.
const PASSE = jour(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 0)));

type Ligne = { area: string; label: string; subledger: number; ledger: number; difference: number; status: string; detail: string };

async function jeton(page: Page) {
  const login = await page.request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: ids!.email, password: ids!.password } });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

test("API : ligne Stock de la concordance, non comparable à une date passée", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const headers = await jeton(page);
  const lire = async (asOf: string) => {
    const reponse = await page.request.get(`${API}/api/v1/gl/controls/reconciliation?asOf=${asOf}`, { headers });
    expect(reponse.status(), await reponse.text()).toBe(200);
    return await reponse.json() as Ligne[];
  };

  const passe = await lire(PASSE);
  for (const l of passe) expect(["pass", "warning", "pending", "info"], `état de ${l.area}`).toContain(l.status);
  const stockPasse = passe.find((l) => l.area === "STK");
  expect(stockPasse, "une ligne Stock").toBeTruthy();
  expect(stockPasse!.status, "stock non comparable à une date passée").toBe("info");
  expect(stockPasse!.detail.length, "l'explication est renseignée").toBeGreaterThan(10);

  const stock = (await lire(AUJOURD_HUI)).find((l) => l.area === "STK");
  expect(stock, "une ligne Stock aujourd'hui").toBeTruthy();
  expect(stock!.status, "aucun faux écart de stock aujourd'hui").not.toBe("warning");
  if (stock!.status === "pass") expect(Math.abs(Number(stock!.difference))).toBeLessThan(0.01);
});

test("écran : « Non comparable » à une date passée, hors des livres non concordants", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const nuage: string[] = [];
  page.on("request", (r) => { if (r.url().includes(".supabase.co")) nuage.push(r.url()); });

  await page.goto("/journal/control");
  await page.getByRole("main").getByRole("tab", { name: "Concordance des livres" }).click();
  const table = page.getByTestId("gl-reconciliation");
  await expect(table).toBeVisible({ timeout: 30_000 });
  await page.locator("#recon-date").fill(PASSE);
  const ligneStock = table.getByTestId("gl-recon-row").filter({ hasText: "Stock : valeur" });
  await expect(ligneStock).toContainText("Non comparable", { timeout: 30_000 });
  await expect(ligneStock).not.toContainText("Écart à justifier");
  expect(nuage, "aucun appel à Supabase sur site").toEqual([]);
});
