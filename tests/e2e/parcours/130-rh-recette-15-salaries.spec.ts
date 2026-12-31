import { test, expect, type Browser, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";

/*
 * Recette RH / Paie avec un jeu de données stable, CONSERVÉ après le passage pour que le propriétaire le vérifie
 * à l'écran (société de test « E2E QUOREICH (société de test) ») :
 *   1. les 15 salariés de docs/modele-import-rh-15-employes-sans-matricule.csv importés par « Importer CSV »
 *      (matricules générés, références contrat / service / poste créées depuis l'écran d'import) ;
 *   2. salaire de base de chacun proposé par « Mise à jour CSV » (un mouvement par salarié), approuvé par le second
 *      membre ; mode de règlement renseigné sur la fiche (CDI par virement avec RIB, CDD en espèces) ;
 *   3. cycle de paie de janvier 2027 (seuls les 15 y sont actifs) : lignes générées, approuvé par le second membre, comptabilisé ;
 *   4. paiement : lot de virement (approuvé, fichier bancaire, retours) puis lot en espèces (approuvé, réglé).
 * Le parcours est rejouable : chaque étape déjà faite (salariés présents, salaires posés, cycle existant, lots
 * préparés) est constatée puis sautée. Rien n'est supprimé. Les barèmes de paie utilisés sont ceux de la société
 * de test (saisis par le parcours 95, non officiels).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.setTimeout(30 * 60_000);

const PERIODE = "2027-01";
const DATE_PAIE = "2027-01-31";
const EFFET = "2026-12-01";
const FORMAT = "Format recette RH";

type Salarie = { prenom: string; nom: string; contrat: "CDI" | "CDD"; email: string; poste: string; service: string; embauche: string; salaire: number };

/** Les 15 lignes du fichier du propriétaire, plus le salaire de base de la recette (XOF). */
const SALARIES: Salarie[] = [
  { prenom: "Amadou", nom: "Ouedraogo", contrat: "CDI", email: "amadou.ouedraogo@example.com", poste: "Directeur general", service: "Direction generale", embauche: "2022-01-10", salaire: 1_200_000 },
  { prenom: "Aminata", nom: "Sawadogo", contrat: "CDI", email: "aminata.sawadogo@example.com", poste: "Responsable RH", service: "Ressources humaines", embauche: "2023-02-06", salaire: 650_000 },
  { prenom: "Issa", nom: "Traore", contrat: "CDI", email: "issa.traore@example.com", poste: "Comptable", service: "Finance et comptabilite", embauche: "2023-04-03", salaire: 450_000 },
  { prenom: "Fatoumata", nom: "Zongo", contrat: "CDI", email: "fatoumata.zongo@example.com", poste: "Responsable achats", service: "Achats et logistique", embauche: "2023-06-12", salaire: 550_000 },
  { prenom: "Moussa", nom: "Kaboré", contrat: "CDI", email: "moussa.kabore@example.com", poste: "Technicien maintenance", service: "Maintenance", embauche: "2024-01-15", salaire: 300_000 },
  { prenom: "Awa", nom: "Sanou", contrat: "CDD", email: "awa.sanou@example.com", poste: "Assistante administrative", service: "Administration", embauche: "2026-01-05", salaire: 200_000 },
  { prenom: "Abdoulaye", nom: "Compaoré", contrat: "CDI", email: "abdoulaye.compaore@example.com", poste: "Chef de production", service: "Production", embauche: "2024-03-04", salaire: 500_000 },
  { prenom: "Mariama", nom: "Diallo", contrat: "CDI", email: "mariama.diallo@example.com", poste: "Analyste financier", service: "Finance et comptabilite", embauche: "2024-05-13", salaire: 480_000 },
  { prenom: "Adama", nom: "Ilboudo", contrat: "CDD", email: "adama.ilboudo@example.com", poste: "Magasinier", service: "Achats et logistique", embauche: "2026-02-02", salaire: 180_000 },
  { prenom: "Nafissatou", nom: "Ouattara", contrat: "CDI", email: "nafissatou.ouattara@example.com", poste: "Chargee de recrutement", service: "Ressources humaines", embauche: "2025-01-06", salaire: 400_000 },
  { prenom: "Salif", nom: "Nikiema", contrat: "CDI", email: "salif.nikiema@example.com", poste: "Informaticien", service: "Informatique", embauche: "2025-02-03", salaire: 420_000 },
  { prenom: "Rokia", nom: "Sana", contrat: "CDD", email: "rokia.sana@example.com", poste: "Assistante comptable", service: "Finance et comptabilite", embauche: "2026-04-01", salaire: 220_000 },
  { prenom: "Yacouba", nom: "Bationo", contrat: "CDI", email: "yacouba.bationo@example.com", poste: "Electromecanicien", service: "Maintenance", embauche: "2025-04-07", salaire: 320_000 },
  { prenom: "Mariam", nom: "Kinda", contrat: "CDD", email: "mariam.kinda@example.com", poste: "Operatrice de production", service: "Production", embauche: "2026-06-01", salaire: 150_000 },
  { prenom: "Oumar", nom: "Barry", contrat: "CDD", email: "oumar.barry@example.com", poste: "Agent logistique", service: "Achats et logistique", embauche: "2026-09-01", salaire: 170_000 },
];

const csv = (lignes: string[][]) => Buffer.from("\uFEFF" + lignes.map((l) => l.map((v) => `"${v.replace(/"/g, '""')}"`).join(",")).join("\r\n"), "utf-8");
const montant = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/\u202f|\u00a0/g, " ");
/** RIB fictif et stable par salarié (recette uniquement). */
const rib = (i: number) => `BF042 01001 0001234567${String(10 + i).padStart(2, "0")} 25`;
/** Texte d'une ligne, espaces insécables (format fr-FR des montants) ramenés à des espaces simples. */
const texte = async (l: import("@playwright/test").Locator) => (await l.innerText()).replace(/\s+/g, " ");
const toast = (page: Page, texte: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();

async function annuaire(page: Page, recherche: string) {
  await page.goto("/hr/employees");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Rechercher…").fill(recherche);
  return page.getByRole("table", { name: "Employés" });
}
const ligneDe = (page: Page, s: Salarie) => page.getByRole("table", { name: "Employés" }).getByRole("row").filter({ hasText: s.prenom }).filter({ hasText: s.nom });

async function assurerReference(page: Page, kind: string, code: string, libelle: string,
  masse?: { champ: string; valeurs: string }) {
  await page.goto("/hr/settings");
  await page.getByRole("tab", { name: "Référentiels et mouvements" }).click();
  await page.waitForLoadState("networkidle");
  await page.getByPlaceholder("Rechercher (code, libellé)…").fill(code);
  if (await page.getByRole("table", { name: "Valeurs des référentiels RH" }).getByRole("cell", { name: code, exact: true }).count()) return;
  await page.getByLabel("Référentiel", { exact: true }).selectOption(kind);
  await page.getByLabel("Code", { exact: true }).fill(code);
  await page.getByLabel("Libellé", { exact: true }).fill(libelle);
  if (masse) {
    await page.getByLabel("Champ modifiable en masse").selectOption(masse.champ);
    await page.getByLabel("Valeurs autorisées (une par ligne : valeur | libellé)").fill(masse.valeurs);
  }
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Référentiel RH enregistré")).toBeVisible();
}

/** Le second membre approuve tous les mouvements en attente des salariés donnés. */
/** `exiger` = false : salarié sans mouvement en attente accepté (reprise d'un passage interrompu). */
async function approuverMouvements(browser: Browser, baseURL: string | undefined, noms: string[], exiger = true) {
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  for (const n of noms) {
    await annuaire(pa, n);
    await pa.getByRole("button", { name: `Mouvements RH de ${n}`, exact: true }).click();
    const m = pa.getByRole("dialog");
    const approuver = m.getByRole("button", { name: "Approuver", exact: true });
    if (exiger) await expect(approuver.first(), `mouvement en attente pour ${n}`).toBeVisible();
    else await approuver.first().waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);
    while (await approuver.count()) {
      const avant = await approuver.count();
      await approuver.first().click();
      await expect(approuver).toHaveCount(avant - 1);
    }
    await pa.keyboard.press("Escape");
    await expect(m).toHaveCount(0);
  }
  await ctx.close();
}

test("RH / Paie : recette sur 15 salariés, données conservées", async ({ page, browser, baseURL }, testInfo) => {
  const obs = surveiller(page);

  obs.etape("second membre : approbateur RH");
  await assurerRoleApprobateur(browser, baseURL, page, "Approbateur RH");

  obs.etape("import des 15 salariés (sauté s'ils sont déjà là)");
  await annuaire(page, "example.com");
  const presents: Salarie[] = [];
  for (const s of SALARIES) {
    await page.getByLabel("Rechercher…").fill(`${s.prenom} ${s.nom}`);
    await page.waitForTimeout(150);
    if (await ligneDe(page, s).count()) presents.push(s);
  }
  const aImporter = SALARIES.filter((s) => !presents.includes(s));
  if (aImporter.length) {
    await page.getByLabel("Rechercher…").fill("");
    await page.getByRole("button", { name: "Importer CSV" }).click();
    const d = page.getByRole("dialog");
    await d.locator('input[type="file"]').setInputFiles({
      name: "modele-import-rh-15-employes-sans-matricule.csv", mimeType: "text/csv",
      buffer: csv([["matricule", "first_name", "last_name", "contract_type", "email", "phone", "job_title", "department", "hire_date"],
        ...aImporter.map((s) => ["", s.prenom, s.nom, s.contrat, s.email, "", s.poste, s.service, s.embauche])]),
    });
    await expect(d.getByText(/lignes importables/)).toBeVisible();
    // Contrats, services et postes absents du référentiel : créés depuis l'écran d'import (droit RH requis).
    const creer = d.getByRole("button", { name: /^Créer les \d+ références manquantes$/ });
    if (await creer.waitFor({ state: "visible", timeout: 8_000 }).then(() => true, () => false)) {
      await creer.click();
      await expect(creer).toHaveCount(0);
    }
    await expect(d.getByText(new RegExp(`${aImporter.length} lignes importables · 0 à corriger`))).toBeVisible();
    await d.getByRole("button", { name: "Simuler l’import" }).click();
    await expect(d.getByRole("status")).toContainText(`${aImporter.length} ligne(s) acceptée(s), 0`);
    await d.getByRole("button", { name: `Importer ${aImporter.length} salarié(s)` }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await annuaire(page, "example.com");
  for (const s of SALARIES) {
    await page.getByLabel("Rechercher…").fill(`${s.prenom} ${s.nom}`);
    await expect(ligneDe(page, s), `${s.prenom} ${s.nom} est dans l'annuaire`).toHaveCount(1);
    await expect(ligneDe(page, s)).toContainText(s.contrat);
  }

  obs.etape("salaires de base : mouvements proposés par « Mise à jour CSV »");
  await assurerReference(page, "movement_type", "revision-salaire", "Révision de salaire");
  await assurerReference(page, "reason_code", "salaire-contractuel", "Salaire contractuel");
  await annuaire(page, "");
  const matricules = new Map<Salarie, string>();
  const sansSalaire: Salarie[] = [];
  for (const s of SALARIES) {
    await page.getByLabel("Rechercher…").fill(`${s.prenom} ${s.nom}`);
    const ligne = ligneDe(page, s);
    matricules.set(s, (await ligne.getByRole("cell").nth(1).innerText()).trim());
    if (!(await texte(ligne)).includes(montant(s.salaire))) sansSalaire.push(s);
  }
  if (sansSalaire.length) {
    // Reprise : un passage interrompu a pu laisser des mouvements de salaire en attente. Ils sont approuvés d'abord.
    await approuverMouvements(browser, baseURL, sansSalaire.map((x) => `${x.prenom} ${x.nom}`), false);
    await annuaire(page, "");
    for (const x of [...sansSalaire]) {
      await page.getByLabel("Rechercher…").fill(`${x.prenom} ${x.nom}`);
      if ((await texte(ligneDe(page, x))).includes(montant(x.salaire))) sansSalaire.splice(sansSalaire.indexOf(x), 1);
    }
  }
  if (sansSalaire.length) {
    await page.getByLabel("Rechercher…").fill("");
    await page.getByRole("button", { name: "Mise à jour CSV" }).click();
    const d = page.getByRole("dialog");
    await d.locator('input[type="file"]').setInputFiles({
      name: "recette-rh-salaires.csv", mimeType: "text/csv",
      buffer: csv([["matricule", "movement_type", "effective_date", "reason_code", "reason", "base_salary"],
        ...sansSalaire.map((s) => [matricules.get(s)!, "revision-salaire", EFFET, "salaire-contractuel", "Salaire contractuel de la recette RH", String(s.salaire)])]),
    });
    await d.getByRole("button", { name: "Simuler", exact: true }).click();
    await expect(d.getByText(/Simulation serveur/)).toContainText(`${sansSalaire.length} acceptée(s)`);
    await d.getByRole("button", { name: `Appliquer ${sansSalaire.length} mise(s) à jour` }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    obs.etape("salaires approuvés par le second membre");
    await approuverMouvements(browser, baseURL, sansSalaire.map((x) => `${x.prenom} ${x.nom}`));
  }
  await annuaire(page, "");
  for (const s of SALARIES) {
    await page.getByLabel("Rechercher…").fill(`${s.prenom} ${s.nom}`);
    await expect(ligneDe(page, s), `salaire de ${s.prenom} ${s.nom}`).toContainText(montant(s.salaire));
  }

  obs.etape("mode de règlement : CDI par virement (RIB), CDD en espèces");
  for (const [i, s] of SALARIES.entries()) {
    await page.getByLabel("Rechercher…").fill(`${s.prenom} ${s.nom}`);
    const ligne = ligneDe(page, s);
    if (s.contrat === "CDI" && (await texte(ligne)).includes(rib(i))) continue;
    await ligne.getByRole("button", { name: "Modifier" }).click();
    const fiche = page.getByRole("dialog");
    const mode = fiche.getByLabel("Mode de règlement");
    if (s.contrat === "CDD" && (await mode.inputValue()) === "cash") {
      await fiche.getByRole("button", { name: "Annuler" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      continue;
    }
    if (s.contrat === "CDI") {
      await mode.selectOption("bank_transfer");
      await fiche.getByLabel("Compte bancaire").fill(rib(i));
    } else {
      await mode.selectOption("cash");
    }
    await fiche.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  obs.etape("autres salariés actifs (restes des parcours précédents) sortis par mouvement groupé approuvé");
  // Un cycle paie tous les salariés actifs : seuls les 15 de la recette doivent l'être. Les autres sont passés
  // « Inactif » par le chemin métier (comme le parcours 95), leurs fiches restent en base.
  await assurerReference(page, "movement_type", "sortie-e2e", "Sortie E2E", { champ: "status", valeurs: "inactive | Inactif" });
  await assurerReference(page, "reason_code", "fin-e2e", "Fin de recette E2E");
  await annuaire(page, "");
  const recette = new Set(SALARIES.map((x) => `${x.prenom} ${x.nom}`));
  const autres: string[] = [];
  for (;;) {
    const actifs = page.getByRole("table", { name: "Employés" }).getByRole("row")
      .filter({ has: page.getByRole("cell", { name: "Actif", exact: true }) });
    for (let i = 0; i < await actifs.count(); i += 1) {
      const n = (await actifs.nth(i).getByRole("checkbox").getAttribute("aria-label"))!.replace(/^Sélectionner /, "");
      if (recette.has(n) || autres.includes(n)) continue;
      await actifs.nth(i).getByRole("checkbox").check();
      autres.push(n);
    }
    const suivante = page.getByRole("button", { name: "Page suivante" });
    if (await suivante.isDisabled()) break;
    await suivante.click();
  }
  if (autres.length) {
    await page.getByRole("button", { name: `Mouvement (${autres.length})` }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Action paramétrée").selectOption({ label: "Sortie E2E · status" });
    await d.getByLabel("Sortie E2E").selectOption({ label: "Inactif" });
    await d.getByLabel("Motif paramétré").selectOption({ label: "Fin de recette E2E" });
    await d.getByLabel("Commentaire obligatoire").fill(`Recette RH 15 salariés : salariés des parcours précédents retirés (${RUN})`);
    await d.getByRole("button", { name: "Soumettre les mouvements" }).click();
    await expect(toast(page, "Mouvements groupés soumis à approbation")).toBeVisible();
    await approuverMouvements(browser, baseURL, autres);
  }
  testInfo.annotations.push({ type: "salariés sortis", description: `${autres.length} : ${autres.join(", ")}` });

  obs.etape(`cycle de paie ${PERIODE}`);
  await page.goto("/hr/payroll");
  await page.waitForLoadState("networkidle");
  const cycle = page.locator("tr").filter({ hasText: PERIODE });
  if ((await cycle.count()) === 0) {
    await page.getByRole("button", { name: "Nouveau cycle" }).click();
    const c = page.getByRole("dialog");
    await c.getByLabel("Période (AAAA-MM)").fill(PERIODE);
    await c.getByLabel("Date de paie").fill(DATE_PAIE);
    await c.getByRole("button", { name: "Créer" }).click();
    await expect(toast(page, "Cycle de paie créé")).toBeVisible();
  }
  await expect(cycle).toHaveCount(1);
  await cycle.getByRole("button", { name: "Ouvrir" }).click();
  let r = page.getByRole("dialog");
  const generer = r.getByRole("button", { name: "Générer les lignes" });
  await expect(r.getByRole("tab", { name: /^Lignes \(\d+\)/ })).toBeVisible();
  if (await r.getByRole("tab", { name: "Lignes (0)" }).count()) {
    await expect(generer).toBeEnabled();
    await generer.click();
    await expect(r.getByRole("tab", { name: /^Lignes \([1-9]/ })).toBeVisible();
  }
  await r.getByRole("tab", { name: /^Lignes/ }).click();
  for (const s of SALARIES) {
    await expect(r.locator("tr").filter({ hasText: s.prenom }).filter({ hasText: s.nom }), `ligne de paie de ${s.prenom} ${s.nom}`).toContainText(montant(s.salaire));
  }

  // Étapes pilotées par le statut affiché dans la liste des cycles (Brouillon → Approuvé → Comptabilisé).
  await page.keyboard.press("Escape");
  await page.goto("/hr/payroll");
  await page.waitForLoadState("networkidle");
  if ((await texte(cycle)).includes("Brouillon")) {
    obs.etape("cycle approuvé par le second membre");
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payroll");
    await pa.locator("tr").filter({ hasText: PERIODE }).getByRole("button", { name: "Ouvrir" }).click();
    const approuver = pa.getByRole("dialog").getByRole("button", { name: "Approuver" });
    await expect(approuver).toBeEnabled();
    await approuver.click();
    await pa.getByRole("alertdialog").getByRole("button", { name: /Approuver|Confirmer/ }).click();
    await expect(toast(pa, "Cycle approuvé")).toBeVisible();
    await ctx.close();
    await page.reload();
    await page.waitForLoadState("networkidle");
  }
  await page.locator("tr").filter({ hasText: PERIODE }).getByRole("button", { name: "Ouvrir" }).click();
  r = page.getByRole("dialog");
  if (!(await texte(cycle)).includes("Comptabilis")) {
    obs.etape("comptabilisation du cycle");
    const comptabiliser = r.getByRole("button", { name: "Comptabiliser" });
    await expect(comptabiliser).toBeEnabled();
    await comptabiliser.click();
    await page.getByRole("alertdialog").getByRole("button", { name: /Comptabiliser|Confirmer/ }).click();
    await expect(toast(page, "Cycle comptabilisé")).toBeVisible();
  }

  obs.etape("bulletin du directeur général, PDF joint au rapport");
  await r.getByRole("tab", { name: /^Lignes/ }).click();
  await r.locator("tr").filter({ hasText: "Amadou" }).filter({ hasText: "Ouedraogo" }).getByRole("button", { name: "Bulletin" }).click();
  const bulletin = page.getByRole("dialog", { name: /Bulletin de paie · Amadou Ouedraogo/ });
  await expect(bulletin).toBeVisible();
  const [pdf] = await Promise.all([page.waitForEvent("download"), bulletin.getByRole("button", { name: "PDF" }).click()]);
  await testInfo.attach("bulletin-amadou-ouedraogo.pdf", { path: await pdf.path(), contentType: "application/pdf" });

  obs.etape("paiement par virement : format, lot, approbation, fichier, retours");
  await page.goto("/hr/payments");
  await page.getByRole("tab", { name: "Formats de fichier bancaire" }).click();
  await page.waitForLoadState("networkidle");
  if (!(await page.getByRole("table", { name: "Formats de fichier bancaire" }).getByRole("row").filter({ hasText: FORMAT }).count())) {
    await page.getByLabel("Code du format").fill("recette-rh");
    await page.getByLabel("Libellé du format").fill(FORMAT);
    await page.getByRole("button", { name: "Ajouter le format" }).click();
    await expect(page.getByRole("table", { name: "Formats de fichier bancaire" }).getByRole("row").filter({ hasText: FORMAT })).toHaveCount(1);
  }
  await page.getByRole("tab", { name: "Lots de paiement" }).click();
  await page.waitForLoadState("networkidle");
  const cycles = page.getByLabel("Cycle comptabilisé");
  const payeur = page.getByLabel("Compte de trésorerie payeur");
  const virement = page.locator("article").filter({ hasText: FORMAT }).filter({ hasText: "Amadou" }).first();
  if (!(await virement.count())) {
    await cycles.selectOption(await cycles.locator("option", { hasText: new RegExp(`^${PERIODE} `) }).getAttribute("value") ?? "");
    await payeur.selectOption(await payeur.locator("option", { hasText: /· banque$/ }).first().getAttribute("value") ?? "");
    await page.getByLabel("Format de fichier").selectOption({ label: FORMAT });
    await page.getByLabel("Référence (facultative)").fill(`SALAIRES ${PERIODE}`);
    await page.getByRole("button", { name: "Préparer le lot" }).click();
    await expect(virement).toContainText("En préparation");
  }
  for (const [i, s] of SALARIES.entries()) if (s.contrat === "CDI") await expect(virement, `virement de ${s.prenom} ${s.nom}`).toContainText(rib(i));
  if ((await virement.innerText()).includes("En préparation")) {
    const numero = (await virement.locator("strong").first().innerText()).trim();
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payments");
    const l = pa.locator("article").filter({ hasText: numero }).first();
    await l.getByRole("button", { name: "Approuver le lot" }).click();
    await expect(l).toContainText("Approuvé");
    await ctx.close();
    await page.reload();
    await page.getByRole("tab", { name: "Lots de paiement" }).click();
  }
  const telecharger = virement.getByRole("button", { name: "Générer et télécharger le fichier" });
  if (await telecharger.count()) {
    const [fichier] = await Promise.all([page.waitForEvent("download"), telecharger.click()]);
    await testInfo.attach(`virement-${fichier.suggestedFilename()}`, { path: await fichier.path() });
    await expect(virement).toContainText("Émis à la banque");
  }
  if (await virement.getByRole("button", { name: "Tout marquer payé" }).count()) {
    await virement.getByRole("button", { name: "Tout marquer payé" }).click();
    await virement.getByRole("button", { name: "Enregistrer les retours" }).click();
  }
  await expect(virement).toContainText("Clôturé");

  obs.etape("paiement en espèces des CDD : lot de caisse approuvé puis réglé");
  const especes = page.locator("article").filter({ hasText: "Espèces" }).filter({ hasText: "Sanou" }).first();
  if (!(await especes.count())) {
    await cycles.selectOption(await cycles.locator("option", { hasText: new RegExp(`^${PERIODE} `) }).getAttribute("value") ?? "");
    await payeur.selectOption(await payeur.locator("option", { hasText: /· caisse$/ }).first().getAttribute("value") ?? "");
    await page.getByRole("button", { name: "Préparer le lot" }).click();
    await expect(especes).toContainText("En préparation");
  }
  for (const s of SALARIES.filter((x) => x.contrat === "CDD")) await expect(especes, `espèces : ${s.prenom} ${s.nom}`).toContainText(s.nom);
  if ((await especes.innerText()).includes("En préparation")) {
    const numero = (await especes.locator("strong").first().innerText()).trim();
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payments");
    const l = pa.locator("article").filter({ hasText: numero }).first();
    await l.getByRole("button", { name: "Approuver le lot" }).click();
    await expect(l).toContainText("Approuvé");
    await ctx.close();
    await page.reload();
    await page.getByRole("tab", { name: "Lots de paiement" }).click();
  }
  if (await especes.getByRole("button", { name: "Tout marquer payé" }).count()) {
    // Une caisse ne devient jamais négative (V514) : elle est approvisionnée par la banque avant de payer.
    const caisse = (await especes.innerText()).match(/paie \d{4}-\d{2} · (.+?) · Espèces/)?.[1] ?? "";
    await page.goto("/treasury/transactions");
    await page.getByRole("button", { name: "Virement entre comptes" }).click();
    const v = page.getByRole("dialog");
    const banque = v.getByLabel("Compte débité").locator("option", { hasText: /Banque/ }).first();
    await v.getByLabel("Compte débité").selectOption(await banque.getAttribute("value") ?? "");
    await v.getByLabel("Compte crédité").selectOption({ label: caisse });
    await v.getByLabel("Montant").fill("1000000");
    await v.getByLabel("Référence").fill(`PAIE-${RUN}`);
    await v.getByRole("button", { name: "Enregistrer le virement" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Virement enregistré et comptabilisé" }).first()).toBeVisible();
    await page.goto("/hr/payments");
    await page.getByRole("tab", { name: "Lots de paiement" }).click();
    await especes.getByRole("button", { name: "Tout marquer payé" }).click();
    await especes.getByRole("button", { name: "Enregistrer les règlements" }).click();
  }
  await expect(especes).toContainText("Clôturé");

  obs.etape("rapport RH de la période");
  await page.goto("/hr/reporting");
  await page.getByLabel("Période", { exact: true }).fill(PERIODE);
  await expect(page.getByRole("table", { name: "Impôt sur salaires par salarié" })).toContainText("Ouedraogo");

  testInfo.annotations.push({ type: "données conservées", description: `15 salariés, cycle ${PERIODE}, lots de paiement — passage ${RUN}` });
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
