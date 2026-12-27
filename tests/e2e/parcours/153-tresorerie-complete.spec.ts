import { test, expect, type Page } from "@playwright/test";
import { aujourdhui, repondreAction, RUN, surveiller, toast } from "./outils";
import { creerClient } from "./actions";

/*
 * Grand livre + Trésorerie (audit 69, V514 à V519), de bout en bout, sur une banque et une caisse créées pour ce passage :
 * mouvement à plusieurs comptes avec frais, virement avec commission, relevé rapproché seul, règlement groupé, paiement
 * d'un client ouvert depuis la ligne de relevé, réouverture motivée, caisse jamais négative, arrêté de caisse avec écart.
 * Les données restent dans la société de test, sous des noms lisibles.
 */
const chiffres = String(parseInt(RUN.replace(/\W/g, "").slice(-6), 36) % 100000).padStart(5, "0");
const BANQUE = `Coris Bank chantier ${RUN}`;
const CAISSE = `Caisse chantier ${RUN}`;
const CLIENT = `Mine de Houndé ${RUN}`;
const GL_BANQUE = `5215${chiffres}`, GL_CAISSE = `5715${chiffres}`;
const nombre = (s: string) => Number(s.replace(/[^\d,-]/g, "").replace(",", "."));
const jour = new Date().toLocaleDateString("fr-FR");

async function compteGeneral(page: Page, code: string, libelle: string) {
  await page.goto("/journal/master-data");
  await page.getByRole("button", { name: "Ajouter un compte" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Code *").fill(code);
  await d.getByLabel(/Intitulé/).first().fill(libelle);
  await d.getByLabel("Type").selectOption("asset");
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
}

async function compteTresorerie(page: Page, nom: string, type: string, code: string, ouverture: string) {
  await page.goto("/treasury/master-data");
  await page.getByRole("button", { name: "Ajouter un compte de trésorerie" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom du compte *").fill(nom);
  await d.getByLabel("Type *").selectOption({ label: type });
  const gl = d.getByLabel(/Compte comptable \*/);
  await expect(gl.locator("option").filter({ hasText: code })).toHaveCount(1);
  await gl.selectOption({ label: (await gl.locator("option").filter({ hasText: code }).innerText()).trim() });
  await d.getByLabel("Solde d'ouverture").fill(ouverture);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "Compte de trésorerie créé");
}

async function choisirCompte(page: Page, champ: string | RegExp, debut: RegExp) {
  const liste = page.getByRole("dialog").getByLabel(champ, { exact: typeof champ === "string" });
  await expect.poll(async () => liste.locator("option").count()).toBeGreaterThan(1);
  await liste.selectOption({ label: (await liste.locator("option").allTextContents()).find((o) => debut.test(o))! });
}

async function rapprochement(page: Page) {
  await page.goto("/treasury/control?tab=reconciliation");
  await page.getByLabel("Compte", { exact: true }).selectOption({ label: `${BANQUE} (Banque)` });
}

test("trésorerie complète : lignes multiples, rapprochement automatique et groupé, client depuis la banque, caisse arrêtée", async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);

  obs.etape("comptes de la banque et de la caisse du chantier, comptes d'écart");
  await compteGeneral(page, GL_BANQUE, BANQUE);
  await compteGeneral(page, GL_CAISSE, CAISSE);
  await compteTresorerie(page, BANQUE, "Banque", GL_BANQUE, "5000000");
  await compteTresorerie(page, CAISSE, "Caisse", GL_CAISSE, "0");
  await page.goto("/treasury/settings");
  const manquants = page.getByLabel("Compte des manquants de caisse");
  await expect.poll(async () => manquants.locator("option").count()).toBeGreaterThan(1);
  for (const [champ, debut] of [["Compte des manquants de caisse", /^6/], ["Compte des excédents de caisse", /^7/]] as const) {
    const liste = page.getByLabel(champ);
    if (!(await liste.inputValue())) await liste.selectOption({ label: (await liste.locator("option").allTextContents()).find((o) => debut.test(o))! });
  }
  const caisseReglages = page.getByRole("region", { name: "Caisse", exact: true });
  if (await caisseReglages.getByRole("button", { name: "Enregistrer" }).isEnabled()) {
    await caisseReglages.getByRole("button", { name: "Enregistrer" }).click();
    await toast(page, "Paramètres de trésorerie enregistrés");
  }

  obs.etape("un mouvement, deux contreparties");
  await page.goto("/treasury/transactions");
  await page.getByRole("button", { name: "Mouvement de trésorerie" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Compte de trésorerie").selectOption({ label: `${BANQUE} (Banque)` });
  await d.getByLabel("Libellé").fill("Frais de compte et timbres");
  await d.getByLabel("Référence").fill(`FRAIS-${RUN}`);
  await d.getByRole("button", { name: "Ajouter une ligne" }).click();
  await choisirCompte(page, "Contrepartie, ligne 1", /^6/);
  await choisirCompte(page, "Contrepartie, ligne 2", /^6/);
  await expect(d.getByLabel("Contrepartie, ligne 1").locator("option").filter({ hasText: new RegExp(`^(401|411|${GL_BANQUE}|${GL_CAISSE})`) }), "clients, fournisseurs et trésorerie exclus").toHaveCount(0);
  await d.getByLabel("Montant, ligne 1").fill("12 000");
  await d.getByLabel("Montant, ligne 2").fill("3 000");
  await expect(d.getByTestId("mv-total")).toContainText(/15.000/);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "Mouvement enregistré et comptabilisé");
  await page.getByTestId("treasury-movement-row").filter({ hasText: `FRAIS-${RUN}` }).getByRole("button", { name: "Frais de compte et timbres" }).click();
  const fiche = page.getByRole("dialog");
  await expect(fiche.getByTestId("document-detail").getByRole("row")).toHaveCount(3);
  await expect(fiche.getByTestId("journal-entry-preview")).toContainText("Équilibrée");
  await page.keyboard.press("Escape");

  obs.etape("virement vers la caisse avec commission");
  await page.getByRole("button", { name: "Virement entre comptes" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Compte débité").selectOption({ label: BANQUE });
  await d.getByLabel("Compte crédité").selectOption({ label: CAISSE });
  await d.getByLabel("Montant").fill("200000");
  await d.getByLabel("Référence").fill(`APPRO-${RUN}`);
  await d.getByRole("button", { name: "Ajouter des frais" }).click();
  await choisirCompte(page, "Contrepartie", /^6/);
  await d.getByLabel("Frais TTC").fill("1000");
  await d.getByRole("button", { name: "Enregistrer le virement" }).click();
  await toast(page, "Virement enregistré et comptabilisé");
  await expect(page.getByTestId("treasury-movement-row").filter({ hasText: `APPRO-${RUN}` })).toHaveCount(3);

  obs.etape("relevé importé : références et montants sûrs rapprochés seuls");
  await creerClient(page, CLIENT);
  await rapprochement(page);
  await page.getByRole("button", { name: "Importer un relevé" }).click();
  d = page.getByRole("dialog");
  const csv = `Date;Libellé;Débit;Crédit;Référence\r\n${jour};FRAIS ET TIMBRES;15 000,00;;FRAIS-${RUN}\r\n${jour};RETRAIT ESPECES AGENCE;201 000,00;;\r\n${jour};VIR RECU MINE DE HOUNDE;;350 000,00;VR-${RUN}\r\n`;
  await d.getByLabel("Fichier du relevé").setInputFiles({ name: `releve-coris-${RUN}.csv`, mimeType: "text/csv", buffer: Buffer.from("﻿" + csv, "utf-8") });
  await d.getByLabel("Solde initial").fill("5000000");
  await d.getByLabel("Solde final du relevé").fill("5134000");
  await expect(d.getByTestId("statement-balance-check")).toContainText("relevé équilibré");
  await d.getByRole("button", { name: "Importer et rapprocher" }).click();
  const lignes = page.getByTestId("statement-line");
  await expect(lignes).toHaveCount(3);
  await expect(lignes.filter({ hasText: "FRAIS ET TIMBRES" })).toContainText("Rapprochée");

  obs.etape("retrait et commission : une ligne de banque, deux mouvements");
  const retrait = lignes.filter({ hasText: "RETRAIT ESPECES AGENCE" });
  if (await retrait.getByRole("button", { name: "Rapprocher" }).count()) {
    await retrait.getByRole("button", { name: "Rapprocher" }).click();
    d = page.getByRole("dialog");
    const proposition = d.getByTestId("match-suggestion").filter({ hasText: /Même référence, 2 mouvements/ });
    await expect(proposition).toHaveCount(1);
    await proposition.click();
    await toast(page, "Ligne rapprochée");
  }
  await expect(retrait).toContainText("2 mouvements");

  obs.etape("la ligne d'un client ouvre son acompte prérempli, puis se rapproche seule");
  await lignes.filter({ hasText: "VIR RECU MINE DE HOUNDE" }).getByRole("button", { name: "Comptabiliser" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Acompte client" }).click();
  await expect(page).toHaveURL(/\/receivables\/transactions\?/);
  d = page.getByRole("dialog");
  await expect(d.locator("#advance-amount")).toHaveValue("350000");
  await expect(d.locator("#advance-date")).toHaveValue(aujourdhui());
  await expect(d.locator("#advance-treasury").locator("option:checked")).toContainText(BANQUE);
  await d.locator("#advance-customer").selectOption({ label: CLIENT });
  await d.getByRole("button", { name: "Enregistrer l'acompte" }).click();
  await expect(page).toHaveURL(/\/treasury\/control\?/);
  await expect(page.getByTestId("statement-summary")).toContainText("0 à rapprocher");

  obs.etape("rapprochement validé, rouvert avec un motif, validé de nouveau");
  const valider = async () => {
    await page.getByRole("button", { name: /^Calculer l'état au/ }).click();
    await expect(page.getByTestId("reconciliation-draft")).toBeVisible();
    await page.getByRole("button", { name: /^Valider le rapprochement au/ }).click();
    await expect(page.getByTestId("reconciliation-row").first()).toContainText("Validé");
  };
  await valider();
  await page.getByRole("button", { name: "Rouvrir" }).click();
  await repondreAction(page, "Relevé complémentaire reçu de l'agence");
  await expect(page.getByTestId("reconciliation-row").first()).toContainText("Rouvert");
  await valider();

  obs.etape("une caisse ne devient jamais négative");
  await page.goto("/treasury/transactions");
  await page.getByRole("button", { name: "Mouvement de trésorerie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Compte de trésorerie").selectOption({ label: `${CAISSE} (Caisse)` });
  await d.getByLabel("Libellé").fill("Carburant du groupe électrogène");
  await d.getByLabel("Référence").fill(`CARB-${RUN}`);
  await choisirCompte(page, "Contrepartie", /^6/);
  await d.getByLabel("Montant").fill("900000");
  obs.refusAttendu(/insuffisante/);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await toast(page, "insuffisante");
  await d.getByLabel("Montant").fill("45000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("arrêté de caisse : 500 manquants, motivés et comptabilisés");
  await page.getByRole("tab", { name: "Arrêtés de caisse" }).click();
  await page.getByRole("button", { name: "Nouvel arrêté de caisse" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Caisse", { exact: true }).selectOption({ label: CAISSE });
  await d.getByLabel(/^Nombre de 10.000$/).fill("15");
  await d.getByLabel(/^Nombre de 2.000$/).fill("2");
  await d.getByLabel(/^Nombre de 500$/).fill("1");
  await expect(d.getByTestId("cash-count-summary")).toContainText(/154.500/);
  await expect(d.getByRole("button", { name: "Enregistrer l'arrêté" }), "écart sans motif").toBeDisabled();
  await d.getByLabel("Motif de l'écart *").fill("Pièce de 500 non rendue par la station");
  await d.getByRole("button", { name: "Enregistrer l'arrêté" }).click();
  await toast(page, "Arrêté de caisse enregistré");
  const arrete = page.getByTestId("cash-count-row").filter({ hasText: CAISSE });
  await expect(arrete).toContainText(/ARC-\d{4}-\d{4}/);
  await arrete.getByRole("button", { name: /^ARC-/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Procès-verbal de caisse");
  await page.keyboard.press("Escape");
  await page.goto("/treasury/master-data");
  const solde = page.getByTestId("treasury-account-row").filter({ hasText: CAISSE }).getByTestId("treasury-account-balance");
  await expect.poll(async () => nombre(await solde.innerText())).toBe(154500);

  obs.etape("clôture du mois : points de trésorerie affichés avant de clore");
  await page.goto("/treasury/control?tab=close");
  await expect(page.getByTestId("treasury-close-issues")).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("trésorerie sur téléphone : aucune page ne déborde, le mouvement se saisit", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const route of ["/treasury", "/treasury/transactions", "/treasury/transactions?tab=cash", "/treasury/master-data", "/treasury/reporting", "/treasury/control?tab=reconciliation", "/treasury/control?tab=close", "/treasury/control?tab=limits", "/treasury/settings", "/treasury/settings?tab=reconciliation"]) {
    obs.etape(route);
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), route).toBeLessThanOrEqual(0);
  }
  await page.goto("/treasury/transactions");
  await page.getByRole("button", { name: "Mouvement de trésorerie" }).click();
  const d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une ligne" }).click();
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth), "panneau du mouvement").toBeLessThanOrEqual(0);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
