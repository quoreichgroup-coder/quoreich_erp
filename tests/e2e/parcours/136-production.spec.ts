import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { dernierToast, identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";
import { filtrer } from "../sur-site/arrets-outils";

/*
 * Production (V271–V389, audit 49) : données de base jusqu'à la version productive approuvée par un tiers, puis ordre
 * de fabrication du lancement à la clôture, en-cours compris. Les chiffres sont ceux du scénario SQL
 * scripts/schema/tests/production-orders.sql : base 3, 7 composants à 50, 10 min + 2 min par base, poste à 6 000 de
 * l'heure, ordre de 6. Coût prévu 14 × 50 + 14 / 60 × 6 000 = 2 100 ; coût réel 500 − 100 + 1 500 = 1 900.
 * Puis VS-06 (V383) : une prévision publiée au programme directeur devient deux ordres (un à un, puis en groupe).
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
test.describe.configure({ mode: "serial" });

/** Rôle standard (V556) : approuve, fabrique et clôture, sans accès aux paramètres. */
const ROLE = "Responsable de production";
const produit = `Produit fini ${RUN}`, composant = `Composant ${RUN}`, site = `Usine ${RUN}`, depot = `PP-${RUN}`;
const poste = `LG${RUN}`.slice(0, 20);
const LARGEUR = 390;

async function choisir(select: Locator, texte: string) {
  const option = select.locator("option", { hasText: texte });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value"))!);
}

const onglet = (page: Page, nom: string) => page.getByTestId("production-order-sections").getByRole("tab", { name: new RegExp(`^${nom}`) }).click();

/** Montant de l'onglet Coûts (les espaces des montants français sont insécables). */
async function cout(page: Page, libelle: string, valeur: string | RegExp) {
  await onglet(page, "Coûts");
  await expect(page.locator("dl > div").filter({ has: page.getByText(libelle, { exact: true }) }).locator("dd")).toHaveText(valeur);
}

/** Action de la fiche : le bouton s'il est à vue, sinon le menu « Plus d'actions ». */
async function agir(page: Page, nom: string) {
  const barre = page.getByTestId("production-order-actions");
  await expect(barre).toBeVisible();
  const direct = barre.getByRole("button", { name: nom, exact: true });
  if (await direct.isVisible()) { await direct.click(); return; }
  await barre.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: nom, exact: true }).click();
}

/** Remplit et envoie le panneau ou la fenêtre ouverte, puis attend sa fermeture. */
async function valider(page: Page, bouton: string, remplir?: (d: Locator) => Promise<void>) {
  const d = page.getByRole("dialog");
  await expect(d).toBeVisible();
  await remplir?.(d);
  await d.getByRole("button", { name: bouton, exact: true }).click();
  await expect(d).toBeHidden();
}

/** Crée un ordre dans le dépôt d'essai et attend sa fiche. */
async function creerOrdre(page: Page, quantite: string) {
  await page.getByRole("button", { name: "Nouvel ordre" }).click();
  await choisir(page.getByRole("combobox", { name: "Version de fabrication", exact: true }), produit);
  await page.locator("#production-order-quantity").fill(quantite);
  await choisir(page.getByRole("combobox", { name: "Dépôt de sortie", exact: true }), depot);
  await choisir(page.getByRole("combobox", { name: "Dépôt d'entrée", exact: true }), depot);
  await page.getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const fiche = page.getByTestId("production-order-panel");
  await expect(fiche).toBeVisible();
  return fiche;
}

async function activerModules(page: Page) {
  for (const module of ["Gestion des stocks", "Maintenance", "Production"]) {
    await page.goto("/admin/modules");
    const activer = page.getByRole("button", { name: new RegExp(`^Activer ${module}`) });
    const desactiver = page.getByRole("button", { name: new RegExp(`^Désactiver ${module}`) });
    await expect(activer.or(desactiver)).toBeEnabled();
    if (await desactiver.isVisible()) continue;
    await activer.click();
    const dialogue = page.getByRole("dialog");
    await dialogue.getByRole("button", { name: /Confirmer/ }).click();
    await expect(dialogue).toHaveCount(0);
  }
}

async function creerArticle(page: Page, nom: string, mode: "purchased" | "manufactured") {
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Libellé").fill(nom);
  const unite = d.getByLabel("Unité", { exact: true });
  await expect(unite.locator("option")).not.toHaveCount(1);
  await unite.selectOption({ index: 1 });
  await d.getByLabel("Mode d’approvisionnement").selectOption(mode);
  // Suivi par lot (VS-09) : il ne se change qu'avec un stock nul, donc dès la création.
  await d.locator("#catalogue-item-tracking_mode").selectOption("batch");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
}

/** Soumission par le préparateur, qui ne peut pas approuver, puis approbation par le second membre. */
async function soumettreEtApprouver(page: Page, tiers: Page, preparation: string, validation: string) {
  await page.goto(`/production/master-data?tab=${preparation}`);
  const ligne = page.getByRole("row").filter({ hasText: produit });
  await ligne.getByRole("button", { name: "Validation", exact: true }).click();
  let d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Soumettre", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(ligne).toContainText("Soumise");
  await ligne.getByRole("button", { name: "Validation", exact: true }).click();
  await expect(d).toContainText("Soumise");
  await expect(d.locator("button:enabled", { hasText: "Approuver" }), "le préparateur n'approuve pas").toHaveCount(0);
  await d.getByRole("button", { name: "Fermer", exact: true }).first().click();

  await tiers.goto(`/production/transactions?tab=${validation}`);
  await tiers.getByRole("row").filter({ hasText: produit }).getByRole("button", { name: "Validation", exact: true }).click();
  d = tiers.getByRole("dialog");
  await d.getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(d).toBeHidden();
  await page.goto(`/production/master-data?tab=${preparation}`);
  await expect(ligne).toContainText("Approuvée");
}

test("production : des articles à la version productive approuvée par un tiers", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);

  obs.etape("modules et rôle d'approbateur");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await activerModules(page);
  await assurerRoleApprobateur(browser, baseURL, page, ROLE);

  obs.etape("dépôt, produit fabriqué, composant acheté sans stock ni coût");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code").fill(depot);
  await d.getByLabel("Libellé").fill(`Dépôt ${depot}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await creerArticle(page, produit, "manufactured");
  await creerArticle(page, composant, "purchased");
  obs.etape("site, poste valorisé et rattachement");
  await page.goto("/production/master-data?tab=sites");
  await page.getByLabel("Nom du site").fill(site);
  await page.getByRole("button", { name: "Créer le site" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: site })).toBeVisible();
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(poste);
  await d.getByLabel("Nom *").fill(`Ligne ${RUN}`);
  await d.getByLabel("Taux horaire (XOF)").fill("6000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/production/master-data?tab=resources");
  await choisir(page.getByRole("combobox", { name: "Poste Maintenance", exact: true }), poste);
  await choisir(page.getByRole("combobox", { name: "Site", exact: true }), site);
  await page.getByRole("button", { name: "Rattacher le poste" }).click();
  await filtrer(page, "prod-resources", "code", poste);
  await expect(page.getByRole("row").filter({ hasText: poste })).toContainText("Source validée pour la préparation des gammes");

  const { ctx, page: tiers } = await pageApprobateur(browser, baseURL);
  const obsTiers = surveiller(tiers);
  try {
    obs.etape("nomenclature : base 3, 7 composants");
    await page.goto("/production/master-data?tab=boms");
    await page.getByRole("button", { name: "Nouvelle nomenclature" }).click();
    const nomenclature = page.locator("form").filter({ has: page.getByRole("heading", { name: "Nouvelle nomenclature" }) });
    await choisir(nomenclature.getByRole("combobox", { name: "Site", exact: true }), site);
    await choisir(nomenclature.getByRole("combobox", { name: "Produit", exact: true }), produit);
    await nomenclature.getByLabel(/^Quantité de base/).fill("3");
    await choisir(nomenclature.getByRole("combobox", { name: "Composant 1", exact: true }), composant);
    await nomenclature.getByLabel(/^Quantité ·/).fill("7");
    await nomenclature.getByRole("button", { name: "Enregistrer le brouillon" }).click();
    await expect(page.getByText(/^Nomenclature .+ créée\.$/)).toBeVisible();
    await soumettreEtApprouver(page, tiers, "boms", "reviews");

    obs.etape("gamme : 10 min de préparation et 2 min par base");
    await page.goto("/production/master-data?tab=routings");
    await page.getByRole("button", { name: "Nouvelle gamme" }).click();
    await choisir(page.getByRole("combobox", { name: "Nomenclature source approuvée", exact: true }), produit);
    await expect(page.getByLabel("Nom de la gamme")).toHaveValue(`Fabrication de ${produit}`);
    await page.getByLabel("Description de l’opération").fill("Assemblage");
    await choisir(page.getByRole("combobox", { name: "Poste de production validé", exact: true }), poste);
    await page.getByLabel("Préparation fixe (minutes)").fill("10");
    await page.getByLabel("Exécution pour la quantité de base (minutes)").fill("2");
    await page.getByRole("button", { name: "Enregistrer le brouillon" }).click();
    await expect(page.getByText(/^Gamme .+ créée en brouillon\.$/)).toBeVisible();
    await soumettreEtApprouver(page, tiers, "routings", "routing-reviews");

    obs.etape("version productive");
    await page.goto("/production/master-data?tab=versions");
    await page.getByRole("button", { name: "Nouvelle version productive" }).click();
    await choisir(page.getByRole("combobox", { name: "Nomenclature approuvée", exact: true }), produit);
    await expect(page.getByLabel("Gamme approuvée"), "seule gamme compatible proposée").not.toHaveValue("");
    await page.getByRole("button", { name: "Enregistrer le brouillon" }).click();
    await expect(page.getByText(/enregistrée · Brouillon$/)).toBeVisible();
    await soumettreEtApprouver(page, tiers, "versions", "version-reviews");
    expect(obsTiers.inattendus(), JSON.stringify(obsTiers.inattendus(), null, 2)).toEqual([]);
  } finally {
    await ctx.close();
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

async function entrerLeComposant(page: Page) {
  // Deux entrées : deux lots automatiques (60 + 40), pour choisir un lot autre que le FEFO.
  for (const quantite of ["60", "40"]) {
    await page.goto("/inventory/transactions");
    await page.getByRole("button", { name: "Ajustement de stock" }).click();
    const d = page.getByRole("dialog");
    await choisir(d.getByLabel("Article"), composant);
    await choisir(d.getByLabel("Dépôt"), depot);
    await d.getByLabel("Quantité (±)").fill(quantite);
    await d.getByLabel("Coût unitaire (excédent)").fill("50");
    await d.getByLabel("Motif (obligatoire)").fill(`Stock initial ${RUN}`);
    await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
    await expect(d).toBeHidden();
  }
}

/** Réglage du composant sans coût moyen (V554) : avertir par défaut. */
async function composantSansCout(page: Page, valeur: "warning" | "block") {
  await page.goto("/production/settings?tab=rules");
  const niveau = page.getByLabel("Composant sans coût moyen au lancement");
  await expect(niveau).toBeVisible();
  if ((await niveau.inputValue()) === valeur) return;
  await niveau.selectOption(valeur);
  await page.getByLabel("Motif du changement").fill("Essai du coût manquant");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByText("Paramètre enregistré.")).toBeVisible();
}

/** L'en-cours du mois en cours se comptabilise avant sa fin seulement si la société accepte les dates futures (V552). */
async function datesFutures(page: Page, active: boolean) {
  await page.goto("/production/settings?tab=rules");
  const reglage = page.getByRole("switch", { name: /Accepter les dates futures/ });
  await expect(reglage).toBeVisible();
  if ((await reglage.getAttribute("aria-checked")) === String(active)) return;
  await reglage.click();
  await page.getByLabel("Motif du changement").fill(active ? "Essai de l'en-cours avant la fin du mois" : "Fin de l'essai");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByText("Paramètre enregistré.")).toBeVisible();
}

test("production : ordre lancé, consommé, confirmé, en-cours, entré en stock et clôturé au coût réel", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);

  obs.etape("dates futures acceptées pour cet essai");
  await datesFutures(page, true);

  obs.etape("ordre de 6 créé puis lancé au coût prévu");
  await page.goto("/production/transactions?tab=orders");
  await verifierSocieteE2E(page);
  await creerOrdre(page, "6");
  const ligne = page.getByRole("table", { name: "Ordres de fabrication" }).getByRole("row").filter({ hasText: produit });
  await expect(ligne).toContainText("Créé");
  await expect(ligne).toContainText(/OF-/);

  obs.etape("composant sans coût moyen : signalé, et refusé si la société le demande");
  const manque = page.getByRole("status").filter({ hasText: "Coût moyen absent" });
  const ouvrir = async () => {
    await page.goto("/production/transactions?tab=orders");
    await ligne.getByRole("link", { name: /^OF-/ }).click();
    await expect(page.getByRole("button", { name: "Lancer", exact: true })).toBeVisible();
  };
  await expect(manque).toContainText(composant);
  try {
    await composantSansCout(page, "block");
    await ouvrir();
    obs.refusAttendu(/Coût moyen absent/);
    await page.getByRole("button", { name: "Lancer", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Coût moyen absent" })).toBeVisible();
  } finally {
    await composantSansCout(page, "warning");
  }

  obs.etape("composant entré en stock avec son prix : l'avertissement disparaît, l'ordre se lance");
  await entrerLeComposant(page);
  await ouvrir();
  await expect(manque).toHaveCount(0);
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  await expect(ligne).toContainText("Lancé");
  await cout(page, "Coût prévu", /^2\s100$/);
  await cout(page, "Coût prévu unitaire", "350");

  obs.etape("sortie au-delà du stock refusée");
  obs.refusAttendu(/QG015/);
  const composants = page.getByRole("table", { name: "Composants" }).getByRole("row").filter({ hasText: composant });
  await onglet(page, "Composants");
  await expect(composants.getByRole("cell").nth(1), "14 composants prévus").toHaveText(/14\s/);
  await agir(page, "Sortir des composants");
  const d = page.getByRole("dialog");
  const quantite = d.getByLabel(/^Quantité à mouvementer/);
  await expect(quantite, "le reste à sortir est proposé").toHaveValue("14");
  await quantite.fill("1000");
  await d.getByRole("button", { name: "Sortir", exact: true }).click();
  await expect(d.getByRole("alert").filter({ hasText: /stock/i }), "le refus reste dans le panneau").toBeVisible();

  obs.etape("10 sortis, 2 retournés");
  await valider(page, "Sortir", async () => { await quantite.fill("10"); });
  await cout(page, "Composants sortis", "500");
  await agir(page, "Retourner des composants");
  await valider(page, "Retourner", async (x) => { await x.getByLabel(/^Quantité à mouvementer/).fill("2"); });
  await cout(page, "Composants retournés", "100");
  await onglet(page, "Composants");
  await expect(composants.getByRole("cell").nth(4), "disponible au dépôt").toHaveText(/92$/);

  obs.etape("confirmation de 15 minutes, contre-passée puis ressaisie");
  // Heures de la veille (V557) : elles calculent les minutes, une pause de 5 minutes est retirée à la main.
  const veille = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const confirmer = async () => {
    await agir(page, "Confirmer une opération");
    await valider(page, "Confirmer", async (x) => {
      await expect(x.getByLabel("Quantité bonne", { exact: true }), "tout le reste est proposé").toHaveValue("6");
      await expect(x.getByLabel("Confirmation finale")).toBeChecked();
      await x.getByLabel(/^Saisir les heures/).check();
      await x.getByLabel("Début du travail").fill(`${veille}T08:00`);
      await x.getByLabel("Fin du travail").fill(`${veille}T08:20`);
      await expect(x.getByLabel("Minutes", { exact: true })).toHaveValue("20");
      await x.getByLabel("Minutes", { exact: true }).fill("15");
    });
    await cout(page, "Activité", /^1\s500$/);
  };
  await confirmer();
  await onglet(page, "Opérations");
  await expect(page.getByRole("table", { name: "Confirmations" }), "heures du site, telles que saisies").toContainText(/08:00 – 08:20/);
  await page.getByRole("button", { name: "Contre-passer", exact: true }).click();
  await valider(page, "Contre-passer", async (x) => { await x.getByLabel("Motif").fill("Mauvais temps saisi"); });
  await cout(page, "Activité", "0");
  await confirmer();

  obs.etape("en-cours du jour : 500 − 100 + 1 500 = 1 900");
  const fiche = page.url();
  await page.getByRole("tab", { name: "Comptabilisation", exact: true }).click();
  await page.locator("#production-wip-month").fill(new Date().toISOString().slice(0, 7));
  const enCours = page.getByRole("table", { name: "En-cours de fabrication en fin de période" }).getByRole("row").filter({ hasText: produit });
  await expect(enCours.getByRole("cell").last()).toHaveText(/(^|\D)1\s900$/);
  // Un essai précédent interrompu a pu laisser le calcul du mois actif : il est annulé d'abord.
  const comptabiliser = page.getByRole("button", { name: "Comptabiliser l'en-cours" });
  const annulerCalcul = async (motif: string) => {
    await page.getByRole("button", { name: /^Annuler l'en-cours du/ }).first().click();
    await page.getByLabel("Motif de l'annulation").fill(motif);
    await page.getByRole("button", { name: "Annuler l'en-cours", exact: true }).click();
  };
  if (await comptabiliser.isDisabled()) await annulerCalcul("Essai précédent interrompu");
  await comptabiliser.click();
  await expect(page.getByText(/déjà comptabilisé pour ce mois/)).toBeVisible();
  const calcul = page.getByRole("table", { name: "Comptabilisations" }).getByRole("row").filter({ hasText: /OD-.*OD-/ }).first();
  await expect(calcul).toBeVisible();

  obs.etape("entrée de 6 produits au coût prévu");
  await page.goto(fiche);
  const entrer = async () => {
    await agir(page, "Entrer en stock");
    await valider(page, "Entrer en stock", async (x) => { await expect(x.locator("#production-receive-quantity")).toHaveValue("6"); });
    await cout(page, "Entré", /^2\s100$/);
  };
  await entrer();

  obs.etape("entrée annulée avec motif, puis refaite");
  await onglet(page, "Mouvements");
  await page.getByRole("button", { name: "Annuler l'entrée", exact: true }).click();
  await valider(page, "Annuler l'entrée", async (x) => { await x.getByLabel("Motif").fill("Mauvais dépôt"); });
  await cout(page, "Entré", "0");
  await entrer();
  await onglet(page, "Mouvements");
  await expect(page.getByRole("table", { name: "Mouvements de stock" }).getByRole("row"), "sortie, retour, entrée, annulation, entrée").toHaveCount(6);

  obs.etape("en-cours à refaire après cette entrée, annulé avec motif");
  await page.goto("/production/transactions?tab=wip");
  await expect(calcul).toContainText("À refaire");
  await annulerCalcul("Produit entré après le calcul");
  await expect(calcul).toContainText(/Annulé par .* · Produit entré après le calcul/);

  obs.etape("fin technique puis clôture : coût réel 1 900, écart −200");
  await page.goto(fiche);
  await agir(page, "Fin technique");
  await expect(ligne).toContainText("Terminé");
  await agir(page, "Annuler la fin technique");
  await valider(page, "Annuler la fin technique", async (x) => { await x.getByLabel("Motif").fill("Terminé trop tôt"); });
  await expect(ligne).toContainText("Lancé");
  await agir(page, "Fin technique");
  await expect(ligne).toContainText("Terminé");
  await agir(page, "Clôturer");
  await valider(page, "Clôturer");
  await expect(ligne).toContainText("Clôturé");
  await cout(page, "Coût réel", /^1\s900$/);
  await cout(page, "Écart", /^[-−]200$/);

  obs.etape("mouvements comptabilisés dans les stocks");
  await page.goto("/inventory/transactions");
  const mouvements = page.getByTestId("stock-movement-row").filter({ hasText: produit });
  await expect(mouvements.first()).toContainText(/OD-\d{4}-\d{6}/);

  obs.etape("réglage par défaut rétabli");
  await datesFutures(page, false);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : besoin du programme directeur converti en ordres, un à un puis en groupe (VS-06)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);

  obs.etape("codes du site et du produit");
  await page.goto("/production/master-data?tab=sites");
  await verifierSocieteE2E(page);
  const codeSite = ((await page.getByRole("listitem").filter({ hasText: site }).textContent()) ?? "").split(" · ")[0].trim();
  await page.goto("/production/transactions?tab=orders");
  await page.getByRole("button", { name: "Nouvel ordre" }).click();
  const option = page.getByRole("combobox", { name: "Version de fabrication", exact: true }).locator("option", { hasText: produit });
  // Libellé de l'option : « version · code produit libellé · site ».
  const codeProduit = ((await option.textContent()) ?? "").split(" · ")[1].replace(produit, "").trim();
  expect(codeSite, "code du site").not.toBe("");
  expect(codeProduit, "code du produit").not.toBe("");

  obs.etape("prévision de 10 enregistrée et publiée au programme directeur");
  const besoin = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await page.goto("/production/transactions?tab=forecast-preview");
  await page.getByLabel("Fichier de prévisions").setInputFiles({ name: `pdp-${RUN}.csv`, mimeType: "text/csv",
    buffer: Buffer.from(`source_ref;site_code;item_code;need_date;quantity\r\nPDP-${RUN};${codeSite};${codeProduit};${besoin};10\r\n`) });
  await page.getByRole("button", { name: "Enregistrer une version" }).click();
  await page.getByRole("table", { name: "Prévisions par date, site et produit" }).getByRole("row").filter({ hasText: codeProduit })
    .getByRole("button", { name: "Rapprocher les commandes" }).click();
  await page.getByRole("button", { name: "Simuler le besoin" }).click();
  await page.getByRole("button", { name: "Enregistrer dans le programme directeur" }).click();
  await expect(page.getByText(/^Besoin enregistré · version \d+$/)).toBeVisible();

  obs.etape("conversion d'un besoin (CO40) : 4 sur 10, puis refus au-delà du reste");
  await page.goto("/production/transactions?tab=conversion");
  await choisir(page.getByRole("combobox", { name: "Dépôt de sortie", exact: true }), depot);
  await choisir(page.getByRole("combobox", { name: "Dépôt d'entrée", exact: true }), depot);
  const table = page.getByRole("table", { name: "Besoins du programme directeur" });
  const ligne = table.getByRole("row").filter({ hasText: produit }).filter({ hasText: besoin.split("-").reverse().join("/") });
  const quantite = ligne.getByLabel(`Quantité à convertir pour ${codeProduit}`);
  await expect(quantite, "quantité brute proposée").toHaveValue("10");
  await expect(ligne.getByLabel(`Version pour ${codeProduit}`), "seule version valide choisie").not.toHaveValue("");
  await quantite.fill("4");
  await ligne.getByRole("button", { name: "Convertir", exact: true }).click();
  await expect(ligne).toContainText(/OF-\d{4}-\d+/);
  await expect(quantite).toHaveValue("6");
  obs.refusAttendu(/reste à convertir/);
  await quantite.fill("7");
  await ligne.getByRole("button", { name: "Convertir", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "reste à convertir" })).toBeVisible();

  obs.etape("conversion groupée (CO41) du reste : le besoin quitte la liste à convertir");
  await quantite.fill("6");
  await ligne.getByLabel(`Sélectionner ${codeProduit}`).check();
  await page.getByRole("button", { name: /Convertir la sélection/ }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "converti" })).toBeVisible();
  await expect(ligne).toHaveCount(0);
  await page.getByLabel("Reste à convertir seulement").uncheck();
  await expect(ligne).toContainText(/OF-\d{4}-\d+, OF-\d{4}-\d+/);

  obs.etape("les deux ordres créés, au statut Créé");
  await page.goto("/production/transactions?tab=orders");
  const ordres = page.getByRole("table", { name: "Ordres de fabrication" }).getByRole("row").filter({ hasText: produit }).filter({ hasText: "Créé" });
  await expect(ordres, "un ordre de 4 et un de 6, rattachés au besoin").toHaveCount(2);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

async function controleDisponibilite(page: Page, valeur: "Arrêté" | "Avertir" | "Bloquer") {
  await page.goto("/inventory/settings?tab=traitement");
  const champ = page.locator("#inventory-availability-check");
  await expect(champ).toBeEnabled();
  await champ.selectOption({ label: valeur });
  const enregistrer = page.getByRole("button", { name: "Enregistrer le traitement" });
  if (await enregistrer.isEnabled()) {
    // Le bouton se grise dès l'envoi : seule la réponse prouve que le réglage est enregistré.
    const reponse = page.waitForResponse((r) => /inventory[/_]settings/.test(r.url()) && !["GET", "OPTIONS"].includes(r.request().method()));
    await enregistrer.click();
    expect((await reponse).ok()).toBe(true);
    await expect(enregistrer).toBeDisabled();
  }
  await expect(champ).toHaveValue({ Arrêté: "off", Avertir: "warn", Bloquer: "block" }[valeur]);
}

test("production : lancement contrôlé par la disponibilité des Stocks et composants réservés (VS-07)", async ({ page }) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  // Le réglage est partagé par la société de test : on le remet toujours à « Arrêté ».
  const reglages = await page.context().newPage();
  try {
    obs.etape("ordre trop grand pour le stock libre");
    await page.goto("/production/transactions?tab=orders");
    await verifierSocieteE2E(page);
    await creerOrdre(page, "100000");
    const lignes = page.getByRole("table", { name: "Ordres de fabrication" }).getByRole("row").filter({ hasText: produit });
    await expect(page.getByRole("button", { name: "Lancer", exact: true })).toBeVisible();

    obs.etape("Stocks en « bloquer » : lancement refusé, l'ordre reste créé");
    await controleDisponibilite(reglages, "Bloquer");
    obs.refusAttendu(/QG057|Stock disponible insuffisant/);
    await page.getByRole("button", { name: "Lancer", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Stock disponible insuffisant" })).toBeVisible();
    await expect(lignes.filter({ hasText: "Lancé" })).toHaveCount(0);

    obs.etape("Stocks en « avertir » : lancement accepté, alerte rattachée à l'ordre");
    await controleDisponibilite(reglages, "Avertir");
    await page.getByRole("button", { name: "Lancer", exact: true }).click();
    await expect(lignes.filter({ hasText: "Lancé" })).toHaveCount(1);
    await reglages.goto("/inventory/transactions?tab=reservations");
    await expect(reglages.getByRole("table", { name: "Alertes de disponibilité" }).getByRole("row")
      .filter({ hasText: "Ordre de fabrication" }).filter({ hasText: /OF-/ }).first()).toBeVisible();

    obs.etape("ordre annulé : la réservation tombe");
    await agir(page, "Annuler l'ordre");
    await valider(page, "Annuler l'ordre", async (x) => { await x.getByLabel("Motif").fill("Essai de disponibilité"); });
    await expect(lignes.filter({ hasText: "Lancé" })).toHaveCount(0);
  } finally {
    await controleDisponibilite(reglages, "Arrêté");
    await reglages.close();
  }
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : lot choisi à la sortie, lot saisi à l'entrée, généalogie du lot (VS-09)", async ({ page }) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const lotProduit = `PF-${RUN}`.slice(0, 40);

  obs.etape("ordre de 1 lancé");
  await page.goto("/production/transactions?tab=orders");
  await verifierSocieteE2E(page);
  await creerOrdre(page, "1");
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  const lance = page.getByRole("table", { name: "Ordres de fabrication" }).getByRole("row").filter({ hasText: produit }).filter({ hasText: "Lancé" });
  await expect(lance).toHaveCount(1);
  const numero = (await lance.textContent())?.match(/OF-\d{4}-\d+/)?.[0] ?? "";
  expect(numero).toMatch(/^OF-/);

  obs.etape("sortie de 3 dans le second lot en stock (le FEFO aurait pris le premier)");
  await agir(page, "Sortir des composants");
  let second = "";
  await valider(page, "Sortir", async (d) => {
    const lot = d.getByLabel(/^Lot pour /);
    await expect(lot.locator("option")).toHaveCount(3);
    second = (await lot.locator("option").nth(2).textContent())?.split(" · ")[0] ?? "";
    await lot.selectOption({ index: 2 });
    await d.getByLabel(/^Quantité à mouvementer/).fill("3");
  });

  obs.etape("entrée de 1 dans le lot saisi");
  await agir(page, "Entrer en stock");
  await valider(page, "Entrer en stock", async (d) => {
    await d.locator("#production-receive-quantity").fill("1");
    await d.locator("#production-receive-batch").fill(lotProduit);
  });
  await agir(page, "Fin technique");
  await expect(lance).toHaveCount(0);

  obs.etape("généalogie : le lot produit vient du second lot, et inversement");
  await page.goto("/production/reporting?tab=genealogy");
  await page.getByLabel("Lot ou article").fill(lotProduit);
  await page.getByRole("button", { name: "Rechercher", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`^${lotProduit} · `) }).click();
  const arbre = page.getByRole("table", { name: "Généalogie du lot" });
  await expect(arbre.getByRole("row").filter({ hasText: second })).toContainText(numero);
  await expect(arbre.getByRole("row").filter({ hasText: second })).toContainText("3");
  await page.getByLabel("Lot ou article").fill(second);
  await page.getByRole("button", { name: "Rechercher", exact: true }).click();
  await page.getByRole("button", { name: new RegExp(`^${second} · `) }).click();
  await page.getByRole("button", { name: "Utilisations du lot" }).click();
  await expect(page.getByRole("table", { name: "Généalogie du lot" }).getByRole("row").filter({ hasText: lotProduit })).toContainText(numero);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : ordre simple terminé en deux gestes au téléphone, modifié, imprimé, avec une pièce jointe (V555)", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  await page.setViewportSize({ width: LARGEUR, height: 844 });
  await page.goto("/production/transactions?tab=orders");
  await verifierSocieteE2E(page);

  obs.etape("ordre de 9 créé, ramené à 3 avant le lancement");
  const fiche = await creerOrdre(page, "9");
  const numero = (await fiche.textContent())?.match(/OF-\d{4}-\d+/)?.[0] ?? "";
  await agir(page, "Modifier");
  await valider(page, "Enregistrer", async (d) => { await d.locator("#production-order-quantity").fill("3"); });
  await onglet(page, "Composants");
  await expect(fiche.getByRole("row").filter({ hasText: composant }), "7 composants pour une base de 3").toContainText(/7\s/);

  obs.etape("deux gestes : lancer, puis déclarer la production proposée");
  await page.getByRole("button", { name: "Lancer", exact: true }).click();
  await page.getByRole("button", { name: "Déclarer la production", exact: true }).click();
  await expect(page.getByTestId("production-produce").locator("#production-produce-good")).toHaveValue("3");
  const produire = page.getByTestId("production-produce");
  await produire.getByLabel(/^Saisir les heures/).check();
  const hier = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await produire.getByLabel("Début du travail").fill(`${hier}T09:00`);
  await produire.getByLabel("Fin du travail").fill(`${hier}T09:16`);
  await testInfo.attach("declarer-telephone.png", { body: await page.screenshot({ path: testInfo.outputPath("declarer-telephone.png") }), contentType: "image/png" });
  await valider(page, "Enregistrer la production");
  await expect(fiche).toContainText("3 en stock");
  await testInfo.attach("ordre-termine-telephone.png", { body: await page.screenshot({ path: testInfo.outputPath("ordre-termine-telephone.png") }), contentType: "image/png" });

  obs.etape("fiche imprimée et pièce jointe");
  await page.getByTestId("production-order-print").getByRole("button").last().click();
  const telechargement = page.waitForEvent("download");
  await page.getByTestId("btn-document-pdf-download").click();
  const pdf = await telechargement;
  expect(pdf.suggestedFilename()).toContain(numero);
  await testInfo.attach("ordre.pdf", { path: await pdf.path(), contentType: "application/pdf" });
  await onglet(page, "Pièces jointes");
  await fiche.getByTestId("attachment-file").setInputFiles({ name: `plan-${RUN}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%essai\n") });
  await fiche.getByTestId("attachment-upload").click();
  await expect(fiche.getByText(`plan-${RUN}.pdf`)).toBeVisible();

  obs.etape("recherche et situation : la base filtre la liste");
  await fiche.getByRole("button", { name: "Fermer", exact: true }).click();
  await page.locator("#production-orders-search").fill(numero);
  const lignes = page.getByRole("table", { name: "Ordres de fabrication" }).getByRole("link", { name: /^OF-/ });
  await expect(lignes).toHaveCount(1);
  await expect(lignes).toHaveText(numero);

  obs.etape("fin technique et clôture");
  await lignes.click();
  await agir(page, "Fin technique");
  await expect(fiche).toContainText("Terminé");
  await agir(page, "Clôturer");
  await valider(page, "Clôturer");
  await expect(fiche).toContainText("Clôturé");
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : le responsable, sans droit d'administrateur, part du tableau de bord et déroule un ordre entier (V556)", async ({ browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const { ctx, page } = await pageApprobateur(browser, baseURL);
  const obs = surveiller(page);
  try {
    obs.etape("tableau de bord : un chiffre ouvre la liste des mêmes lignes");
    await page.goto("/production");
    await verifierSocieteE2E(page);
    const aLancer = page.getByTestId("kpi-production-created").getByRole("link");
    const nombre = Number(await aLancer.textContent());
    await testInfo.attach("tableau-de-bord.png", { body: await page.screenshot({ fullPage: true, path: testInfo.outputPath("tableau-de-bord.png") }), contentType: "image/png" });
    await aLancer.click();
    await expect(page).toHaveURL(/tab=orders&status=created/);
    await expect(page.getByTestId("kpi-production-created")).toHaveCount(0);
    // Le compteur de l'export porte sur toutes les pages : les données des passages précédents s'accumulent.
    if (nombre > 0) await expect(page.getByRole("button", { name: `Exporter (${nombre})` })).toBeVisible();

    obs.etape("créer, lancer, déclarer, clôturer");
    await page.goto("/production/transactions?tab=orders");
    const fiche = await creerOrdre(page, "3");
    await page.getByRole("button", { name: "Lancer", exact: true }).click();
    await page.getByRole("button", { name: "Déclarer la production", exact: true }).click();
    await valider(page, "Enregistrer la production");
    await expect(fiche).toContainText("3 en stock");
    await agir(page, "Fin technique");
    await expect(fiche).toContainText("Terminé");
    await agir(page, "Clôturer");
    await valider(page, "Clôturer");
    await expect(fiche).toContainText("Clôturé");

    obs.etape("quatre groupes d'onglets, paramètres en lecture seule");
    for (const groupe of ["Planification", "Approbations", "Comptabilisation", "Ordres"]) {
      await page.getByRole("tab", { name: groupe, exact: true }).click();
      await expect(page.getByRole("tab", { name: groupe, exact: true })).toHaveAttribute("aria-selected", "true");
    }
    await page.goto("/production/settings?tab=rules");
    await expect(page.locator("#production-auto-receipt")).toBeDisabled();
  } finally { await obs.joindre(testInfo); await ctx.close(); }
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : ordre lancé compté dans le réapprovisionnement, puis plus une fois terminé (V558)", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const ligne = (article: string) => page.getByTestId("replenishment-rule-row").filter({ hasText: article });
  const regles = async () => { await page.goto("/inventory/master-data?tab=replenishment"); await expect(ligne(produit)).toBeVisible(); };
  // Le réglage est partagé par la société de test : on le remet toujours à « activé ».
  const compter = async (actif: boolean) => {
    await page.goto("/procurement/settings");
    await page.getByRole("tab", { name: "Contrôles et suivi" }).click();
    const reglage = page.getByLabel("Stock prévisionnel : compter les ordres de fabrication lancés");
    await expect(reglage).toBeEnabled();
    if ((await reglage.getAttribute("aria-checked")) === String(actif)) return;
    await reglage.click();
    await page.getByTestId("procurement-controls").getByRole("button", { name: "Enregistrer" }).click();
    await dernierToast(page);
  };

  obs.etape("une règle pour le produit fabriqué et une pour son composant");
  await page.goto("/inventory/master-data?tab=replenishment");
  await verifierSocieteE2E(page);
  for (const article of [produit, composant]) {
    await page.getByRole("button", { name: "Nouvelle règle" }).click();
    const d = page.getByRole("dialog");
    await choisir(d.getByLabel("Article"), article);
    await d.getByLabel("Point de commande").fill("20");
    await d.getByLabel("Stock maximum").fill("50");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
  }
  await expect(ligne(produit)).not.toContainText("en fabrication");
  // « — » : la prévision charge encore.
  const reserve = async () => {
    const cellule = ligne(composant).getByRole("cell").nth(8);
    await expect(cellule).toHaveText(/\d/);
    return Number((await cellule.textContent())!.replace(/[^\d,]/g, "").replace(",", "."));
  };
  const avant = await reserve();

  try {
    obs.etape("ordre de 6 lancé : 6 en fabrication, 14 composants réservés");
    await page.goto("/production/transactions?tab=orders");
    const fiche = await creerOrdre(page, "6");
    await page.getByRole("button", { name: "Lancer", exact: true }).click();
    await expect(fiche).toContainText("Lancé");
    const ordre = page.url();
    await regles();
    await expect(ligne(produit)).toContainText("dont 6 en fabrication");
    expect(await reserve(), "14 composants de plus sont réservés").toBe(avant + 14);
    await testInfo.attach("reapprovisionnement.png", { body: await page.screenshot({ fullPage: true, path: testInfo.outputPath("reapprovisionnement.png") }), contentType: "image/png" });

    obs.etape("réglage arrêté : la fabrication ne compte plus");
    await compter(false);
    await regles();
    await expect(ligne(produit)).not.toContainText("en fabrication");
    expect(await reserve()).toBe(avant);
    await compter(true);

    obs.etape("production déclarée : en stock, plus en fabrication");
    await page.goto(ordre);
    await page.getByRole("button", { name: "Déclarer la production", exact: true }).click();
    await valider(page, "Enregistrer la production");
    await expect(page.getByTestId("production-order-panel")).toContainText("6 en stock");
    await regles();
    await expect(ligne(produit)).not.toContainText("en fabrication");
  } finally { await compter(true); }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

const PAGES = [
  "/production",
  ...["orders", "forecast-preview", "demand-plans", "conversion", "wip", "reviews", "routing-reviews", "version-reviews"].map((t) => `/production/transactions?tab=${t}`),
  ...["boms", "sites", "resources", "routings", "versions"].map((t) => `/production/master-data?tab=${t}`),
  ...["requirements", "routing-times", "version-requirements", "genealogy"].map((t) => `/production/reporting?tab=${t}`),
  ...["history", "routing-history", "resource-history", "version-history"].map((t) => `/production/control?tab=${t}`),
  ...["rules", "posting", "access"].map((t) => `/production/settings?tab=${t}`),
];

test("production : toutes les pages et le détail d'un ordre à la largeur d'un téléphone", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.setViewportSize({ width: LARGEUR, height: 844 });
  const debordements: string[] = [], violations: string[] = [];
  const mesurer = async (nom: string) => {
    // La page défile dans un cadre intérieur : on mesure ce cadre et ses parents, pas seulement le document.
    // Les tableaux larges défilent dans leur propre cadre, qui n'est pas un parent du titre.
    const cadres = await page.getByRole("heading", { level: 1 }).evaluate((titre) => {
      const trop: string[] = [];
      for (let e = titre.parentElement; e; e = e.parentElement)
        if (e.scrollWidth > e.clientWidth + 1) trop.push(`${e.tagName.toLowerCase()} ${e.scrollWidth}/${e.clientWidth} px`);
      return trop;
    });
    if (cadres.length) debordements.push(`${nom} : ${cadres.join(", ")}`);
  };
  for (const chemin of PAGES) {
    obs.etape(chemin);
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/^Chargement/)).toHaveCount(0);
    await mesurer(chemin);
    const axe = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    for (const v of axe.violations) violations.push(`${chemin} : ${v.id}, ${v.help} : ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  }
  obs.etape("détail d'un ordre");
  await page.goto("/production/transactions?tab=orders");
  // N'importe quel ordre clôturé convient : ce test se rejoue seul, sur les données d'une exécution précédente.
  await page.getByRole("row").filter({ hasText: "Clôturé" }).first().getByRole("link", { name: /^OF-/ }).click();
  await cout(page, "Coût réel", /\d/);
  await mesurer("détail d'un ordre");
  await testInfo.attach("ordre-telephone.png", { body: await page.screenshot(), contentType: "image/png" });
  expect(debordements, debordements.join("\n")).toEqual([]);
  expect(violations, violations.join("\n")).toEqual([]);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

test("production : chaque écran en anglais", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  await page.goto("/");
  await verifierSocieteE2E(page);
  const choisirLangue = async (langue: "en" | "fr") => {
    const enregistrement = page.waitForResponse((r) => r.url().includes("language") && r.request().method() !== "GET");
    await page.getByTestId(`language-${langue}`).first().click();
    await enregistrement;
    await expect(page.locator("html")).toHaveAttribute("lang", langue);
  };
  await choisirLangue("en");
  try {
    for (const chemin of PAGES) {
      obs.etape(`anglais ${chemin}`);
      await page.goto(chemin);
      await expect(page.getByText("In development", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
      await expect(page.getByText(/En développement|Chargement|Enregistrer|Statut/)).toHaveCount(0);
    }
    await testInfo.attach("parametres-anglais.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  } finally {
    // Remise au français même en cas d'échec : la préférence suit le compte des autres parcours.
    await page.goto("/production");
    await choisirLangue("fr");
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
