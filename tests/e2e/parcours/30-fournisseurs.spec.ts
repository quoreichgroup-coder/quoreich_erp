import { test, expect, type Page, type Browser } from "@playwright/test";
import { identifiants, RUN, surveiller, dernierToast, aujourdhui } from "./outils";
import { champ, ligne } from "./champs";
import {
  creerFournisseur, assurerPlanComptable, assurerRoleApprobateur, pageApprobateur, parametresFournisseurs, approuverFactureFournisseur,
} from "./actions";

/*
 * Comptabilité fournisseurs (V41) avec les paramètres de la société de test, appliqués tels qu'ils
 * sont enregistrés : bon de commande requis, réception avant facture, rapprochement à 3 voies
 * (tolérance 2 % / 5 000 XOF). Séparation des tâches : l'auteur saisit, l'approbateur (second
 * membre, rôle Comptable) approuve.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

/** Code TVA 18 % de la société de test (créé au premier passage) : les factures se saisissent par lignes (V72). */
async function assurerTva18(page: Page) {
  await page.goto("/settings?tab=tax");
  await expect(page.locator("#new-tax-code")).toBeVisible();
  if (await page.getByText("TVA18", { exact: true }).count()) return;
  await page.locator("#new-tax-code").fill("TVA18");
  await page.locator("#new-tax-name").fill("TVA 18 %");
  await page.locator("#new-tax-rate").fill("18");
  await page.getByRole("button", { name: "Créer le code" }).click();
  await expect(page.getByText("TVA18", { exact: true }).first()).toBeVisible();
}

async function saisirLigne(d: ReturnType<Page["getByRole"]>, ht: string, tva: string, reprise = false) {
  if (!reprise) {
    await d.getByLabel("Libellé ligne 1").fill("Marchandises");
    await d.getByLabel("Quantité ligne 1").fill("1");
  }
  await d.getByLabel("Prix unitaire ligne 1").fill(ht);
  // Les codes TVA se chargent avec le formulaire : attendre le 18 % avant de lire la liste.
  if (Number(tva) > 0) await expect(d.getByLabel("Code TVA ligne 1").locator("option", { hasText: /18/ }).first()).toBeAttached();
  const codes = await d.getByLabel("Code TVA ligne 1").locator("option").allTextContents();
  const voulu = Number(tva) > 0 ? codes.find((o) => /18/.test(o)) : codes[0];
  await d.getByLabel("Code TVA ligne 1").selectOption({ label: voulu! });
}

// With an order, the form takes over its received, not yet invoiced lines (d3fe254): the line stays linked to the order
// line, so `ht` is then the UNIT price of that line and the 3-way match is checked line by line.
async function nouvelleFacture(page: Page, fournisseur: string, numero: string, ht: string, tva: string, commande?: string) {
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  const d = page.getByRole("dialog");
  await d.locator("select").first().selectOption({ label: fournisseur });
  if (commande) {
    const options = d.getByLabel("Commande d'origine").locator("option");
    await d.getByLabel("Commande d'origine").selectOption(await options.filter({ hasText: commande }).getAttribute("value") ?? "");
    await expect(d.getByLabel("Libellé ligne 1"), "lignes reçues reprises de la commande").not.toHaveValue("");
  }
  await expect(champ(d, "N° facture"), "numéro du fournisseur : jamais prérempli (GAP-021)").toHaveValue("");
  await champ(d, "N° facture").fill(numero);
  await champ(d, "Date").fill(aujourdhui());
  await champ(d, "Échéance").fill(aujourdhui());
  await saisirLigne(d, ht, tva, Boolean(commande));
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
  const f = ligne(page, numero);
  await expect(f).toContainText("Brouillon");
  return f;
}

async function soumettreParAuteur(page: Page, numero: string) {
  const f = ligne(page, numero);
  await f.getByRole("button", { name: "Soumettre" }).click();
  await expect(f).toContainText("Soumise");
  await expect(f.getByTestId("ap-approval-level")).toContainText("vous êtes l'auteur");
  await expect(f.getByRole("button", { name: "Approuver" }), "l'auteur n'approuve pas sa facture").toHaveCount(0);
}

async function exigerDemande(page: Page, actif: boolean): Promise<boolean> {
  await page.goto("/procurement/settings");
  await page.waitForLoadState("networkidle");
  const interrupteur = page.getByRole("switch", { name: "Exiger une demande d'achat approuvée avant la commande" });
  const avant = (await interrupteur.getAttribute("aria-checked")) === "true";
  if (avant !== actif) {
    await interrupteur.click();
    await page.getByRole("button", { name: "Enregistrer", exact: true }).first().click();
    await expect(page.locator("[data-sonner-toast]").last()).toBeVisible();
  }
  return avant;
}

/** Commande directe approuvée par un tiers puis réceptionnée en partie (6 sur 10 à 10 000 XOF). */
async function commandeReceptionnee(page: Page, browser: Browser, base: string | undefined, fournisseur: string) {
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: /Nouvelle commande/i }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Libellé ligne 1").fill("Pièces détachées");
  await d.getByLabel("Quantité ligne 1").fill("10");
  await d.getByLabel("Prix unitaire ligne 1").fill("10000");
  await d.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();

  // La société exige une demande avant commande : assoupli le temps de cette commande directe.
  const exigeait = await exigerDemande(page, false);
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const bc = ligne(page, fournisseur);
  const numero = (await bc.locator("td").nth(1).innerText()).trim();
  await bc.getByRole("button", { name: "Soumettre" }).click();
  await expect(bc).toContainText("En approbation");
  const { ctx, page: pa } = await pageApprobateur(browser, base);
  await pa.goto("/procurement/transactions");
  await pa.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await ligne(pa, fournisseur).getByRole("button", { name: "Approuver" }).click();
  await expect(ligne(pa, fournisseur)).toContainText("Approuvée");
  await ctx.close();
  if (exigeait) await exigerDemande(page, true);

  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: "Nouvelle réception" }).click();
  const r = page.getByRole("dialog");
  await r.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await r.getByLabel("Commande").selectOption(await r.getByLabel("Commande").locator("option").filter({ hasText: numero }).getAttribute("value") ?? "");
  await r.getByLabel("Quantité reçue ligne 1").fill("6");
  await r.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(r).toBeHidden();
  return numero;
}

test("chaîne complète : commande → réception → facture hors tolérance refusée → corrigée → approuvée par un tiers → comptabilisée → payée",
  async ({ page, browser }, testInfo) => {
    const obs = surveiller(page);
    const base = testInfo.project.use.baseURL;
    const fournisseur = `${RUN} Fournisseur chaîne`;
    const numero = `FF-${RUN}-CH`;

    obs.etape("prérequis : plan comptable, paramètres tels qu'enregistrés, fournisseur");
    await assurerPlanComptable(page);
    await assurerTva18(page);
    await parametresFournisseurs(page, "mandatory", true);
    await creerFournisseur(page, fournisseur);

    obs.etape("commande approuvée par un tiers, réception partielle");
    const commande = await commandeReceptionnee(page, browser, base, fournisseur);

    obs.etape("facture au-delà du prix commandé : refusée par le rapprochement à 3 voies");
    obs.refusAttendu(/QG008.*Rapprochement à 3 voies/);
    // 6 received at 10 000: invoiced at 20 000 each (120 000 HT), out of the 2 % / 5 000 XOF tolerance.
    await nouvelleFacture(page, fournisseur, numero, "20000", "21600", commande);
    await expect(ligne(page, numero).getByRole("button", { name: "Soumettre" })).toBeVisible();
    await ligne(page, numero).getByRole("button", { name: "Soumettre" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Rapprochement à 3 voies" })).toBeVisible();
    await expect(ligne(page, numero)).toContainText("Brouillon");

    obs.etape("facture corrigée au prix commandé, soumise ; l'auteur ne peut pas l'approuver");
    // The refusal toast covers the row's buttons and pauses while hovered: move away and let it expire.
    await page.mouse.move(0, 0);
    await page.locator("[data-sonner-toast]").filter({ hasText: "Rapprochement à 3 voies" }).waitFor({ state: "hidden" });
    await ligne(page, numero).getByRole("button", { name: "Modifier" }).click();
    const m = page.getByRole("dialog");
    await expect(m.getByLabel("Quantité ligne 1")).toHaveValue("6");
    await expect(m.getByLabel("Prix unitaire ligne 1")).toHaveValue("20000");
    await m.getByLabel("Prix unitaire ligne 1").fill("10000");
    await m.getByRole("button", { name: "Enregistrer" }).click();
    await expect(m).toBeHidden();
    await soumettreParAuteur(page, numero);

    obs.etape("approbation par un tiers → comptabilisée (601 / 4452 / 401)");
    await approuverFactureFournisseur(browser, base, numero);
    await page.reload();
    await ligne(page, numero).locator("td").nth(1).click();
    const panneau = page.getByRole("dialog", { name: `Facture ${numero}` });
    const ecriture = panneau.getByTestId("journal-entry-preview");
    await expect(ecriture.locator("tbody tr").filter({ hasText: /^601/ })).toContainText("60 000");
    await expect(ecriture.locator("tbody tr").filter({ hasText: /^4452/ })).toContainText("10 800");
    await expect(ecriture.locator("tbody tr").filter({ hasText: /^401/ })).toContainText("70 800");

    // V52 : avoir fournisseur (remise) imputé sur le reste à payer, TVA au taux de la facture.
    obs.etape("avoir fournisseur sur la facture approuvée");
    await panneau.getByRole("button", { name: "Créer un avoir" }).click();
    const av = page.getByRole("dialog", { name: /Avoir fournisseur sur la facture/ });
    await av.getByLabel("Motif (obligatoire)").fill(`Remise commerciale ${RUN}`);
    await av.getByLabel(/Montant HT/).fill("70000");
    await expect(av.getByRole("alert"), "plafonné au HT de la facture").toContainText("HT au plus");
    await av.getByLabel(/Montant HT/).fill("10000");
    await expect(av.getByLabel(/^TVA/)).toHaveValue("1800");
    await av.getByLabel("N° de l'avoir du fournisseur").fill(`AVF-EXT-${RUN}`);
    await av.getByRole("button", { name: "Comptabiliser l'avoir" }).click();
    testInfo.annotations.push({ type: "avoir", description: await dernierToast(page) });
    await expect(av).toBeHidden();
    const avoirs = panneau.getByRole("region", { name: "Avoirs sur cette facture", exact: true });
    await expect(avoirs.getByTestId("ap-credit-note-row")).toContainText(/AVF-\d{4}-\d{4}/);
    await expect(avoirs.getByTestId("ap-credit-note-row")).toContainText("11 800");
    await expect(panneau.getByRole("region", { name: "Pied", exact: true })).toContainText("59 000");
    await panneau.getByRole("button", { name: /^Fermer( la fenêtre)?$/ }).first().click();
    await page.getByRole("tab", { name: /^Avoirs/ }).click();
    await expect(page.getByTestId("ap-credit-note-row").filter({ hasText: numero })).toContainText(`AVF-EXT-${RUN}`);
    await page.getByRole("tab", { name: /^Factures( \(\d+\))?$/ }).click();

    obs.etape("paiement");
    await ligne(page, numero).getByRole("button", { name: /Pay/ }).click();
    const p = page.getByRole("dialog", { name: "Règlement fournisseur" });
    await p.getByLabel("Référence").fill(`VIR-${RUN}-CH`);
    await p.getByRole("button", { name: "Enregistrer le règlement" }).click();
    testInfo.annotations.push({ type: "règlement", description: await dernierToast(page) });
    await expect(p).toBeHidden();
    await expect(ligne(page, numero).getByRole("button", { name: /Pay/ })).toHaveCount(0);

    await obs.joindre(testInfo);
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });

// V612 et V615 : l'écart accepté par une autre personne laisse passer la facture ; l'auteur la rappelle, puis la soumet à nouveau.
test("écart de prix accepté par un tiers depuis la facture, soumise, rappelée en brouillon par l'auteur, resoumise puis approuvée",
  async ({ page, browser }, testInfo) => {
    const obs = surveiller(page);
    const base = testInfo.project.use.baseURL;
    const fournisseur = `${RUN} Fournisseur écart`;
    const numero = `FF-${RUN}-EC`;

    obs.etape("prérequis : commande réceptionnée, tiers habilité au rapprochement");
    await assurerPlanComptable(page);
    await assurerTva18(page);
    await parametresFournisseurs(page, "mandatory", true);
    await assurerRoleApprobateur(browser, base, page, "Approbateur rapprochement 3 voies");
    await creerFournisseur(page, fournisseur);
    const commande = await commandeReceptionnee(page, browser, base, fournisseur);

    obs.etape("facture à 12 000 au lieu de 10 000 : refusée ; l'auteur ne peut pas accepter son propre écart");
    obs.refusAttendu(/QG008.*Rapprochement à 3 voies/);
    await nouvelleFacture(page, fournisseur, numero, "12000", "12960", commande);
    await ligne(page, numero).getByRole("button", { name: "Soumettre" }).click();
    const refus = page.locator("[data-sonner-toast]").filter({ hasText: "Rapprochement à 3 voies" });
    await expect(refus).toBeVisible();
    await page.mouse.move(0, 0);
    await refus.waitFor({ state: "hidden" });
    await ligne(page, numero).locator("td").nth(1).click();
    const panneau = page.getByRole("dialog", { name: `Facture ${numero}` });
    await expect(panneau.getByRole("button", { name: "Soumettre à l'approbation" })).toBeVisible();
    await expect(panneau.getByRole("button", { name: "Accepter l'écart" })).toHaveCount(0);

    obs.etape("le tiers accepte l'écart avec un motif");
    const { ctx, page: pa } = await pageApprobateur(browser, base);
    await pa.goto("/payables/transactions");
    await ligne(pa, numero).locator("td").nth(1).click();
    const pt = pa.getByRole("dialog", { name: `Facture ${numero}` });
    await pt.getByRole("button", { name: "Accepter l'écart" }).click();
    const motif = `Hausse du transport ${RUN}`;
    await pa.getByLabel(/Motif de l'acceptation de l'écart/).fill(motif);
    await pa.keyboard.press("Enter");
    await expect(pt.getByRole("region", { name: "En-tête", exact: true })).toContainText(motif);
    await expect(pt.getByRole("button", { name: "Accepter l'écart" })).toHaveCount(0);
    await ctx.close();

    obs.etape("soumise, rappelée en brouillon, puis soumise à nouveau");
    await page.goto("/payables/transactions");
    await soumettreParAuteur(page, numero);
    await ligne(page, numero).getByRole("button", { name: "Rappeler en brouillon" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
    await expect(ligne(page, numero)).toContainText("Brouillon");
    await soumettreParAuteur(page, numero);
    await approuverFactureFournisseur(browser, base, numero);

    await obs.joindre(testInfo);
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });

test("règlements par fournisseur : seules SES factures, répartition (paramètres assouplis par l'écran, puis rétablis)",
  async ({ page, browser }, testInfo) => {
    const obs = surveiller(page);
    const base = testInfo.project.use.baseURL;
    const fournisseur = `${RUN} Fournisseur AP`;
    const autre = `${RUN} Autre fournisseur AP`;
    const ff1 = `FF-${RUN}-1`, ff2 = `FF-${RUN}-2`, ffAutre = `FF-${RUN}-X`;

    obs.etape("prérequis : factures sans commande permises le temps du parcours");
    await assurerPlanComptable(page);
    await assurerTva18(page);
    await parametresFournisseurs(page, "optional", false);
    await creerFournisseur(page, fournisseur);
    await creerFournisseur(page, autre);

    obs.etape("trois factures soumises puis approuvées par un tiers");
    for (const [f, n, ht] of [[fournisseur, ff1, "100000"], [fournisseur, ff2, "20000"], [autre, ffAutre, "30000"]] as const) {
      await nouvelleFacture(page, f, n, ht, "0");
      await soumettreParAuteur(page, n);
      await approuverFactureFournisseur(browser, base, n);
    }

    obs.etape("règlement par fournisseur : seules SES factures, répartition");
    await page.goto("/payables/transactions");
    await page.getByRole("button", { name: "Règlement fournisseur" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Fournisseur *").selectOption({ label: fournisseur });
    await expect(d.getByLabel(`Montant imputé ${ff1}`)).toBeVisible();
    await expect(d.getByLabel(`Montant imputé ${ff2}`)).toBeVisible();
    await expect(d.getByText(ffAutre), "la facture d'un autre fournisseur n'est pas proposée").toHaveCount(0);
    await d.getByLabel("Montant du règlement (XOF)").fill("120000");
    await d.getByRole("button", { name: "Répartir" }).click();
    await expect(d.getByTestId("settlement-remaining")).toHaveText("0");
    await d.getByLabel("Référence").fill(`VIR-${RUN}-2`);
    await d.getByRole("button", { name: "Enregistrer le règlement" }).click();
    testInfo.annotations.push({ type: "règlement", description: await dernierToast(page) });
    await expect(d).toBeHidden();
    await expect(ligne(page, ff1).getByRole("button", { name: /Pay/ })).toHaveCount(0);
    await expect(ligne(page, ffAutre).getByRole("button", { name: /Pay/ }), "la facture de l'autre fournisseur reste due").toBeVisible();

    // Standard de présentation : règlements et approbations ont leur onglet dans Transactions.
    obs.etape("onglets Règlements et Approbations");
    await page.getByRole("tab", { name: "Règlements" }).click();
    await expect(page.getByTestId("ap-payment-row").filter({ hasText: `VIR-${RUN}-2` }), "une ligne par facture réglée").toHaveCount(2);
    await page.getByRole("tab", { name: /Approbations/ }).click();
    await expect(page.getByRole("cell", { name: ff1 }).first(), "décision de l'approbateur historisée").toBeVisible();
    await page.getByRole("tab", { name: /^Factures( \(\d+\))?$/ }).click();

    obs.etape("détail, export, paramètres rétablis");
    await ligne(page, ff1).locator("td").nth(1).click();
    const panneau = page.getByRole("dialog", { name: `Facture ${ff1}` });
    await expect(panneau.getByRole("region", { name: "Pied", exact: true })).toContainText("Reste à payer");
    await panneau.getByRole("button", { name: /^Fermer( la fenêtre)?$/ }).first().click();
    const telechargement = page.waitForEvent("download");
    await page.getByTestId("btn-export-csv").click();
    expect((await telechargement).suggestedFilename()).toMatch(/^factures-fournisseurs.*\.csv$/);
    await parametresFournisseurs(page, "mandatory", true);

    await obs.joindre(testInfo);
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });

// V72 : facture reprise des lignes reçues de la commande, rapprochement à 3 voies ligne à ligne.
test("facture à lignes reprises de la commande : quantité au-delà du reçu refusée par ligne, puis soumise",
  async ({ page, browser }, testInfo) => {
    const obs = surveiller(page);
    const base = testInfo.project.use.baseURL;
    const fournisseur = `${RUN} Fournisseur lignes`;
    const numero = `FF-${RUN}-LG`;

    obs.etape("prérequis et commande réceptionnée (6 sur 10)");
    await assurerPlanComptable(page);
    await parametresFournisseurs(page, "mandatory", true);
    await creerFournisseur(page, fournisseur);
    const commande = await commandeReceptionnee(page, browser, base, fournisseur);

    obs.etape("reçu non facturé : 6 reçus à 10 000, aucune facture");
    const attente = page.getByTestId("rni-row").filter({ hasText: fournisseur });
    const ouvrirAttente = async () => {
      await page.goto("/procurement/control");
      await page.getByRole("tab", { name: /Reçu non facturé/ }).click();
      await expect(page.getByTestId("rni-total")).toContainText("Reste à facturer HT");
      await page.waitForLoadState("networkidle");
      // Réception du jour : la plus récente, donc sur la dernière page de la liste.
      const suivante = page.getByRole("button", { name: "Page suivante" });
      while (await suivante.count() && await suivante.isEnabled() && !(await attente.count())) await suivante.click();
    };
    await ouvrirAttente();
    await expect(attente).toContainText(/60\s000/);
    await expect(attente).toContainText("Dans le délai");

    obs.etape("lignes reprises de la commande");
    await page.goto("/payables/transactions");
    await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
    const d = page.getByRole("dialog");
    await d.locator("select").first().selectOption({ label: fournisseur });
    await d.getByLabel("Commande d'origine").selectOption(await d.getByLabel("Commande d'origine").locator("option").filter({ hasText: commande }).getAttribute("value") ?? "");
    await champ(d, "N° facture").fill(numero);
    await d.getByRole("button", { name: "Reprendre les lignes reçues non facturées" }).click();
    await expect(d.getByLabel("Quantité ligne 1")).toHaveValue("6");
    await expect(d.getByLabel("Prix unitaire ligne 1")).toHaveValue("10000");
    await d.getByLabel("Quantité ligne 1").fill("7");
    await d.getByRole("button", { name: "Créer" }).click();
    await expect(d).toBeHidden();

    obs.etape("7 facturés pour 6 reçus : refus de la ligne");
    obs.refusAttendu(/QG008.*Rapprochement à 3 voies, ligne 1/);
    await ligne(page, numero).getByRole("button", { name: "Soumettre" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Rapprochement à 3 voies, ligne 1" }).first()).toBeVisible();

    obs.etape("quantité corrigée, soumise");
    await ligne(page, numero).getByRole("button", { name: "Modifier" }).click();
    const m = page.getByRole("dialog");
    await expect(m.getByLabel("Quantité ligne 1")).toHaveValue("7");
    await m.getByLabel("Quantité ligne 1").fill("6");
    await m.getByLabel("Montant TTC de la facture").fill("60000");
    await m.getByRole("button", { name: "Enregistrer" }).click();
    await expect(m).toBeHidden();
    await soumettreParAuteur(page, numero);

    obs.etape("facture soumise : la commande quitte la liste des reçus non facturés");
    await ouvrirAttente();
    await expect(attente).toHaveCount(0);

    await obs.joindre(testInfo);
    expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
  });

// V136 : retenue à la source reprise du fournisseur, prélevée au paiement, déclarée.
test("retenue à la source : catégorie du fournisseur, déduite du décaissement, état des retenues", async ({ page, browser }, testInfo) => {
  const obs = surveiller(page);
  const base = testInfo.project.use.baseURL;
  const categorie = `${RUN} Prestations BIC`;
  const fournisseur = `${RUN} Cabinet retenue`;
  const numero = `FF-${RUN}-RAS`;

  obs.etape("prérequis et catégorie de retenue (5 % du HT, compte 447)");
  await assurerPlanComptable(page);
  await parametresFournisseurs(page, "optional", false);
  await page.goto("/payables/settings");
  await page.getByRole("tab", { name: "Retenue à la source" }).click();
  // V137 : réglages de la société (retenues actives, arrondi à l'unité par défaut).
  await expect(page.getByTestId("withholding-settings").getByLabel("Arrondi de la retenue")).toHaveValue("1");
  const taux = page.getByTestId("withholding-rates");
  await taux.getByLabel("Catégorie").fill(categorie);
  await taux.getByLabel("Taux (%)").fill("5");
  await taux.getByLabel("Base", { exact: true }).selectOption("net");
  await taux.getByLabel("Compte (plan de la société)").selectOption("447");
  await taux.getByTestId("withholding-save").click();
  await expect(taux.getByRole("cell", { name: categorie })).toBeVisible();

  obs.etape("fournisseur rattaché à la catégorie, reprise sur sa facture");
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  const fiche = page.getByRole("dialog");
  await fiche.getByLabel("Nom du fournisseur *").fill(fournisseur);
  await fiche.getByLabel("Retenue à la source").selectOption({ label: `${categorie} — 5 % (HT)` });
  await fiche.getByRole("button", { name: "Créer" }).click();
  await expect(fiche).toBeHidden();

  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  const d = page.getByRole("dialog");
  await d.locator("select").first().selectOption({ label: fournisseur });
  await expect(d.getByLabel("Retenue à la source").locator("option:checked")).toHaveText(`${categorie} — 5 % (HT)`);
  await champ(d, "N° facture").fill(numero);
  await champ(d, "Date").fill(aujourdhui());
  await champ(d, "Échéance").fill(aujourdhui());
  await d.getByLabel("Libellé ligne 1").fill("Mission de conseil");
  await d.getByLabel("Quantité ligne 1").fill("1");
  await d.getByLabel("Prix unitaire ligne 1").fill("100000");
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();
  await ligne(page, numero).getByRole("button", { name: "Soumettre" }).click();
  await expect(ligne(page, numero)).toContainText("Soumise");
  await approuverFactureFournisseur(browser, base, numero);

  obs.etape("paiement : 5 000 retenus, 95 000 décaissés");
  await page.goto("/payables/transactions");
  await ligne(page, numero).locator("td").nth(1).click();
  const panneau = page.getByRole("dialog", { name: `Facture ${numero}` });
  await expect(panneau.getByRole("region", { name: "Pied", exact: true })).toContainText("Retenue à la source (5 %)");
  await panneau.getByRole("button", { name: /^Fermer( la fenêtre)?$/ }).first().click();
  await page.getByRole("button", { name: "Règlement fournisseur" }).click();
  const r = page.getByRole("dialog");
  await r.getByLabel("Fournisseur *").selectOption({ label: fournisseur });
  await r.getByLabel("Montant du règlement (XOF)").fill("100000");
  await r.getByRole("button", { name: "Répartir" }).click();
  await expect(r.getByTestId("settlement-withholding")).toContainText(/5\s000/);
  await r.getByLabel("Référence").fill(`VIR-${RUN}-RAS`);
  await r.getByRole("button", { name: "Enregistrer le règlement" }).click();
  await expect(r).toBeHidden();

  obs.etape("état des retenues de la période");
  await page.goto("/payables/reporting");
  await page.getByRole("tab", { name: "Retenues à la source" }).click();
  const etat = page.getByTestId("withholding-statement");
  await expect(etat.getByRole("row").filter({ hasText: numero })).toContainText(/5\s000/);
  const telechargement = page.waitForEvent("download");
  await etat.getByRole("button", { name: /Exporter l'état/ }).first().click();
  expect((await telechargement).suggestedFilename()).toMatch(/^retenues-a-la-source/);
  await parametresFournisseurs(page, "mandatory", true);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
