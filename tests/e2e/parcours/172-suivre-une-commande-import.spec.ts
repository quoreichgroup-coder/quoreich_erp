import { test, expect, type Page } from "@playwright/test";
import { creerFournisseur, demandeObligatoire, pageApprobateur } from "./actions";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * V656 : une commande à l'étranger suivie de bout en bout, comme l'acheteur la vit : commande, dossier ouvert à l'approbation, connaissement,
 * suivi d'un clic, transbordement et retard, arrivée. Fausse source locale (E2E_SUIVI), jamais une vraie compagnie.
 * E2E_FILM=1 enregistre une vidéo légendée par étape, à montrer.
 */
const SOURCE = process.env.E2E_SUIVI;
const FILM = process.env.E2E_FILM === "1";
test.skip(!identifiants() || !SOURCE, "fausse source de suivi absente (E2E_SUIVI)");
test.describe.configure({ mode: "serial" });
if (FILM) test.use({ viewport: { width: 1280, height: 800 }, video: { mode: "on", size: { width: 1280, height: 800 } }, launchOptions: { slowMo: 250 } });

const fournisseur = `Ningbo Pompes ${RUN}`;
const bl = `CMDUV${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase()}`; // « V » : le parcours 171 emploie déjà le même suffixe dans la même exécution
const jour = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const jourFr = (n: number) => jour(n).split("-").reverse().join("/");
const mouvement = (event: string, status: string, code: string, n: number) => ({ event, status, location: { code }, vessel: { name: "CMA CGM TEMA" }, voyage: "01W", timestamp: `${jour(n)}T08:00:00+00:00` });
const annoncer = (page: Page, movements: object[]) => page.request.post(`${SOURCE}/essai`, { data: { reference: bl, movements } });
let numero = "";
let derniereLecture = 0;

/** Bandeau de légende, seulement dans le film. */
async function dire(page: Page, texte: string) {
  if (!FILM) return;
  await page.evaluate((t) => {
    const d = document.getElementById("legende-film") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "legende-film" }));
    d.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;pointer-events:none;padding:14px 24px;background:#0b1f3a;color:#fff;font:600 20px Montserrat,sans-serif;text-align:center";
    d.textContent = t;
  }, texte);
  await page.waitForTimeout(3_000);
}

async function ouvrirSuivi(page: Page) {
  await page.goto("/procurement/transactions?tab=imports");
  await page.getByLabel(/Rechercher un dossier/).fill(numero);
  await page.getByText(numero, { exact: true }).first().click();
  const detail = page.getByTestId("import-file-detail");
  await detail.getByRole("tab", { name: "Suivi", exact: true }).click();
  return detail;
}
const ligne = (page: Page, texte: string) => page.getByTestId("import-file-detail").getByTestId("timeline-row").filter({ hasText: texte });

test("1. commande à l'étranger, dossier ouvert à l'approbation, suivi d'un clic", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  await page.goto("/procurement/settings?tab=international");
  await verifierSocieteE2E(page);
  const shipsgo = page.getByTestId("tracking-source-shipsgo");
  await dire(page, "Une seule fois : l'acheteur raccorde la source de suivi");
  await shipsgo.getByRole("button", { name: /^(Raccorder|Changer la clé)$/ }).click();
  await shipsgo.getByLabel("Clé d'accès (API)").fill("cle-d-essai");
  await shipsgo.getByRole("button", { name: "Enregistrer et activer" }).click();
  await expect(shipsgo.getByText("Raccordée", { exact: true })).toBeVisible();

  obs.etape("commande à un fournisseur étranger");
  await demandeObligatoire(page, false);
  await creerFournisseur(page, fournisseur);
  await page.goto("/procurement/transactions?tab=po");
  await dire(page, `Commande de 10 pompes au fournisseur chinois ${fournisseur}`);
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: fournisseur });
  await d.getByLabel("Date de commande").fill(jour(-35));
  await d.getByLabel("Livraison prévue").fill(jour(12));
  await d.getByLabel("Libellé ligne 1").fill("Pompe immergée 5 kW");
  await d.getByLabel("Quantité ligne 1").fill("10");
  await d.getByLabel("Prix unitaire ligne 1").fill("250000");
  await d.getByLabel("Nature de la commande").selectOption("import");
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();
  const commande = page.getByTestId("purchase-order-row").filter({ hasText: fournisseur });
  await commande.getByRole("button", { name: "Soumettre" }).click();
  await expect(commande).toContainText("En approbation");
  await dire(page, "Une autre personne approuve la commande");
  const tiers = await pageApprobateur(browser, baseURL);
  await tiers.page.goto("/procurement/transactions?tab=po");
  const chezLui = tiers.page.getByTestId("purchase-order-row").filter({ hasText: fournisseur });
  await chezLui.getByRole("button", { name: "Approuver" }).click();
  await expect(chezLui).toContainText("Approuvée");
  await tiers.ctx.close();

  obs.etape("dossier ouvert tout seul");
  await page.goto("/procurement/transactions?tab=imports");
  await page.getByLabel(/Rechercher un dossier/).fill(fournisseur);
  await dire(page, "À l'approbation, le dossier d'importation s'est ouvert tout seul");
  await page.getByText(fournisseur).first().click();
  const detail = page.getByTestId("import-file-detail");
  numero = (await detail.getByRole("heading").first().innerText()).match(/[A-Z0-9]+(?:-[A-Z0-9]+)+/)?.[0] ?? "";
  expect(numero).not.toBe("");
  await page.screenshot({ path: info.outputPath("1-dossier-ouvert.png") });

  obs.etape("connaissement, puis suivi");
  await detail.getByRole("tab", { name: "Suivi", exact: true }).click();
  const bar = detail.getByTestId("auto-tracking");
  await expect(bar.getByTestId("auto-tracking-start")).toBeDisabled();
  await dire(page, "La compagnie maritime a donné le connaissement : on le saisit ici");
  await bar.getByLabel("Connaissement / LTA").fill(bl);
  await bar.getByRole("button", { name: "Enregistrer les numéros" }).click();
  await expect(bar.getByTestId("auto-tracking-start")).toBeEnabled();
  await annoncer(page, [mouvement("DEPA", "ACT", "CNNGB", -20), mouvement("ARRV", "EST", "CIABJ", 12)]);
  await dire(page, "Un clic suffit : QERP interroge la source");
  await bar.getByTestId("auto-tracking-start").click();
  await expect(bar.getByText("Suivi actif")).toBeVisible({ timeout: 30_000 });
  derniereLecture = Date.now();
  await expect(ligne(page, "CNNGB")).toContainText("Départ");
  await expect(detail.getByTestId("shipment-tracking")).toContainText(`ETA actuelle ${jourFr(12)}`);
  await detail.getByTestId("shipment-tracking").scrollIntoViewIfNeeded();
  await dire(page, "Départ de Ningbo et arrivée prévue à Abidjan : remplis sans saisie");
  await page.screenshot({ path: info.outputPath("2-suivi-actif.png") });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test.describe("après le départ", () => {
  // QERP attend une minute entre deux lectures demandées à la main.
  test.beforeEach(async () => { await new Promise((ok) => setTimeout(ok, Math.max(0, derniereLecture + 62_000 - Date.now()))); });

  test("2. transbordement et retard", async ({ page }, info) => {
    test.setTimeout(180_000);
    const obs = surveiller(page);
    await ouvrirSuivi(page);
    await dire(page, "Quelques jours plus tard : le navire a fait escale à Tanger et prend du retard");
    await annoncer(page, [mouvement("DEPA", "ACT", "CNNGB", -20), mouvement("ARRV", "ACT", "MAPTM", -3), mouvement("DEPA", "ACT", "MAPTM", -1), mouvement("ARRV", "EST", "CIABJ", 16)]);
    await page.getByTestId("auto-tracking-refresh").click();
    await expect(ligne(page, "Transbordement")).toContainText("MAPTM");
    derniereLecture = Date.now();
    await expect(page.getByTestId("shipment-tracking")).toContainText(`ETA actuelle ${jourFr(16)}`);
    await dire(page, "L'escale est un transbordement, pas une arrivée. La nouvelle date est en place");
    await page.screenshot({ path: info.outputPath("3-transbordement-et-retard.png") });
    await page.goto("/procurement/transactions?tab=imports");
    await page.getByLabel(/Rechercher un dossier/).fill(numero);
    const rangee = page.getByTestId("import-files").getByRole("row").filter({ hasText: numero });
    await expect(rangee).toContainText("Retardé · +4 j");
    await rangee.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, 250);
    await dire(page, "Dans la liste, le dossier signale le retard");
    await page.screenshot({ path: info.outputPath("4-liste-en-retard.png") });
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });

  test("3. arrivée au port et sortie du terminal", async ({ page }, info) => {
    test.setTimeout(180_000);
    const obs = surveiller(page);
    const detail = await ouvrirSuivi(page);
    await dire(page, "Le navire est arrivé à Abidjan et le conteneur est sorti du terminal");
    await annoncer(page, [mouvement("DEPA", "ACT", "CNNGB", -20), mouvement("ARRV", "ACT", "MAPTM", -3), mouvement("DEPA", "ACT", "MAPTM", -2), mouvement("ARRV", "ACT", "CIABJ", -1), mouvement("GTOT", "ACT", "CIABJ", 0)]);
    await page.getByTestId("auto-tracking-refresh").click();
    await expect(ligne(page, "CIABJ").first()).toBeVisible();
    await expect(detail.getByTestId("auto-tracking").getByText("Voyage terminé")).toBeVisible();
    await dire(page, "Le suivi se termine tout seul : plus aucun appel, plus aucun coût");
    await page.screenshot({ path: info.outputPath("5-arrive.png") });
    await detail.getByRole("tab", { name: "Résumé", exact: true }).click();
    await dire(page, "Le dossier a avancé : il reste à réceptionner et à répartir les frais");
    await page.screenshot({ path: info.outputPath("6-resume.png") });
    const inscriptions = await (await page.request.get(`${SOURCE}/essai`)).json();
    expect(inscriptions.filter((r: string) => r === bl), "un seul crédit pour tout le voyage").toHaveLength(1);
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });
});
