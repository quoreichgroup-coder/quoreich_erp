import { test, expect, type Page } from "@playwright/test";
import { demandeObligatoire, pageApprobateur } from "./actions";
import { ligne } from "./champs";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * V660 : le fournisseur sans compte. Invitation par courriel, code, demande de prix chiffrée, commande confirmée avec une autre date,
 * facture déposée ; l'acheteur décide de chaque réponse. Faux serveur de courriel local : E2E_BOITE est l'adresse où lire le dernier message.
 * E2E_FILM=1 enregistre une vidéo légendée.
 */
const BOITE = process.env.E2E_BOITE;
const FILM = process.env.E2E_FILM === "1";
test.skip(!identifiants() || !identifiants("approbateur") || !BOITE, "boîte de courriel d'essai absente (E2E_BOITE)");
if (FILM) test.use({ viewport: { width: 1280, height: 800 }, video: { mode: "on", size: { width: 1280, height: 800 } }, launchOptions: { slowMo: 200 } });

const nom = `Imprimerie du Mouhoun ${RUN}`;
const adresse = `ventes-${RUN.toLowerCase()}@quoreich-e2e.invalid`;
const jour = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const jourFr = (n: number) => jour(n).split("-").reverse().join("/");

/** Dernier message reçu par ce fournisseur qui contient le motif. */
async function courriel(page: Page, motif: RegExp): Promise<string> {
  let trouve = "";
  await expect.poll(async () => { trouve = motif.exec(await (await page.request.get(`${BOITE}/dernier?a=${encodeURIComponent(adresse)}`)).text())?.[1] ?? ""; return trouve; }, { timeout: 30_000 }).not.toBe("");
  return trouve;
}
async function dire(page: Page, texte: string) {
  if (!FILM) return;
  await page.evaluate((t) => {
    const d = document.getElementById("legende-film") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "legende-film" }));
    d.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:99999;pointer-events:none;padding:14px 24px;background:#0b1f3a;color:#fff;font:600 20px Montserrat,sans-serif;text-align:center";
    d.textContent = t;
  }, texte);
  await page.waitForTimeout(3_000);
}

test("un fournisseur répond seul : prix, date de livraison, facture", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const toast = (texte: string) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

  obs.etape("portail ouvert dans les paramètres");
  await page.goto("/procurement/settings?tab=portal");
  await verifierSocieteE2E(page);
  const reglages = page.getByTestId("portal-settings");
  const ouvert = reglages.getByRole("switch", { name: "Ouvrir le portail" });
  await expect(ouvert).toBeVisible();
  if (await ouvert.getAttribute("aria-checked") === "false") await ouvert.click();
  await reglages.getByLabel("Adresse Internet du portail").fill(new URL(baseURL!).origin);
  await dire(page, "Une seule fois : l'acheteur ouvre le portail");
  await reglages.getByRole("button", { name: "Enregistrer" }).click();
  await expect(ouvert).toHaveAttribute("aria-checked", "true");
  await demandeObligatoire(page, false);

  obs.etape("fournisseur avec une adresse, demande de prix envoyée, fournisseur prévenu");
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  await d.getByLabel("Nom du fournisseur *").fill(nom);
  await d.locator("#sup-email").fill(adresse);
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/procurement/transactions?tab=rfq");
  await page.getByTestId("rfq-new").click();
  await d.getByLabel("Objet").fill(`Carnets de reçus ${RUN}`);
  await d.getByLabel("Désignation ligne 1").fill("Carnet de reçus numérotés");
  await d.getByLabel("Quantité ligne 1").fill("40");
  await d.getByRole("checkbox", { name: nom }).check();
  await d.getByTestId("rfq-create").click();
  const detail = page.getByTestId("rfq-detail");
  await detail.getByTestId("rfq-send").click();
  await expect(toast("Demande de prix envoyée")).toBeVisible();
  await dire(page, "Un clic prévient le fournisseur par courriel");
  await detail.getByTestId("rfq-notify").click();
  await expect(detail.getByTestId("rfq-notify")).toHaveText("Prévenu");
  const lien = await courriel(page, /(https?:\/\/\S+\/portail#[0-9a-f]{64})/);

  obs.etape("le fournisseur entre avec un code, sur son téléphone, et remet son prix");
  const chez = await browser.newContext({ locale: "fr-FR", viewport: FILM ? { width: 1280, height: 800 } : { width: 390, height: 844 }, ...(FILM ? { recordVideo: { dir: info.outputDir, size: { width: 1280, height: 800 } } } : {}) });
  const f = await chez.newPage();
  const obsF = surveiller(f);
  await f.goto(lien);
  await dire(f, "Chez le fournisseur : le lien demande un code reçu par courriel");
  await f.getByRole("button", { name: "Recevoir mon code" }).click();
  await f.getByLabel("Code à 6 chiffres").fill(await courriel(page, /\b(\d{6})\b(?![\s\S]*portail#)/));
  await f.getByRole("button", { name: "Entrer" }).click();
  await expect(f.getByText(nom)).toBeVisible();
  await f.getByRole("tab", { name: "Demandes de prix (1)" }).click();
  await f.getByTestId("portal-rfq-row").getByRole("button").click();
  await dire(f, "Il remet son prix lui-même");
  await f.getByLabel("Prix unitaire de Carnet de reçus numérotés").fill("2 500");
  await f.getByRole("button", { name: "Remettre mon offre" }).click();
  await expect(f.getByText("Offre remise. Vous pouvez la modifier")).toBeVisible();
  await f.screenshot({ path: info.outputPath("fournisseur-offre.png"), fullPage: true });

  obs.etape("l'offre est dans le comparatif ; commande créée et approuvée par un tiers");
  await page.reload();
  await expect(detail.getByTestId("rfq-supplier-row")).toContainText("remise sur le portail");
  await dire(page, "Chez l'acheteur : l'offre est déjà dans le comparatif");
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle commande", exact: true }).click();
  await d.getByLabel("Fournisseur", { exact: true }).selectOption({ label: nom });
  await d.getByLabel("Libellé ligne 1").fill("Carnet de reçus numérotés");
  await d.getByLabel("Quantité ligne 1").fill("40");
  await d.getByLabel("Prix unitaire ligne 1").fill("2500");
  await d.getByLabel("Livraison prévue").fill(jour(10));
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await ligne(page, nom).getByRole("button", { name: "Soumettre" }).click();
  await expect(ligne(page, nom)).toContainText("En approbation");
  const numero = /PO-\d{4}-\d+/.exec(await ligne(page, nom).innerText())![0];
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/procurement/transactions?tab=po");
  await ligne(pa, nom).getByRole("button", { name: "Approuver" }).click();
  await expect(ligne(pa, nom)).toContainText("Approuvée");
  await ctx.close();

  obs.etape("le fournisseur confirme avec une autre date et dépose sa facture");
  await f.goto(lien);
  await f.getByRole("tab", { name: "Commandes (1)" }).click();
  await f.getByRole("button", { name: new RegExp(numero) }).click();
  await f.getByLabel("Date de livraison promise").fill(jour(14));
  await f.getByLabel("Message pour l’acheteur (facultatif)").first().fill("Papier attendu lundi");
  await dire(f, "Il confirme la commande, avec une autre date");
  await f.getByRole("button", { name: "Confirmer la commande" }).click();
  await expect(f.getByTestId("portal-answer-confirmation")).toContainText("En attente");
  await f.getByRole("button", { name: "Déposer la facture" }).click();
  await f.getByLabel("N° de facture").fill(`FA-${RUN}`);
  await f.getByLabel("Montant hors taxe (XOF)").fill("100000");
  await f.getByLabel("Fichier (PDF, PNG ou JPEG)").setInputFiles({ name: "facture.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") });
  await dire(f, "Il dépose sa facture");
  await f.getByTestId("portal-invoice").getByRole("button", { name: "Déposer la facture" }).click();
  await expect(f.getByText("Facture déposée.")).toBeVisible();

  obs.etape("l'acheteur accepte la date, le comptable crée le brouillon");
  await page.goto("/procurement/transactions?tab=portal");
  await page.getByLabel("Chercher un fournisseur ou une pièce").fill(nom);
  await page.getByRole("button", { name: numero, exact: true }).click();
  const panneau = page.getByTestId("portal-decision");
  await expect(panneau).toContainText("Papier attendu lundi");
  await dire(page, "L'acheteur lit la réponse et décide");
  await panneau.getByRole("button", { name: "Accepter" }).click();
  await expect(panneau).toContainText("Acceptée");
  await panneau.getByRole("link", { name: "Voir la commande" }).click();
  await expect(page.getByRole("dialog", { name: /Bon de commande/ })).toContainText(`Confirmée par le fournisseur${jourFr(14)}`);
  await page.goto("/payables/transactions?tab=portal");
  await page.getByLabel("Chercher un fournisseur ou une pièce").fill(nom);
  await page.getByRole("button", { name: `FA-${RUN}` }).click();
  await panneau.getByRole("button", { name: "Créer le brouillon de facture" }).click();
  await panneau.getByRole("link", { name: "Voir la facture" }).click();
  await expect(d.last()).toContainText(`FA-${RUN}`);
  await expect(d.last()).toContainText("Pièces jointes (1)");
  await expect(page.getByRole("tab", { name: /^Factures \(/, includeHidden: true })).toHaveAttribute("aria-selected", "true");
  await dire(page, "La facture est en brouillon, le fichier joint. Rien n'est comptabilisé");
  await page.screenshot({ path: info.outputPath("facture-brouillon.png") });

  obs.etape("le fournisseur lit la réponse ; accès fermé depuis sa fiche");
  await f.goto(lien);
  await f.getByRole("tab", { name: /Commandes/ }).click();
  await f.getByRole("button", { name: new RegExp(numero) }).click();
  await expect(f.getByTestId("portal-answer-confirmation")).toContainText("Acceptée");
  await dire(f, "Le fournisseur voit la réponse de l'acheteur");
  await page.goto("/suppliers");
  await page.getByPlaceholder("Rechercher un fournisseur").or(page.getByLabel("Rechercher un fournisseur")).first().fill(nom);
  await page.getByRole("button", { name: nom, exact: true }).first().click();
  const acces = page.getByTestId("supplier-portal");
  await expect(acces).toContainText("Accès ouvert");
  await expect(acces).toContainText("Dernière visite");
  await acces.getByRole("button", { name: "Fermer l’accès" }).click();
  await acces.getByRole("button", { name: "Fermer maintenant" }).click();
  await expect(acces).toContainText("Accès fermé");
  await f.reload();
  await expect(f.getByText("Votre session est terminée. Demandez un nouveau code.")).toBeVisible();
  await f.getByRole("button", { name: "Recevoir mon code" }).click();
  await expect(f.getByText("Ce lien n’est plus valable.")).toBeVisible();

  await obs.joindre(info);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  expect(obsF.inattendus().filter((i) => !/401/.test(i.detail)), JSON.stringify(obsF.inattendus(), null, 1)).toEqual([]);
  await chez.close();
});
