import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * V656 : un dossier d'importation suivi d'un clic. La source est fausse et locale : l'API démarre avec
 * QERP_PURCHASING_TRACKING_RELAY_URL et E2E_SUIVI donne la même adresse au parcours. Jamais d'appel à une vraie compagnie.
 */
const SOURCE = process.env.E2E_SUIVI;
test.skip(!identifiants() || !SOURCE, "fausse source de suivi absente (E2E_SUIVI)");

test("suivi automatique : source raccordée, dossier suivi, transbordement, arrivée prévue, arrêt", async ({ page }) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const toast = (t: string) => page.locator("[data-sonner-toast]").filter({ hasText: t }).last();
  const bl = `CMDU${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase()}`;
  const jour = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const jourFr = (n: number) => jour(n).split("-").reverse().join("/");
  const mouvement = (event: string, status: string, code: string, n: number) => ({ event, status, location: { code }, vessel: { name: "CMA CGM TEMA" }, voyage: "01W", timestamp: `${jour(n)}T08:00:00+00:00` });
  const annoncer = (movements: object[]) => page.request.post(`${SOURCE}/essai`, { data: { reference: bl, movements } });

  obs.etape("source raccordée");
  await page.goto("/procurement/settings?tab=international");
  await verifierSocieteE2E(page);
  const shipsgo = page.getByTestId("tracking-source-shipsgo");
  await shipsgo.getByRole("button", { name: /^(Raccorder|Changer la clé)$/ }).click();
  await shipsgo.getByLabel("Clé d'accès (API)").fill("cle-d-essai");
  await shipsgo.getByRole("button", { name: "Enregistrer et activer" }).click();
  await expect(shipsgo.getByText("Raccordée", { exact: true })).toBeVisible();
  await page.reload();
  await expect(shipsgo.getByText("Raccordée", { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain("cle-d-essai");

  obs.etape("dossier ouvert avec son connaissement");
  await page.goto("/procurement/transactions?tab=imports");
  await page.getByRole("button", { name: "Dossier sans commande" }).click();
  const form = page.getByTestId("import-file-form");
  await expect(form.getByLabel("Fournisseur *").locator("option")).not.toHaveCount(1);
  await form.getByLabel("Fournisseur *").selectOption({ index: 1 });
  await form.getByLabel("Transport").selectOption("sea");
  await form.getByLabel("Connaissement / LTA").fill(bl);
  await page.getByTestId("import-file-create").click();
  const detail = page.getByTestId("import-file-detail");
  await expect(detail).toContainText(bl);
  await detail.getByRole("tab", { name: "Suivi", exact: true }).click();

  obs.etape("suivi demandé d'un clic");
  await annoncer([mouvement("DEPA", "ACT", "CNNGB", -20), mouvement("ARRV", "ACT", "MAPTM", -3), mouvement("ARRV", "EST", "CIABJ", 9)]);
  const bar = detail.getByTestId("auto-tracking");
  await bar.getByTestId("auto-tracking-start").click();
  await expect(bar.getByText("Suivi actif")).toBeVisible({ timeout: 30_000 });
  const ligne = (texte: string) => detail.getByTestId("timeline-row").filter({ hasText: texte });
  await expect(ligne("CNNGB")).toContainText("Départ");
  await expect(ligne("MAPTM")).toContainText("Transbordement");
  await expect(ligne("CIABJ")).toContainText(jourFr(9));
  await expect(detail.getByTestId("shipment-tracking")).toContainText(`ETA actuelle ${jourFr(9)}`);

  obs.etape("arrêt : les étapes reçues restent");
  await bar.getByTestId("auto-tracking-stop").click();
  await expect(toast("Suivi automatique arrêté")).toBeVisible();
  await expect(bar.getByTestId("auto-tracking-start")).toBeVisible();
  await expect(ligne("CNNGB")).toHaveCount(1);
  const inscriptions = await (await page.request.get(`${SOURCE}/essai`)).json();
  expect(inscriptions.filter((r: string) => r === bl), "un seul crédit").toHaveLength(1);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
