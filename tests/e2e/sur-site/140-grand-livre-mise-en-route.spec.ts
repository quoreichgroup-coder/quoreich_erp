import { expect, test, type Page } from "@playwright/test";
import { identifiants } from "../parcours/outils";

/*
 * Grand livre sur site, WP06 et WP31 (audit 56, V450), par l'API Java et la base locale :
 *  - la mesure de base de la saisie répond, classe les écritures par origine et compte les écritures manuelles
 *    comptabilisées comme la liste des écritures ;
 *  - la mise en route et la mesure s'affichent depuis l'API (aucun appel à Supabase).
 * S'appuie sur les écritures laissées par les parcours précédents (10, 139).
 */
const ids = identifiants();
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
// La base refuse une période de plus de dix ans (22023) : on mesure les neuf dernières années.
const annee = new Date().getFullYear();
const DEBUT = `${annee - 9}-01-01`;
const FIN = `${annee}-12-31`;

async function jeton(page: Page) {
  const login = await page.request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: ids!.email, password: ids!.password } });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

test("API : mesure de base de la saisie, origines et écritures manuelles concordantes", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const headers = await jeton(page);
  const mesure = await page.request.get(`${API}/api/v1/gl/automation-baseline?from=${DEBUT}&to=${FIN}`, { headers });
  expect(mesure.status(), await mesure.text()).toBe(200);
  const lignes = await mesure.json() as Array<{ month: string; journal_code: string; origin: string; entries: number }>;
  expect(lignes.length, "des écritures comptabilisées existent (parcours précédents)").toBeGreaterThan(0);
  expect(new Set(lignes.map((l) => l.origin))).not.toContain(undefined);
  for (const l of lignes) expect(["generated", "recurring", "imported", "manual", "reversal", "opening"]).toContain(l.origin);
  expect(lignes.filter((l) => l.origin === "generated").reduce((s, l) => s + Number(l.entries), 0)).toBeGreaterThan(0);

  const ecritures = await (await page.request.get(`${API}/api/v1/gl/journal-entries`, { headers })).json() as Array<{ id: string; source: string; status: string }>;
  const manuelles = lignes.filter((l) => ["manual", "imported", "recurring"].includes(l.origin)).reduce((s, l) => s + Number(l.entries), 0);
  const attendu = ecritures.filter((e) => e.source === "manual" && ["posted", "reversed"].includes(e.status)
    && (e as { entry_date?: string }).entry_date! >= DEBUT && (e as { entry_date?: string }).entry_date! <= FIN).length;
  expect(manuelles, "manuelles + importées + abonnements = écritures « manual » comptabilisées").toBe(attendu);

  const tropLong = await page.request.get(`${API}/api/v1/gl/automation-baseline?from=${annee - 20}-01-01&to=${FIN}`, { headers });
  expect(tropLong.status(), "plus de dix ans refusés").toBe(422);
  const refus = await page.request.get(`${API}/api/v1/gl/automation-baseline?from=${FIN}&to=${DEBUT}`, { headers });
  expect(refus.status()).toBe(422);
});

test("écrans : mise en route et mesure de la saisie servies par l'API", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const nuage: string[] = [];
  page.on("request", (r) => { if (r.url().includes(".supabase.co")) nuage.push(r.url()); });

  await page.goto("/journal/settings?tab=setup");
  const liste = page.getByTestId("gl-setup-checklist");
  await expect(liste.getByRole("heading", { name: "Mise en route du grand livre" })).toBeVisible({ timeout: 30_000 });
  await expect(liste.getByTestId("gl-setup-item")).toHaveCount(6);

  await page.goto("/journal/reporting");
  await page.getByRole("main").getByRole("tab", { name: "Mesure de la saisie" }).click();
  const panneau = page.getByTestId("gl-automation-baseline");
  await panneau.locator("#gl-automation-from").fill(DEBUT);
  await expect(panneau.getByTestId("gl-automation-overall")).toBeVisible({ timeout: 30_000 });
  await expect(panneau.getByRole("table", { name: "Par journal" })).toBeVisible();
  expect(nuage, "aucun appel à Supabase sur site").toEqual([]);
});
