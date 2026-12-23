import { expect, test, type Page } from "@playwright/test";
import { identifiants } from "../parcours/outils";

/*
 * Grand livre + Clients sur site (audit 54, V425 / V426), par l'API Java et la base locale :
 *  - l'écriture d'une facture client ne se contre-passe pas depuis le grand livre (422, QG040, module nommé) ;
 *  - l'encours ne compte que des factures émises ; la piste d'audit clients est servie par l'API ;
 *  - les seuils de retard du score de risque se règlent, dans l'ordre, et l'écran les relit.
 * S'appuie sur la facture émise par le parcours 10 (clients sur site).
 */
const ids = identifiants();
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";

async function jeton(page: Page) {
  const login = await page.request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: ids!.email, password: ids!.password } });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  return { Authorization: `Bearer ${(await login.json()).access_token}` };
}

test("API : écriture de facture protégée, encours émis, piste d'audit, seuils de risque", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  const headers = await jeton(page);

  const ecritures = await (await page.request.get(`${API}/api/v1/gl/journal-entries`, { headers })).json() as Array<{ id: string; source: string; status: string }>;
  const facture = ecritures.find((e) => e.source === "ar_invoice" && e.status === "posted");
  expect(facture, "une écriture de facture client (parcours 10)").toBeTruthy();
  const refus = await page.request.post(`${API}/api/v1/gl/journal-entries/${facture!.id}/reverse`,
    { headers, data: { reverse_date: new Date().toISOString().slice(0, 10), reason: "Essai parcours 139" } });
  expect(refus.status()).toBe(422);
  const corps = await refus.json() as { code: string; error: string };
  expect(corps.code).toBe("QG040");
  expect(corps.error).toContain("une facture client");
  expect(corps.error).toContain("Annulez la pièce dans son module");

  const factures = await (await page.request.get(`${API}/api/v1/ar/invoices`, { headers })).json() as Array<{ customerId: string; status: string; total: number; amountPaid: number }>;
  const encours = await (await page.request.get(`${API}/api/v1/ar/credit-exposure`, { headers })).json() as Array<{ customer_id: string; outstanding: number }>;
  for (const ligne of encours.filter((e) => Number(e.outstanding) > 0)) {
    // La liste typée des factures est en camelCase (ArInvoiceView) ; l'encours est une vue, en snake_case.
    const emis = factures.filter((f) => f.customerId === ligne.customer_id && !["draft", "paid", "cancelled"].includes(f.status))
      .reduce((s, f) => s + Number(f.total) - Number(f.amountPaid), 0);
    expect(Number(ligne.outstanding), "encours au plus égal aux factures émises ouvertes").toBeLessThanOrEqual(emis + 0.01);
  }

  const audit = await page.request.get(`${API}/api/v1/ar/audit-trail?limit=50`, { headers });
  expect(audit.ok()).toBeTruthy();
  const lots = (await audit.json() as Array<{ batch_id: string }>).map((a) => a.batch_id);
  expect(lots.length, "piste d'audit clients non vide").toBeGreaterThan(0);
  expect(lots.every((b) => b.toUpperCase().startsWith("GLB-AR"))).toBe(true);

  const ecrire = (data: Record<string, number>) => page.request.put(`${API}/api/v1/ar/general-settings`, { headers, data });
  expect((await ecrire({ risk_watch_days: 5, risk_medium_days: 20, risk_high_days: 45 })).ok()).toBeTruthy();
  const desordre = await ecrire({ risk_watch_days: 5, risk_medium_days: 50, risk_high_days: 45 });
  expect(desordre.status(), "seuils dans le désordre refusés").toBe(422);
  const relu = await (await page.request.get(`${API}/api/v1/ar/general-settings`, { headers })).json() as Record<string, number>;
  expect([relu.risk_watch_days, relu.risk_medium_days, relu.risk_high_days]).toEqual([5, 20, 45]);
});

test("écrans : piste d'audit et âge moyen dans le contrôle, seuils relus dans les paramètres", async ({ page }) => {
  test.skip(!ids, "identifiants du compte de test absents");
  await page.goto("/receivables/control");
  await expect(page.getByRole("columnheader", { name: "Âge moyen" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("tab", { name: "Piste d'audit" }).click();
  const table = page.getByRole("table", { name: "Piste d'audit des lots clients" });
  await expect(table.getByRole("cell", { name: /^GLB-AR/ }).first()).toBeVisible();

  await page.goto("/receivables/settings");
  await expect(page.getByLabel(/Surveillance \(score 40\)/)).toHaveValue("5", { timeout: 30_000 });
  await expect(page.getByLabel(/Risque modéré/)).toHaveValue("20");
  await expect(page.getByLabel(/Risque élevé/)).toHaveValue("45");
  // Remise aux valeurs par défaut par l'écran : le bouton reste inactif tant que l'ordre n'est pas respecté.
  await page.getByLabel(/Risque modéré/).fill("60");
  await expect(page.getByRole("alert").filter({ hasText: "croissants" })).toBeVisible();
  await page.getByLabel(/Risque élevé/).fill("60");
  await page.getByLabel(/Risque modéré/).fill("30");
  await page.getByLabel(/Surveillance \(score 40\)/).fill("0");
  await page.getByRole("button", { name: "Enregistrer" }).first().click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Paramètres enregistrés" })).toBeVisible();
});
