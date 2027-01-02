import { readFileSync } from "node:fs";
import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { identifiants, surveiller } from "../parcours/outils";
import { actionOrdre, chercherEquipement, ongletOrdre } from "../parcours/maintenance-outils";

/*
 * Maintenance de A à Z, sur site, dans « Usine de broyage de Kossodo (démonstration) » : données de base, équipe, préventif
 * avec sa gamme, avis de panne, ordre, libération par une autre personne, prélèvement, sortie non prévue, temps, clôture,
 * fiche d'intervention, relations entre ordres, semaine des ressources, puis affichage au téléphone, à la tablette et au bureau.
 * Noms plausibles, sans suffixe technique : les données restent dans la base pour être consultées. Les données de base
 * se retrouvent d'un passage à l'autre ; les pièces (avis, ordres) sont nouvelles à chaque passage.
 * Préalable : scripts/e2e/societe-demonstration-maintenance.sql.
 */
const SOCIETE = "Usine de broyage de Kossodo (démonstration)";
const PLANIFICATRICE = "e2e-planification@kossodo.invalid", SUPERVISEUR = "e2e-supervision@kossodo.invalid";
const ids = identifiants();
test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);
test.skip(!ids, "identifiants du compte de test absents");

const POMPE = "Pompe centrifuge P-101", BROYEUR = "Broyeur à boulets BB-01", CONVOYEUR = "Convoyeur à bande CV-01";
const ROULEMENT = "Roulement à rotule 22220 E", GARNITURE = "Garniture mécanique 60 mm", GRAISSE = "Cartouche de graisse EP2 400 g", CHIFFONS = "Chiffons d'atelier";
const DEPOT = "Entrepôt principal";

let page: Page, chef: Page, obs: ReturnType<typeof surveiller>, obsChef: ReturnType<typeof surveiller>;
const toast = (p: Page, texte: string | RegExp) => p.locator("[data-sonner-toast]").filter({ hasText: texte }).first();
const panneau = (p: Page = page) => p.getByRole("dialog").last();
const jour = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const choisir = async (liste: Locator, texte: string) => {
  const option = liste.locator("option", { hasText: texte }).first();
  await option.waitFor({ state: "attached" });
  await liste.selectOption({ label: await option.innerText() });
};
const enregistrer = async (nom = "Enregistrer") => { const d = panneau(); await d.getByRole("button", { name: nom, exact: true }).click(); await expect(d).toBeHidden(); };
/** Vrai si la ligne existe déjà ; laisse au tableau le temps de se remplir. */
const existe = async (p: Page, texte: string) => p.locator("tbody tr").filter({ hasText: texte }).first().waitFor({ timeout: 2_500 }).then(() => true, () => false);

async function connecter(browser: Browser, baseURL: string, email: string) {
  const ctx = await browser.newContext({ baseURL, locale: "fr-FR", timezoneId: "Africa/Ouagadougou", viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const o = surveiller(p);
  await p.goto("/login");
  await p.getByPlaceholder("vous@entreprise.com").fill(email);
  await p.getByLabel("Mot de passe", { exact: true }).fill(ids!.password);
  await p.locator("button[type=submit]").click();
  await expect(p.locator("header").getByText(SOCIETE, { exact: true })).toBeVisible({ timeout: 60_000 });
  return [p, o] as const;
}

test.beforeAll(async ({ browser }, info) => {
  [page, obs] = await connecter(browser, info.project.use.baseURL!, PLANIFICATRICE);
  [chef, obsChef] = await connecter(browser, info.project.use.baseURL!, SUPERVISEUR);
});
test.afterEach(() => {
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
  expect(obsChef.inattendus(), JSON.stringify(obsChef.inattendus(), null, 2)).toEqual([]);
});

test("1. données de base : emplacements, magasin, équipements, poste, équipe, codes", async () => {
  obs.etape("emplacements fonctionnels");
  for (const [code, nom, parent] of [["KOS", "Usine de Kossodo", null], ["KOS-BRY", "Atelier de broyage", "KOS"], ["KOS-BRY-L1", "Ligne de broyage 1", "KOS-BRY"], ["KOS-EAU", "Station d'eau de refroidissement", "KOS"]] as const) {
    await page.goto("/maintenance/master-data?tab=locations");
    if (await existe(page, nom)) continue;
    await page.getByRole("button", { name: "Nouvel emplacement" }).click();
    await panneau().getByLabel("Code *").fill(code);
    await panneau().getByLabel("Nom *").fill(nom);
    if (parent) await choisir(panneau().getByLabel(/parent|supérieur/i), parent);
    await enregistrer();
  }

  obs.etape("articles en stock");
  const articles = [[ROULEMENT, "6", "185000"], [GARNITURE, "4", "96000"], [GRAISSE, "30", "4500"], [CHIFFONS, "60", "350"]] as const;
  for (const [nom, quantite, cout] of articles) {
    await page.goto("/inventory/master-data?tab=items");
    await page.getByRole("tab", { name: /Articles/ }).click();
    if (await existe(page, nom)) continue;
    await page.getByRole("button", { name: "Nouvel article" }).click();
    await panneau().getByLabel("Libellé", { exact: true }).fill(nom);
    await panneau().getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
    await enregistrer();
    await page.goto("/inventory/transactions");
    await page.getByRole("button", { name: "Ajustement de stock" }).click();
    await choisir(panneau().getByLabel("Article"), nom);
    await choisir(panneau().getByLabel("Dépôt"), DEPOT);
    await panneau().getByLabel("Quantité (±)").fill(quantite);
    await panneau().getByLabel("Coût unitaire (excédent)").fill(cout);
    await panneau().getByLabel("Motif (obligatoire)").fill("Stock initial du magasin de maintenance");
    await enregistrer("Enregistrer l'ajustement");
  }

  obs.etape("équipements décrits et situés");
  for (const [nom, lieu, criticite] of [[POMPE, "KOS-EAU", "high"], [BROYEUR, "KOS-BRY-L1", "high"], [CONVOYEUR, "KOS-BRY-L1", "medium"]] as const) {
    await page.goto("/maintenance/master-data");
    await chercherEquipement(page, nom);
    if (await existe(page, nom)) continue;
    await page.goto("/inventory/transactions?tab=equipment");
    await page.getByRole("tab", { name: "Équipements" }).click();
    await page.getByRole("button", { name: "Nouvel équipement" }).click();
    await panneau().getByLabel("Désignation").fill(nom);
    await panneau().getByLabel("Origine").click();
    await page.getByRole("option", { name: "Parc administratif" }).click();
    await enregistrer();
    await page.goto("/maintenance/master-data");
    await chercherEquipement(page, nom);
    await page.locator("tr").filter({ hasText: nom }).getByRole("button", { name: "Décrire" }).click();
    await choisir(panneau().locator("#eam-object-location"), `${lieu} `);
    await panneau().locator("#eam-object-criticality").selectOption(criticite);
    await enregistrer();
  }

  obs.etape("poste de travail et équipe");
  await page.goto("/maintenance/master-data?tab=work-centers");
  if (!(await existe(page, "Mécanique"))) {
    await page.getByRole("button", { name: "Nouveau poste" }).click();
    await panneau().getByLabel("Nom *").fill("Mécanique");
    await panneau().getByLabel("Taux horaire (XOF)").fill("6500");
    await enregistrer();
  }
  await page.goto("/maintenance/master-data?tab=crews");
  if (!(await existe(page, "Équipe mécanique de jour"))) {
    await page.getByTestId("eam-crews").getByRole("button", { name: "Nouvelle équipe" }).click();
    await panneau().locator("#eam-crew-name").fill("Équipe mécanique de jour");
    await choisir(panneau().locator("#eam-crew-wc"), "Mécanique");
    for (const [i, nom] of ["Traoré", "Ouédraogo", "Kaboré"].entries()) {
      await panneau().getByRole("button", { name: "Ajouter un membre" }).click();
      await choisir(panneau().locator(`#eam-crew-member-${i}`), nom);
      await panneau().locator(`#eam-crew-from-${i}`).fill("2026-01-01");
    }
    await enregistrer();
  }

  obs.etape("rotation 7/7 : deux équipes d'électriciens qui se relaient");
  await page.goto("/maintenance/master-data?tab=work-centers");
  if (!(await existe(page, "Électricité"))) {
    await page.getByRole("button", { name: "Nouveau poste" }).click();
    await panneau().getByLabel("Nom *").fill("Électricité");
    await panneau().getByLabel("Taux horaire (XOF)").fill("7000");
    await enregistrer();
  }
  await page.goto("/maintenance/master-data?tab=crews");
  if (!(await existe(page, "Sept jours sur sept, 12 heures"))) {
    await page.getByRole("button", { name: "Nouveau cycle" }).click();
    await panneau().locator("#eam-rot-name").fill("Sept jours sur sept, 12 heures");
    await panneau().getByRole("button", { name: "7/7 à 12 h", exact: true }).click();
    await enregistrer();
  }
  const lundi = new Date(); lundi.setUTCDate(lundi.getUTCDate() - ((lundi.getUTCDay() + 6) % 7));
  for (const [nom, decalage] of [["Électriciens A", 0], ["Électriciens B", 7]] as const) {
    if (await existe(page, nom)) continue;
    await page.getByTestId("eam-crews").getByRole("button", { name: "Nouvelle équipe" }).click();
    await panneau().locator("#eam-crew-name").fill(nom);
    await choisir(panneau().locator("#eam-crew-wc"), "Électricité");
    await choisir(panneau().locator("#eam-crew-rotation"), "Sept jours sur sept");
    await panneau().locator("#eam-crew-start").fill(new Date(lundi.getTime() + decalage * 864e5).toISOString().slice(0, 10));
    await panneau().locator("#eam-crew-headcount").fill("3");
    await enregistrer();
  }

  obs.etape("codes de défaillance et de report");
  await page.goto("/maintenance/settings");
  for (const [type, code, libelle] of [["symptom", "FUITE", "Fuite visible"], ["cause", "USURE", "Usure normale"], ["damage", "GARN", "Garniture usée"], ["object_part", "ETANCH", "Étanchéité d'arbre"], ["postponement_reason", "PIECE", "Pièce en attente de livraison"]]) {
    await page.getByLabel("Type", { exact: true }).selectOption(type);
    if (await existe(page, libelle)) continue;
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByLabel("Libellé", { exact: true }).fill(libelle);
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.locator("tr").filter({ hasText: libelle })).toBeVisible();
  }
});

test("2. préventif : la gamme se crée depuis le plan, l'ordre naît avec ses opérations", async () => {
  await page.goto("/maintenance/transactions?tab=preventive");
  test.skip(await existe(page, "Entretien mensuel de la pompe P-101"), "plan déjà en place : il vit d'un passage à l'autre");
  obs.etape("plan et gamme");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const plan = page.getByRole("dialog").first();
  await choisir(plan.getByLabel(/^Équipement/), POMPE);
  await plan.getByLabel("Nom *").fill("Entretien mensuel de la pompe P-101");
  // Dernier entretien il y a un peu moins d'un mois : le premier appel tombe cette semaine.
  await plan.getByLabel(/^Début/).fill(jour(-28));
  await plan.getByLabel(/^Intervalle/).fill("1");
  await plan.getByRole("button", { name: "Créer une gamme" }).click();
  const gamme = page.getByRole("dialog", { name: "Nouvelle gamme" });
  await gamme.getByLabel("Nom *").fill("Entretien mensuel d'une pompe centrifuge");
  await gamme.getByLabel("Opération 1 *").fill("Graisser les paliers et contrôler l'échauffement");
  await gamme.getByLabel("Heures").first().fill("1,5");
  await choisir(gamme.getByLabel("Poste de travail").first(), "Mécanique");
  await gamme.getByRole("button", { name: "Ajouter un contrôle" }).click();
  await gamme.getByLabel("Contrôle 1 *").fill("Pas de fuite à la garniture");
  await gamme.getByRole("button", { name: "Créer, libérer et utiliser" }).click();
  await expect(gamme).toBeHidden();
  await expect(toast(page, /Gamme .* créée et utilisée par le plan/)).toBeVisible();
  await expect(plan.getByLabel(/Gamme \(task list\)/).locator("option:checked")).toContainText("Entretien mensuel d'une pompe centrifuge");
  await plan.getByRole("button", { name: "Enregistrer et programmer" }).click();
  await expect(plan).toBeHidden();
  const ligne = page.locator("tbody tr").filter({ hasText: "Entretien mensuel de la pompe P-101" }).first();
  await expect(ligne).toContainText(/PM-\d+/);
  await expect(ligne).toContainText(/OTM-\d{4}-\d+/);
});

let avis = "", ordre = "", adresse = "";
test("3. correctif : avis de panne, ordre, libération, pièces, temps, clôture, fiche d'intervention", async () => {
  const info = test.info();
  obs.etape("avis de panne, corrigé dans le panneau");
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  await choisir(panneau().locator("#eam-notify-equipment"), POMPE);
  await panneau().locator("#eam-notify-title").fill("Fuite d'eau à la garniture de la pompe P-101");
  await panneau().locator("#eam-notify-description").fill("Goutte à goutte continu côté moteur, flaque sous le châssis.");
  await panneau().locator("#eam-notify-priority").selectOption("high");
  await panneau().getByRole("button", { name: "Déclarer", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Le plus récent est le nouveau : les numéros se suivent.
  const numeros = (await page.locator("tbody tr").allInnerTexts()).map((x) => x.match(/AVM-\d{4}-\d+/)?.[0]).filter((x): x is string => Boolean(x));
  avis = numeros.sort().at(-1)!;
  await page.getByTestId(`eam-notification-open-${avis}`).click();
  const fiche = page.getByTestId("eam-notification-sheet");
  await fiche.getByRole("button", { name: "Modifier", exact: true }).click();
  await panneau().getByLabel("Description").fill("Goutte à goutte continu côté moteur, flaque sous le châssis. Pompe encore en service.");
  await enregistrer();
  await expect(fiche).toContainText("Pompe encore en service");
  await fiche.getByRole("button", { name: "Créer l'ordre" }).click();
  await page.locator("[data-sonner-toast]").filter({ hasText: /rdre/ }).first().waitFor();
  await page.goto("/maintenance/transactions?tab=notifications");
  await page.getByTestId(`eam-notification-open-${avis}`).click();
  await expect(fiche).toContainText(/OTM-\d{4}-\d+/);
  ordre = (await fiche.innerText()).match(/OTM-\d{4}-\d+/)![0];
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("#eam-orders-search").fill(ordre);
  await page.getByRole("link", { name: ordre }).first().click();
  await expect(page.getByTestId("eam-order-sections")).toBeVisible();
  adresse = page.url();

  obs.etape("préparation : en-tête, opérations, composants");
  await actionOrdre(page, "Modifier");
  const d = panneau();
  await d.locator("#eam-order-start").fill(jour(0));
  await d.locator("#eam-order-end").fill(jour(1));
  await d.getByRole("tab", { name: /^Opérations/ }).click();
  for (const [i, [texte, heures]] of ([["Consigner la pompe et vidanger le corps", "1"], ["Remplacer la garniture mécanique", "3"]] as const).entries()) {
    await d.getByRole("button", { name: "Ajouter une opération" }).click();
    await d.getByLabel(`Opération ${i + 1}`, { exact: true }).fill(texte);
    await d.getByLabel(`Heures prévues ${i + 1}`, { exact: true }).fill(heures);
    await choisir(d.locator(`#eam-op-${i}-center`), "Mécanique");
    await d.locator(`#eam-op-${i}-day`).fill(jour(0));
    await choisir(d.locator(`#eam-op-${i}-person`), i ? "Issa Ouédraogo" : "Awa Traoré");
  }
  await d.getByRole("tab", { name: /^Composants/ }).click();
  await d.getByRole("button", { name: "Ajouter une pièce" }).click();
  await choisir(d.getByLabel("Article 1"), GARNITURE);
  await choisir(d.getByLabel("Dépôt"), DEPOT);
  await d.getByLabel("Quantité").fill("1");
  await info.attach("modification-ordre.png", { body: await page.screenshot(), contentType: "image/png" });
  await enregistrer();
  await expect(page.getByRole("button", { name: "Libérer" }), "l'auteur ne libère pas son ordre").toBeDisabled();

  obsChef.etape("libération par le superviseur");
  await chef.goto(adresse);
  await actionOrdre(chef, "Libérer");
  await expect(toast(chef, "Ordre libéré")).toBeVisible();

  obs.etape("prélèvement");
  await page.goto("/maintenance/transactions?tab=picking");
  const aServir = page.getByTestId("eam-picking").locator("tbody tr").filter({ hasText: ordre });
  await expect(aServir).toContainText("Disponible");
  await aServir.getByRole("button", { name: `Préparer le prélèvement de ${ordre}` }).click();
  const liste = page.getByTestId("eam-pick-list");
  await expect(liste).toContainText(GARNITURE);
  await liste.getByRole("button", { name: "Sortir du stock (1)" }).click();
  await expect(liste).toBeHidden();
  await expect(aServir).toHaveCount(0);

  obs.etape("erreur de sortie : toute la sortie est annulée depuis l'écran du magasinier, puis refaite");
  const onglets = page.getByTestId("eam-picking-tabs");
  await onglets.getByRole("tab", { name: "Sorties récentes" }).click();
  await page.getByTestId("eam-recent-issues").locator("tbody tr").filter({ hasText: ordre }).getByRole("button", { name: /Annuler la sortie/ }).click();
  const annulation = page.getByTestId("eam-cancel-issue");
  await annulation.getByLabel("Motif").fill("Garniture sortie avant l'arrêt de la pompe");
  await annulation.getByRole("button", { name: "Remettre en stock (1)" }).click();
  await expect(toast(page, "Sortie annulée, pièces remises en stock")).toBeVisible();
  await expect(page.getByTestId("eam-recent-issues").locator("tbody tr").filter({ hasText: ordre })).toContainText("Annulée");
  await onglets.getByRole("tab", { name: /À servir/ }).click();
  await aServir.getByRole("button", { name: `Préparer le prélèvement de ${ordre}` }).click();
  await liste.getByRole("button", { name: "Sortir du stock (1)" }).click();
  await expect(liste).toBeHidden();
  await expect(aServir).toHaveCount(0);

  obs.etape("sortie non prévue : consommables et graisse");
  await page.getByTestId("eam-picking").getByRole("button", { name: "Sortie non prévue" }).click();
  const sortie = page.getByTestId("eam-unplanned");
  await choisir(sortie.locator("#eam-unplanned-order"), ordre);
  if (!(await sortie.locator("#eam-unplanned-warehouse").inputValue())) await choisir(sortie.locator("#eam-unplanned-warehouse"), DEPOT);
  await choisir(sortie.locator("#eam-unplanned-item-0"), CHIFFONS);
  await sortie.locator("#eam-unplanned-qty-0").fill("4");
  await sortie.getByRole("button", { name: "Ajouter un article" }).click();
  await choisir(sortie.locator("#eam-unplanned-item-1"), GRAISSE);
  await sortie.locator("#eam-unplanned-qty-1").fill("1");
  await sortie.locator("#eam-unplanned-reason").fill("Nettoyage du châssis et graissage au remontage");
  await sortie.getByRole("button", { name: "Sortir du stock" }).click();
  await expect(toast(page, "Sortie enregistrée sur l’ordre")).toBeVisible();
  await ongletOrdre(page, "Composants");
  const pieces = page.getByTestId("eam-order-parts");
  for (const nom of [GARNITURE, CHIFFONS, GRAISSE]) await expect(pieces).toContainText(nom);

  obs.etape("fiche d'intervention");
  await page.getByTestId("eam-job-card-preview").click();
  const lien = page.getByRole("dialog").getByRole("link", { name: /Télécharger/ });
  await expect(lien).toBeVisible({ timeout: 30_000 });
  const [pdf] = await Promise.all([page.waitForEvent("download"), lien.click()]);
  await pdf.saveAs(info.outputPath("fiche-intervention.pdf"));
  expect(readFileSync(info.outputPath("fiche-intervention.pdf")).subarray(0, 4).toString()).toBe("%PDF");
  await page.keyboard.press("Escape");

  obs.etape("temps des deux opérations, dernière confirmation, clôture");
  for (const [i, [op, h]] of ([["Consigner la pompe", "1"], ["Remplacer la garniture", "2,5"]] as const).entries()) {
    await actionOrdre(page, "Saisir du temps");
    const t = panneau();
    await choisir(t.getByLabel(/^Opération/), op);
    await t.getByLabel("Durée réelle (heures) *").fill(h);
    await t.getByRole("switch", { name: /Travaux terminés/ }).click();
    await t.getByRole("button", { name: "Enregistrer" }).click();
    if (i === 0) await expect(t).toBeHidden();
  }
  await expect(page.locator("#eam-close-notes")).toBeVisible();
  await page.locator("#eam-close-notes").fill("Garniture remplacée, essai de deux heures sans fuite.");
  await page.locator("#eam-close-condition").selectOption("serviceable");
  await panneau().getByRole("button", { name: "Clôturer" }).click();
  await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();

  obs.etape("la fuite revient : ordre rouvert avec son avis, travail ajouté, puis nouvelle clôture");
  await actionOrdre(page, "Rouvrir l'ordre");
  const reprise = page.getByTestId("eam-reopen-order");
  await reprise.getByLabel("Motif *").fill("Suintement constaté au redémarrage de la pompe");
  await reprise.getByRole("checkbox", { name: /Rouvrir aussi l'avis/ }).check();
  await reprise.getByRole("button", { name: "Rouvrir l'ordre" }).click();
  await expect(toast(page, "Ordre rouvert")).toBeVisible();
  await actionOrdre(page, "Saisir du temps");
  await choisir(panneau().getByLabel(/^Opération/), "Remplacer la garniture");
  await panneau().getByLabel("Durée réelle (heures) *").fill("0,5");
  await panneau().getByRole("button", { name: "Enregistrer" }).click();
  await expect(panneau()).toBeHidden();
  await actionOrdre(page, "Clôture technique");
  await expect(page.locator("#eam-close-notes")).toHaveValue("Garniture remplacée, essai de deux heures sans fuite.");
  await page.locator("#eam-close-notes").fill("Garniture remplacée, essai de deux heures sans fuite. Presse-étoupe resserré après un suintement au redémarrage.");
  await panneau().getByRole("button", { name: "Clôturer" }).click();
  await expect(page.locator("p").getByText("Clôturé techniquement", { exact: true })).toBeVisible();
  await ongletOrdre(page, "Coûts et prestations");
  await info.attach("ordre-cloture.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

const suite: string[] = [];
test("4. relations : trois ordres du broyeur, trop tôt signalé, tracé au Gantt, recalage", async () => {
  const info = test.info();
  obs.etape("un ordre en retard, puis trois ordres datés");
  const travaux = [["Réglage du racleur du convoyeur CV-01", -4, -3], ["Dépose du moteur du broyeur BB-01", 2, 4], ["Remplacement des roulements du moteur", 3, 5], ["Remontage et alignement du moteur", 4, 4]] as const;
  for (const [objet, de, a] of travaux) {
    await page.goto("/maintenance/transactions?tab=orders");
    await page.getByTestId("eam-direct-order").click();
    await choisir(panneau().locator("#eam-direct-equipment"), objet.includes("CV-01") ? CONVOYEUR : BROYEUR);
    await panneau().locator("#eam-direct-title").fill(objet);
    await panneau().locator("#eam-direct-priority").selectOption("high");
    await enregistrer();
    await expect(page.getByTestId("eam-order-sections")).toBeVisible();
    suite.push((await page.locator("h2,h3").filter({ hasText: /OTM-/ }).first().innerText()).match(/OTM-\d{4}-\d+/)![0]);
    await actionOrdre(page, "Modifier");
    await panneau().locator("#eam-order-start").fill(jour(de));
    await panneau().locator("#eam-order-end").fill(jour(a));
    await panneau().getByRole("tab", { name: /^Opérations/ }).click();
    await panneau().getByRole("button", { name: "Ajouter une opération" }).click();
    await panneau().getByLabel("Opération 1", { exact: true }).fill(objet);
    await panneau().getByLabel("Heures prévues 1", { exact: true }).fill("6");
    await panneau().locator("#eam-op-0-day").fill(jour(de));
    await enregistrer();
  }
  const [, depose, roulements, remontage] = suite;

  obs.etape("première relation dans l'onglet");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("#eam-orders-search").fill(roulements);
  await page.getByRole("link", { name: roulements }).first().click();
  await ongletOrdre(page, "Relations");
  const zone = page.getByTestId("eam-order-links");
  await zone.getByRole("button", { name: "Ajouter une relation" }).click();
  await choisir(page.getByTestId("eam-order-link").locator("#eam-link-order"), depose);
  await enregistrer();
  await expect(zone).toContainText(`${roulements} est prévu trop tôt`);
  await expect(page.getByTestId("eam-order-waiting")).toContainText(depose);

  obs.etape("seconde relation tracée au Gantt");
  await page.goto("/maintenance/transactions?tab=planning");
  const poignee = page.getByTestId(`eam-gantt-link-${roulements}`);
  await expect(poignee).toBeVisible();
  await page.getByTestId("eam-gantt-row").filter({ hasText: remontage }).first().scrollIntoViewIfNeeded();
  const de = (await poignee.boundingBox())!, vers = (await page.getByTestId("eam-gantt-row").filter({ hasText: remontage }).first().boundingBox())!;
  await page.mouse.move(de.x + de.width / 2, de.y + de.height / 2);
  await page.mouse.down();
  await page.mouse.move(de.x + 30, vers.y + vers.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("eam-order-link")).toContainText(remontage);
  await page.getByTestId("eam-order-link").getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Relation enregistrée")).toBeVisible();
  await info.attach("gantt-relations.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  obs.etape("boucle refusée");
  obs.refusAttendu(/Boucle refusée/);
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("#eam-orders-search").fill(depose);
  await page.getByRole("link", { name: depose }).first().click();
  await ongletOrdre(page, "Relations");
  await zone.getByRole("button", { name: "Ajouter une relation" }).click();
  await choisir(page.getByTestId("eam-order-link").locator("#eam-link-order"), remontage);
  await page.getByTestId("eam-order-link").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByTestId("eam-order-link")).toContainText("Boucle refusée");
  await page.keyboard.press("Escape");
  const abandon = page.getByRole("alertdialog");
  if (await abandon.waitFor({ timeout: 2_000 }).then(() => true, () => false)) await abandon.getByRole("button").last().click();
  await expect(page.getByTestId("eam-order-link")).toBeHidden();

  obs.etape("recalage des suivants");
  await zone.getByRole("button", { name: "Recaler les suivants" }).click();
  const recalage = page.getByTestId("eam-realign");
  await expect(recalage).toContainText(roulements);
  await expect(recalage).toContainText(remontage);
  await choisir(recalage.locator("#eam-realign-reason"), "Pièce en attente de livraison");
  await recalage.locator("#eam-realign-comment").fill("Roulements livrés après la dépose du moteur");
  await recalage.getByRole("button", { name: "Recaler (2)" }).click();
  await expect(toast(page, "Ordres suivants recalés")).toBeVisible();
  await expect(zone).not.toContainText("est prévu trop tôt");

  obs.etape("les roulements ne sont pas livrés : l'ordre attend, et le reste");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("#eam-orders-search").fill(roulements);
  await page.getByRole("link", { name: roulements }).first().click();
  await actionOrdre(page, "Mettre en attente");
  const attente = page.getByTestId("eam-wait-order");
  await choisir(attente.getByLabel("Motif d'attente"), "Pièces");
  await attente.getByLabel("Reprise prévue").fill(jour(5));
  await attente.getByLabel("Note").fill("Roulements commandés, livraison annoncée par le fournisseur");
  await attente.getByRole("button", { name: "Mettre en attente" }).click();
  await expect(page.getByTestId("eam-order-wait")).toContainText("En attente : Pièces.");
  await info.attach("ordre-en-attente.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

test("5. suivi : semaine des ressources et tableau de bord", async () => {
  const info = test.info();
  obs.etape("semaine");
  await page.goto("/maintenance/transactions?tab=planning&view=week");
  const semaine = page.getByTestId("eam-week");
  await expect(semaine.getByRole("table", { name: "Qui travaille quand" })).toContainText("Moussa Kaboré");
  await expect(semaine.getByRole("table", { name: "Heures par jour" })).toContainText("Total");
  await info.attach("semaine.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  obs.etape("tableau de bord");
  await page.goto("/maintenance");
  await expect(page.getByRole("heading", { name: "Ordres en retard" }).last()).toBeVisible();
  await expect(page.getByRole("table", { name: "Ordres en retard" })).toContainText("Réglage du racleur du convoyeur CV-01");
  await expect(page.getByTestId("kpi-maintenance-waiting")).toContainText("1");
  await info.attach("tableau-de-bord.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});

const ECRANS: [string, () => string][] = [["Tableau de bord", () => "/maintenance"], ["Notifications", () => "/maintenance/transactions?tab=notifications"], ["Ordres", () => "/maintenance/transactions?tab=orders"], ["Ordre clôturé", () => adresse],
  ["Prélèvement", () => "/maintenance/transactions?tab=picking"], ["Préventif", () => "/maintenance/transactions?tab=preventive"], ["Planning", () => "/maintenance/transactions?tab=planning"], ["Semaine", () => "/maintenance/transactions?tab=planning&view=week"],
  ["Mes travaux", () => "/maintenance/transactions?tab=my-work"], ["Équipements", () => "/maintenance/master-data"], ["Emplacements", () => "/maintenance/master-data?tab=locations"], ["Gammes", () => "/maintenance/master-data?tab=task-lists"],
  ["Rapports", () => "/maintenance/reporting"], ["Contrôle", () => "/maintenance/control"], ["Paramètres", () => "/maintenance/settings"]];
for (const [nom, largeur, hauteur] of [["téléphone", 390, 844], ["tablette", 820, 1180], ["bureau", 1440, 900]] as const) {
  test(`6. affichage au ${nom} (${largeur}px) : aucun écran ne déborde`, async () => {
  const info = test.info();
    await page.setViewportSize({ width: largeur, height: hauteur });
    const debords: string[] = [];
    for (const [ecran, url] of ECRANS) {
      obs.etape(`${ecran} ${largeur}`);
      await page.goto(url());
      await page.waitForLoadState("networkidle");
      await expect(page.getByText("Chargement…")).toHaveCount(0);
      const px = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (px > 0) debords.push(`${ecran} : ${px} px`);
      await info.attach(`${ecran}-${largeur}.png`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
      await page.screenshot({ path: `test-results/demo/${ecran.replace(/ /g, "-")}-${largeur}.png` });
    }
    expect(debords).toEqual([]);
  });
}

test("7. technicien sans compte : Moussa se choisit par matricule et poste, à l'affectation puis à la confirmation", async () => {
  const info = test.info();
  await page.setViewportSize({ width: 1440, height: 900 });
  obs.etape("affecter l'entretien de la pompe à Moussa");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("tbody tr").filter({ hasText: "Entretien mensuel de la pompe P-101" }).first().click();
  await ongletOrdre(page, "Opérations");
  const operations = page.getByTestId("eam-order-operations");
  await operations.getByRole("button", { name: /^Affecter / }).first().click();
  const choix = panneau().getByLabel("Technicien", { exact: true });
  await expect(choix.locator("optgroup").first()).toHaveAttribute("label", "Techniciens du poste PTR-001");
  await expect(choix.locator("optgroup").first().locator("option", { hasText: "Moussa" })).toContainText(/^MNT-003 · Moussa Kaboré · PTR-001 · .+ h sur .+ h$/);
  const dejaAffecte = (await choix.locator("option:checked").innerText()).includes("Moussa Kaboré");
  if (!dejaAffecte) await choisir(choix, "Moussa Kaboré");
  await info.attach("affectation.png", { body: await page.screenshot(), contentType: "image/png" });
  await enregistrer(dejaAffecte ? "Annuler" : "Enregistrer");
  await expect(operations).toContainText("MNT-003 · Moussa Kaboré");

  await ongletOrdre(page, "Temps saisis");
  if (await page.getByRole("button", { name: "Libérer", exact: true }).isVisible()) {
    obs.etape("le superviseur libère : l'auteur ne libère pas son ordre");
    await chef.goto(page.url());
    await actionOrdre(chef, "Libérer");
    await expect(toast(chef, "Ordre libéré")).toBeVisible();
    await page.reload();
    await ongletOrdre(page, "Temps saisis");
  }
  if (!(await page.getByText("MNT-003 · Moussa Kaboré").first().isVisible())) {
    obs.etape("la planificatrice confirme une demi-heure faite par Moussa, sans taper de nom");
    await actionOrdre(page, "Saisir du temps");
    const personne = panneau().getByLabel("Personne qui a travaillé");
    await expect(personne.locator("option:checked")).toContainText("MNT-003 · Moussa Kaboré");
    await panneau().getByLabel("Durée réelle (heures) *").fill("0,5");
    await info.attach("confirmation.png", { body: await page.screenshot(), contentType: "image/png" });
    await enregistrer();
  }
  await expect(page.getByText("MNT-003 · Moussa Kaboré").first()).toBeVisible();

  obs.etape("ses heures dans le rapport");
  await page.goto("/maintenance/reporting?tab=technicians");
  await expect(page.locator("tbody tr").filter({ hasText: "MNT-003 · Moussa Kaboré" }).first()).toContainText("0,5");
  await info.attach("heures.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
});
