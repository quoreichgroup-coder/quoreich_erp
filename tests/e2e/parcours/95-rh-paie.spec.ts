import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { alimenterCaisse, pageApprobateur } from "./actions";

/*
 * RH et paie (V80–V102) : règles de paie de la société saisies puis confirmées ; référentiels (contrat, service)
 * gérés dans Paramètres RH ; salarié créé avec des valeurs du référentiel (libellés affichés, devise des règles
 * de paie) ; cycle de paie créé, lignes générées, approuvé par le second membre (le préparateur ne peut pas
 * approuver son propre cycle), puis comptabilisé ; enfin payé (V154) : format de fichier bancaire, lot de virement
 * préparé, approuvé par le second membre, fichier téléchargé, retour bancaire, lot clôturé. Une période lointaine
 * unique par passage.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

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
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Référentiel RH enregistré" }).first()).toBeVisible();
}

/**
 * Chaque cycle paie tous les salariés actifs de la société. Les passages précédents laissaient leurs salariés
 * « Paie… » actifs, dont d'anciens payés par virement sans RIB : le lot de virement était alors refusé pour eux.
 * Ils sont retirés au début de chaque passage par le chemin métier : mouvement groupé « Statut = Inactif » daté
 * du jour, approuvé salarié par salarié par le second membre (le créateur ne peut pas approuver). La période
 * de paie du passage étant lointaine, ils n'y sont plus présents. Les données sont conservées.
 */
async function retirerAnciensSalaries(page: Page, browser: import("@playwright/test").Browser, baseURL: string | undefined, nom: string) {
  await assurerReference(page, "movement_type", "sortie-e2e", "Sortie E2E", { champ: "status", valeurs: "inactive | Inactif" });
  await assurerReference(page, "reason_code", "fin-e2e", "Fin de recette E2E");
  const anciens = page.getByRole("table", { name: "Employés" }).getByRole("row")
    .filter({ hasText: /Paie/ }).filter({ has: page.getByRole("cell", { name: "Actif", exact: true }) }).filter({ hasNotText: nom });
  const lire = async () => {
    await page.goto("/hr/employees");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Rechercher…").fill("Paie");
    const trouves: string[] = [];
    for (let i = 0; i < await anciens.count(); i += 1) {
      const case_ = anciens.nth(i).getByRole("checkbox");
      trouves.push((await case_.getAttribute("aria-label"))!.replace(/^Sélectionner /, ""));
    }
    return trouves;
  };
  let noms = await lire();
  if (noms.length === 0) return;
  // Un passage interrompu laisse des mouvements en attente ; la base en refuse un second (doublon). Approuvés d'abord.
  await approuverMouvements(browser, baseURL, noms, false);
  noms = await lire();
  if (noms.length === 0) return;
  for (const n of noms) await page.getByRole("checkbox", { name: `Sélectionner ${n}`, exact: true }).check();
  await page.getByRole("button", { name: `Mouvement (${noms.length})` }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Action paramétrée").selectOption({ label: "Sortie E2E · status" });
  await d.getByLabel("Sortie E2E").selectOption({ label: "Inactif" });
  await d.getByLabel("Motif paramétré").selectOption({ label: "Fin de recette E2E" });
  await d.getByLabel("Commentaire obligatoire").fill(`Salariés des passages précédents retirés (${RUN})`);
  await d.getByRole("button", { name: "Soumettre les mouvements" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Mouvements groupés soumis à approbation" }).first()).toBeVisible();

  await approuverMouvements(browser, baseURL, noms, true);
  expect(await lire(), "plus aucun ancien salarié actif").toEqual([]);
}

/** Le second membre approuve les mouvements en attente de ces salariés ; `attendus` : chacun doit en avoir un. */
async function approuverMouvements(browser: import("@playwright/test").Browser, baseURL: string | undefined, noms: string[], attendus: boolean) {
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/hr/employees");
  await pa.waitForLoadState("networkidle");
  // Quinze salariés par page : sans ce filtre, les anciens peuvent être sur la page suivante.
  await pa.getByLabel("Rechercher…").fill("Paie");
  for (const n of noms) {
    await pa.getByRole("button", { name: `Mouvements RH de ${n}`, exact: true }).click();
    const m = pa.getByRole("dialog");
    const approuver = m.getByRole("button", { name: "Approuver", exact: true });
    await expect(m).toBeVisible();
    if (attendus) await expect(approuver.first()).toBeVisible();
    else await expect(m.getByText(/^Chargement de l.historique/)).toHaveCount(0);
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

/** Le second membre approuve la paie : rôle « Approbateur RH » attribué s'il manque. */
/** Axe et section analytiques de la société de test (mêmes codes que le parcours 92), créés s'ils manquent. */
const AXE = "E2EBUD";
const SECTION = "PROD";
async function assurerSection(page: Page) {
  await page.goto("/settings?tab=analytics");
  await expect(page.getByTestId("analytics-panel")).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (!(await page.getByTestId(`axis-tab-${AXE}`).count())) {
    await page.locator("#new-axis-code").fill(AXE);
    await page.locator("#new-axis-name").fill("E2E Centre budgétaire");
    await page.getByTestId("btn-create-axis").click();
    await expect(page.getByTestId(`axis-tab-${AXE}`)).toBeVisible();
  }
  await page.getByTestId(`axis-tab-${AXE}`).click();
  const detail = page.getByTestId(`axis-detail-${AXE}`);
  await expect(detail).toBeVisible();
  if (!(await detail.getByTestId(`value-row-${SECTION}`).count())) {
    await detail.locator("#new-value-code").fill(SECTION);
    await detail.locator("#new-value-name").fill("Production");
    await detail.getByTestId("btn-create-value").click();
    await expect(detail.getByTestId(`value-row-${SECTION}`)).toBeVisible();
  }
}

async function assurerApprobateurPaie(browser: import("@playwright/test").Browser, baseURL: string | undefined, page: Page) {
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/");
  const id = await pa.evaluate(() => {
    const k = Object.keys(localStorage).find((n) => /^sb-.*-auth-token$/.test(n));
    return k ? JSON.parse(localStorage.getItem(k)!)?.user?.id : undefined;
  });
  await ctx.close();
  await page.goto("/settings?tab=roles");
  await page.getByTestId("authz-tab-users").click();
  const rangee = page.getByTestId(`user-row-${id}`);
  await expect(rangee).toBeVisible();
  const detenu = rangee.getByRole("button", { name: /^Retirer Approbateur RH à / });
  if ((await detenu.count()) === 0) {
    const choix = rangee.getByRole("combobox");
    await choix.selectOption(await choix.locator("option", { hasText: /^Approbateur RH$/ }).getAttribute("value") ?? "");
    await expect(detenu).toHaveCount(1);
  }
}

test("RH et paie : règles confirmées, référentiels, salarié, cycle approuvé par un tiers et comptabilisé", async ({ page, browser, baseURL }, testInfo) => {
  // Parcours le plus long (cycle, bulletins, lots de paiement) : 180 s ne suffisent pas sur un poste chargé.
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const annee = 6000 + (Math.floor(Date.now() / 60000) % 900);
  const periode = `${annee}-03`;
  const nom = `Paie${RUN.replace(/[^A-Za-z0-9]/g, "")}`;

  obs.etape("règles de paie de la société, puis confirmation");
  await page.goto("/hr/settings");
  const regles = page.getByRole("region", { name: "Barèmes de paie par pays", exact: true });
  await expect(regles).toBeVisible();
  await page.waitForLoadState("networkidle");
  await regles.getByLabel("Code pays (ISO 3166-1 alpha-2)").fill("BF");
  await regles.getByLabel("Devise (ISO 4217)").fill("XOF");
  await regles.getByLabel("Cotisation salariale (%)").fill("5.5");
  await regles.getByLabel("Cotisation employeur (%)").fill("16");
  await regles.getByLabel("Date d’effet").fill("2026-01-01");
  await regles.getByLabel("Source officielle / référence juridique").fill(`Barème de recette E2E ${RUN} (non officiel)`);
  await regles.getByLabel("Limite supérieure 1 (vide = sans limite)").fill("");
  await regles.getByLabel("Taux marginal (%)").first().fill("10");
  for (let n = await regles.getByRole("button", { name: /^Supprimer la tranche/ }).count(); n > 0; n--) {
    await regles.getByRole("button", { name: /^Supprimer la tranche/ }).last().click();
  }
  await regles.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Barèmes enregistrés" }).first()).toBeVisible();
  await regles.getByRole("button", { name: "Confirmer les barèmes" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Barèmes confirmés" }).first()).toBeVisible();

  obs.etape("référentiels : contrat et service");
  await assurerReference(page, "contract_type", "cdi", "CDI");
  await assurerReference(page, "department", "finance-e2e", "Finance E2E");

  obs.etape("salarié créé depuis les référentiels");
  await page.goto("/hr/employees");
  await page.getByRole("button", { name: /Nouvel employé|Créer un employé/ }).first().click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Contrat *").selectOption({ label: "CDI" });
  await d.getByLabel("Prénom *").fill("Awa");
  await d.getByLabel("Nom *", { exact: true }).fill(nom);
  await d.getByLabel("Service").selectOption({ label: "Finance E2E" });
  await d.getByLabel(/Salaire de base \(XOF\)/).fill("300000");
  await d.getByLabel("Compte bancaire").fill("BF042 01001 000123456789 25");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Employé enregistré" }).first()).toBeVisible();
  // L'annuaire est paginé par 15 (HRP-UI-02) : le nouveau salarié peut être sur une autre page.
  await page.getByLabel("Rechercher…").fill(nom);
  const ligne = page.locator("tr").filter({ hasText: nom });
  await expect(ligne).toContainText("Finance E2E");
  await expect(ligne).toContainText("CDI");

  obs.etape("second salarié payé en espèces (V173), sans RIB");
  await page.getByRole("button", { name: /Nouvel employé|Créer un employé/ }).first().click();
  const d2 = page.getByRole("dialog");
  await d2.getByLabel("Contrat *").selectOption({ label: "CDI" });
  await d2.getByLabel("Prénom *").fill("Issa");
  await d2.getByLabel("Nom *", { exact: true }).fill(nom);
  await d2.getByLabel("Service").selectOption({ label: "Finance E2E" });
  await d2.getByLabel(/Salaire de base \(XOF\)/).fill("100000");
  await d2.getByLabel("Mode de règlement").selectOption("cash");
  await d2.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("tr").filter({ hasText: nom })).toHaveCount(2);

  obs.etape("dossier du salarié : contrat joint (V174)");
  await page.locator("tr").filter({ hasText: nom }).filter({ hasText: "Awa" }).getByRole("button", { name: "Modifier" }).click();
  const fiche = page.getByRole("dialog");
  const dossier = fiche.getByRole("region", { name: "Dossier du salarié" });
  await dossier.getByTestId("attachment-file").setInputFiles({ name: `contrat-${nom}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% contrat E2E\n") });
  await dossier.getByTestId("attachment-upload").click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Pièce jointe ajoutée" }).first()).toBeVisible();
  await expect(dossier.getByTestId("attachment-row").filter({ hasText: `contrat-${nom}.pdf` })).toBeVisible();
  await fiche.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  obs.etape("ventilation analytique du salarié (V175)");
  await assurerSection(page);
  await page.goto("/hr/employees");
  await page.getByLabel("Rechercher…").fill(nom);
  await page.locator("tr").filter({ hasText: nom }).filter({ hasText: "Awa" }).getByRole("button", { name: "Modifier" }).click();
  const ventilation = page.getByRole("dialog").getByRole("region", { name: "Ventilation analytique du salarié" });
  const axe = ventilation.getByLabel("E2E Centre budgétaire");
  await axe.selectOption({ label: (await axe.locator("option", { hasText: new RegExp(`^${SECTION} `) }).textContent())! });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Ventilation analytique enregistrée" }).first()).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();
  await page.locator("tr").filter({ hasText: nom }).filter({ hasText: "Awa" }).getByRole("button", { name: "Modifier" }).click();
  await expect(page.getByRole("dialog").getByRole("region", { name: "Ventilation analytique du salarié" }).getByLabel("E2E Centre budgétaire"),
    "la section reste enregistrée à la réouverture").not.toHaveValue("");
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  obs.etape("second membre : approbateur RH");
  await assurerApprobateurPaie(browser, baseURL, page);

  obs.etape("salariés des passages précédents retirés (mouvement groupé approuvé par le second membre)");
  await retirerAnciensSalaries(page, browser, baseURL, nom);

  obs.etape("cycle de paie : création et génération des lignes");
  await page.goto("/hr/payroll");
  await page.getByRole("button", { name: "Nouveau cycle" }).click();
  const c = page.getByRole("dialog");
  await c.getByLabel("Période (AAAA-MM)").fill(periode);
  await c.getByLabel("Date de paie").fill(`${periode}-28`);
  await c.getByRole("button", { name: "Créer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Cycle de paie créé" }).first()).toBeVisible();
  const cycle = page.locator("tr").filter({ hasText: periode });
  await cycle.getByRole("button", { name: "Ouvrir" }).click();
  const r = page.getByRole("dialog");
  await r.getByRole("button", { name: "Générer les lignes" }).click();
  await expect(r.getByRole("tab", { name: /^Lignes \([1-9]/ })).toBeVisible();
  await expect(r.getByRole("button", { name: "Approuver" }), "le préparateur n'approuve pas son propre cycle").toBeDisabled();
  await r.getByRole("tab", { name: /^Lignes/ }).click();
  await expect(r.locator("tr").filter({ hasText: nom }).filter({ hasText: "Awa" }), "brut 300 000, cotisation 5,5 %, impôt 10 % : net 255 150").toContainText("255 150");
  await page.keyboard.press("Escape");

  obs.etape("approbation par le second membre");
  {
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payroll");
    await pa.locator("tr").filter({ hasText: periode }).getByRole("button", { name: "Ouvrir" }).click();
    const ra = pa.getByRole("dialog");
    await ra.getByRole("button", { name: "Approuver" }).click();
    await pa.getByRole("alertdialog").getByRole("button", { name: /Approuver|Confirmer/ }).click();
    await expect(pa.locator("[data-sonner-toast]").filter({ hasText: "Cycle approuvé" }).first()).toBeVisible();
    await ctx.close();
  }

  obs.etape("comptabilisation");
  await page.goto("/hr/payroll");
  await page.locator("tr").filter({ hasText: periode }).getByRole("button", { name: "Ouvrir" }).click();
  const rc = page.getByRole("dialog");
  await rc.getByRole("button", { name: "Comptabiliser" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /Comptabiliser|Confirmer/ }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Cycle comptabilisé" }).first()).toBeVisible();

  obs.etape("bulletin de paie du salarié, export PDF");
  await rc.getByRole("tab", { name: /^Lignes/ }).click();
  await rc.locator("tr").filter({ hasText: nom }).filter({ hasText: "Awa" }).getByRole("button", { name: "Bulletin" }).click();
  const bulletin = page.getByRole("dialog", { name: new RegExp(`Bulletin de paie · Awa ${nom}`) });
  await expect(bulletin).toBeVisible();
  // V181 : cumuls de l'année civile jusqu'à la période du bulletin, ce cycle compris.
  const cumuls = bulletin.getByRole("region", { name: "Cumuls de l'année" });
  await expect(cumuls).toContainText(/Cumuls \d{4} \(/);
  await expect(cumuls).toContainText("cycle(s)");
  const [pdf] = await Promise.all([page.waitForEvent("download"), bulletin.getByRole("button", { name: "PDF" }).click()]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);

  obs.etape("paiement : format de fichier bancaire");
  await page.goto("/hr/payments");
  await page.getByRole("tab", { name: "Formats de fichier bancaire" }).click();
  const fmt = `Format E2E ${RUN}`;
  await page.getByLabel("Code du format").fill(`vir-${RUN.toLowerCase()}`);
  await page.getByLabel("Libellé du format").fill(fmt);
  await page.getByRole("button", { name: "Ajouter le format" }).click();
  await expect(page.getByRole("table", { name: "Formats de fichier bancaire" }).getByRole("row").filter({ hasText: fmt })).toHaveCount(1);

  obs.etape("lot de virement préparé par l'auteur");
  await page.goto("/hr/payments");
  await page.getByRole("tab", { name: "Lots de paiement" }).click();
  const cycles = page.getByLabel("Cycle comptabilisé");
  await cycles.selectOption(await cycles.locator("option", { hasText: new RegExp(`^${periode} `) }).getAttribute("value") ?? "");
  const payeur = page.getByLabel("Compte de trésorerie payeur");
  await payeur.selectOption(await payeur.locator("option", { hasText: /· banque$/ }).first().getAttribute("value") ?? "");
  await page.getByLabel("Format de fichier").selectOption({ label: fmt });
  await page.getByLabel("Référence (facultative)").fill(`VIR ${RUN}`);
  await page.getByRole("button", { name: "Préparer le lot" }).click();
  const lot = page.locator("article").filter({ hasText: fmt }).first();
  await expect(lot).toBeVisible();
  await expect(lot).toContainText("En préparation");
  await expect(lot).toContainText("BF042 01001 000123456789 25");

  obs.etape("approbation du lot par le second membre");
  {
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payments");
    const l = pa.locator("article").filter({ hasText: fmt }).first();
    await l.getByRole("button", { name: "Approuver le lot" }).click();
    await expect(l).toContainText("Approuvé");
    await ctx.close();
  }

  obs.etape("fichier bancaire téléchargé par l'auteur");
  await page.reload();
  await page.getByRole("tab", { name: "Lots de paiement" }).click();
  const [fichier] = await Promise.all([page.waitForEvent("download"),
    lot.getByRole("button", { name: "Générer et télécharger le fichier" }).click()]);
  expect(fichier.suggestedFilename()).toMatch(/\.(csv|txt)$/);
  await expect(lot).toContainText("Émis à la banque");

  obs.etape("retour bancaire : ligne payée, lot clôturé");
  await lot.getByRole("button", { name: "Tout marquer payé" }).click();
  await lot.getByRole("button", { name: "Enregistrer les retours" }).click();
  await expect(lot).toContainText("Clôturé");
  await expect(lot).toContainText("Payé");
  // V459 : la ligne payée porte la pièce comptable du règlement et dit que la trésorerie a bougé.
  await expect(lot.getByTestId("payment-piece-1")).toContainText(/pièce [A-Z]{2}-\d{4}-\d+/);
  await expect(lot.getByTestId("payment-piece-1")).toContainText("mouvement de trésorerie enregistré");
  await expect(lot, "le salarié payé en espèces n'est pas dans le virement").not.toContainText(`${nom} Issa`);

  obs.etape("lot en espèces : caisse, sans fichier, soldé après approbation");
  const caisseAlimentee = await alimenterCaisse(page);
  await page.goto("/hr/payments");
  const caisses = page.getByLabel("Compte de trésorerie payeur");
  await cycles.selectOption(await cycles.locator("option", { hasText: new RegExp(`^${periode} `) }).getAttribute("value") ?? "");
  await caisses.selectOption(await caisses.locator("option", { hasText: caisseAlimentee }).first().getAttribute("value") ?? "");
  await expect(page.getByLabel("Format de fichier"), "pas de format pour une caisse").toHaveCount(0);
  await page.getByRole("button", { name: "Préparer le lot" }).click();
  const especes = page.locator("article").filter({ hasText: "Espèces" }).filter({ hasText: `${nom} Issa` }).first();
  await expect(especes).toContainText("En préparation");
  // L'approbateur ne voit pas les noms des salariés du lot : il le retrouve par son numéro.
  const numeroEspeces = (await especes.locator("strong").first().innerText()).trim();
  {
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/payments");
    const l = pa.locator("article").filter({ hasText: numeroEspeces }).first();
    await l.getByRole("button", { name: "Approuver le lot" }).click();
    await expect(l).toContainText("Approuvé");
    await ctx.close();
  }
  await page.reload();
  await page.getByRole("tab", { name: "Lots de paiement" }).click();
  await expect(especes.getByRole("button", { name: /fichier/ }), "aucun fichier bancaire pour des espèces").toHaveCount(0);
  await especes.getByRole("button", { name: "Tout marquer payé" }).click();
  await especes.getByRole("button", { name: "Enregistrer les règlements" }).click();
  await expect(especes).toContainText("Clôturé");

  // V183 : reste dû par salarié (compte collectif 422 ventilé par salarié).
  await page.getByRole("tab", { name: "Soldes dus par salarié" }).click();
  await page.getByLabel("Solde au").fill(`${annee + 1}-12-31`);
  const soldes = page.getByRole("table", { name: "Soldes du net à payer par salarié" });
  await expect(soldes.locator("tr").filter({ hasText: nom }).filter({ hasText: "Issa" }).locator("td").last(), "espèces payées : rien dû").toHaveText("0");

  // V184 : déclarations de la période, construites à partir des cotisations paramétrées.
  await page.goto("/hr/reporting");
  await page.getByLabel("Période", { exact: true }).fill(periode);
  await expect(page.getByRole("status").filter({ hasText: "cycle(s) comptabilisé(s)" })).toContainText(periode);
  await expect(page.getByRole("table", { name: "Impôt sur salaires par salarié" })).toContainText(nom);

  // V458 : règlement de la déclaration. La dette vient du cycle comptabilisé ; un règlement la réduit d'autant.
  obs.etape("règlement de la déclaration de paie");
  const reglementDeclaration = page.getByTestId("payroll-declaration-settlement");
  const lireReste = async (nature: "social" | "tax") => Number((await reglementDeclaration.getByTestId(`declaration-due-${nature}`)
    .locator("td").last().innerText()).replace(/[^0-9,.-]/g, "").replace(",", "."));
  await expect(reglementDeclaration.getByTestId("declaration-due-social")).toBeVisible();
  const nature = (await lireReste("social")) > 0 ? "social" : "tax";
  const resteAvant = await lireReste(nature);
  expect(resteAvant, "le cycle comptabilisé constate une dette de cotisations ou d'impôt").toBeGreaterThan(0);
  await reglementDeclaration.getByLabel("Nature").selectOption(nature);
  await reglementDeclaration.getByLabel("Montant").fill("1");
  await reglementDeclaration.getByLabel("Date", { exact: true }).fill(`${periode}-28`);
  await reglementDeclaration.getByLabel("Référence").fill(`E2E ${periode}`);
  await reglementDeclaration.getByTestId("declaration-pay").click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Règlement enregistré" }).first()).toBeVisible();
  await expect(reglementDeclaration.getByRole("table", { name: "Règlements de la période" })).toContainText(`RGD-${periode}-`);
  await expect.poll(() => lireReste(nature), { message: "le reste dû baisse du règlement" }).toBe(resteAvant - 1);

  // Audit 60, constats d'écran 20 et 23 : le livre de paie, puis le contrôle RH lu sur les pièces réelles.
  obs.etape("livre de paie et contrôle RH sur les pièces du grand livre");
  await page.getByLabel("De", { exact: true }).fill(periode);
  await page.getByLabel("À", { exact: true }).fill(periode);
  const livre = page.getByTestId("payroll-book");
  await expect(livre.getByRole("table", { name: "Livre de paie" })).toContainText(nom);
  await expect(livre.getByTestId("payroll-book-accounts")).toContainText(/pièce PA-/);
  await page.goto("/hr/control");
  const ligneCycle = page.getByTestId(`run-ledger-${periode}`).first();
  await expect(ligneCycle).toContainText(/PA-\d{4}-\d+/);
  await expect(ligneCycle).toContainText("Au grand livre");
  await expect(page.getByTestId("payroll-close-issues")).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
