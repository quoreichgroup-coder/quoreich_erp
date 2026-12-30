import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, dernierToast } from "./outils";
import { ligne } from "./champs";
import { creerFournisseur, demandeObligatoire, pageApprobateur } from "./actions";

/*
 * Achats et approvisionnement, pièces en trois zones (en-tête, lignes, pied calculé) :
 * demande à deux lignes → approbation → conversion → commande ; commande directe à deux lignes →
 * approbation → réception (fournisseur d'abord, sur-réception refusée, partielle puis complète) ;
 * détail de chaque pièce ; export de chaque onglet.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

async function saisirLignes(page: Page, prix: string, lignes: [string, string, string][]) {
  const d = page.getByRole("dialog");
  for (let i = 0; i < lignes.length; i++) {
    if (i > 0) await d.getByTestId("btn-add-doc-line").click();
    await d.getByLabel(`Libellé ligne ${i + 1}`).fill(lignes[i][0]);
    await d.getByLabel(`Quantité ligne ${i + 1}`).fill(lignes[i][1]);
    await d.getByLabel(`${prix} ligne ${i + 1}`).fill(lignes[i][2]);
  }
  return d;
}

/** Soumission par l'auteur : la pièce passe « pending_approval » et l'auteur ne peut pas l'approuver. */
async function soumettre(page: Page, onglet: RegExp, texte: string) {
  await page.getByRole("tab", { name: onglet }).click();
  const l = ligne(page, texte);
  await l.getByRole("button", { name: "Soumettre" }).click();
  await expect(l).toContainText("En approbation");
  await expect(l.getByTestId("approval-level"), "séparation des tâches signalée à l'auteur").toContainText("vous êtes l'auteur");
  await expect(l.getByRole("button", { name: "Approuver" }), "l'auteur n'approuve pas sa pièce").toHaveCount(0);
}

/** Décision de l'approbateur (second membre), dans sa propre session. */
async function decider(browser: import("@playwright/test").Browser, baseURL: string | undefined, onglet: RegExp,
                       texte: string, decision: "Approuver" | "Rejeter", motif?: string) {
  const { ctx, page } = await pageApprobateur(browser, baseURL);
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: onglet }).click();
  const l = ligne(page, texte);
  await l.getByRole("button", { name: decision }).click();
  if (decision === "Rejeter") {
    const d = page.getByRole("dialog");
    await d.getByLabel("Motif (obligatoire)").fill(motif ?? "Motif");
    await d.getByRole("button", { name: "Rejeter" }).click();
    await expect(d).toBeHidden();
  }
  await expect(l).toContainText(decision === "Approuver" ? /Approuvée/ : /Rejetée/);
  await ctx.close();
}

async function exporter(page: Page, nom: RegExp) {
  const telechargement = page.waitForEvent("download");
  await page.getByTestId("btn-export-csv").click();
  const f = await telechargement;
  expect(f.suggestedFilename()).toMatch(nom);
  return f.suggestedFilename();
}

test("demande à lignes → soumise → rejetée → modifiée → approuvée par un tiers → commande approuvée", async ({ page, browser }, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const obs = surveiller(page);
  const fournisseur = `${RUN} Fournisseur Achats`;
  const objet = `${RUN} Équipement informatique`;

  obs.etape("prérequis : fournisseur");
  await creerFournisseur(page, fournisseur);

  obs.etape("demande d'achat : en-tête, deux lignes, pied calculé");
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: /Nouvelle demande/i }).click();
  const d = await saisirLignes(page, "Coût estimé", [["Ordinateur portable", "3", "450000"], ["Écran 24 pouces", "3", "95000"]]);
  await d.getByLabel("Objet de la demande").fill(objet);
  await expect(d.getByTestId("doc-footer-total"), "pied = 3 × 450 000 + 3 × 95 000").toHaveText("1 635 000");
  await d.getByRole("button", { name: "Créer la demande" }).click();
  await expect(d).toBeHidden();
  const da = ligne(page, objet);
  await expect(da).toContainText("Brouillon");
  await expect(da).toContainText("1 635 000");

  obs.etape("détail de la demande");
  await da.getByRole("button", { name: "Voir" }).click();
  let v = page.getByRole("dialog");
  await expect(v.getByRole("region", { name: "Lignes", exact: true })).toContainText("Écran 24 pouces");
  await expect(v.getByRole("region", { name: "Pied", exact: true })).toContainText("1 635 000");
  await page.keyboard.press("Escape");

  obs.etape("soumission : l'auteur ne peut pas approuver");
  await soumettre(page, /Demandes d'achat/, objet);
    // V615 : l'auteur reprend sa demande soumise, puis la soumet à nouveau.
    await ligne(page, objet).getByRole("button", { name: "Rappeler en brouillon" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
    await expect(ligne(page, objet)).toContainText("Brouillon");
    await soumettre(page, /Demandes d'achat/, objet);

  obs.etape("rejet motivé par l'approbateur");
  await decider(browser, base, /Demandes d'achat/, objet, "Rejeter", "Quantités à revoir");
  await page.reload();
  await expect(da).toContainText("Rejetée");

  obs.etape("l'auteur corrige la demande rejetée puis la resoumet");
  await da.getByRole("button", { name: "Modifier" }).click();
  const m = page.getByRole("dialog");
  await m.getByLabel("Quantité ligne 2").fill("2");
  await expect(m.getByTestId("doc-footer-total"), "pied recalculé : 3 × 450 000 + 2 × 95 000").toHaveText("1 540 000");
  await m.getByRole("button", { name: "Enregistrer" }).click();
  await expect(m).toBeHidden();
  await expect(da).toContainText("1 540 000");
  await soumettre(page, /Demandes d'achat/, objet);

  obs.etape("approbation par un tiers, puis conversion");
  await decider(browser, base, /Demandes d'achat/, objet, "Approuver");
  await page.reload();
  await expect(da).toContainText("Approuvée");
  await da.getByRole("button", { name: "Créer la commande fournisseur" }).click();
  const c = page.getByRole("dialog");
  await c.getByRole("combobox").click();
  await page.getByRole("option", { name: fournisseur }).click();
  await c.getByRole("button", { name: "Créer la commande fournisseur" }).click();
  await expect(c).toBeHidden();
  testInfo.annotations.push({ type: "conversion", description: await dernierToast(page) });
  await expect(da).toContainText(/Convertie/);

  obs.etape("commande issue de la demande : lignes reprises");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const bc = ligne(page, fournisseur);
  await expect(bc).toContainText("1 540 000");
  await expect(bc).toContainText("2 ligne(s)");
  await bc.getByRole("button", { name: "Voir" }).click();
  v = page.getByRole("dialog");
  await expect(v.getByRole("region", { name: "Lignes", exact: true })).toContainText("Ordinateur portable");
  // Le suivi de réception est affiché à l'écran mais n'est plus imprimé sur le bon envoyé au fournisseur.
  await expect(v.getByRole("region", { name: "Pied", exact: true })).toContainText("Total HT");
  await expect(v.getByTestId("po-reception-progress")).toContainText("reste à recevoir");
  await page.keyboard.press("Escape");
  await soumettre(page, /Commandes fournisseurs/, fournisseur);
  await decider(browser, base, /Commandes fournisseurs/, fournisseur, "Approuver");
  await page.reload();
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await expect(bc).toContainText("Approuvée");

  obs.etape("exports des onglets");
  testInfo.annotations.push({ type: "export", description: await exporter(page, /^commandes.*\.csv$/) });
  await page.getByRole("tab", { name: /Demandes d'achat/ }).click();
  testInfo.annotations.push({ type: "export", description: await exporter(page, /^demandes-achat.*\.csv$/) });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});

test("commande directe : refusée tant que la demande est obligatoire, puis approuvée par un tiers et réceptionnée", async ({ page, browser }, testInfo) => {
  const base = testInfo.project.use.baseURL;
  const obs = surveiller(page);
  const fournisseur = `${RUN} Fournisseur Direct`;

  obs.etape("prérequis : fournisseur");
  await creerFournisseur(page, fournisseur);

  obs.etape("commande : en-tête, deux lignes, pied calculé");
  await page.goto("/procurement/transactions");
  await page.getByRole("button", { name: /Nouvelle commande/i }).click();
  const d = await saisirLignes(page, "Prix unitaire", [["Ramettes de papier", "10", "3500"], ["Cartouches d'encre", "4", "25000"]]);
  await d.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await expect(d.getByTestId("doc-footer-total")).toHaveText("135 000");
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();
  testInfo.annotations.push({ type: "message", description: await dernierToast(page) });

  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const bc = ligne(page, fournisseur);
  await expect(bc).toContainText("135 000");

  obs.etape("paramètre « demande obligatoire avant commande » appliqué");
  obs.refusAttendu(/QG007.*exige une demande d'achat/);
  await demandeObligatoire(page, true);
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await ligne(page, fournisseur).getByRole("button", { name: "Soumettre" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "exige une demande d'achat" })).toBeVisible();
  await expect(ligne(page, fournisseur)).toContainText("Brouillon");

  obs.etape("paramètre assoupli par l'écran, soumission, approbation par un tiers");
  await demandeObligatoire(page, false);
  await page.goto("/procurement/transactions");
  await soumettre(page, /Commandes fournisseurs/, fournisseur);
  await decider(browser, base, /Commandes fournisseurs/, fournisseur, "Approuver");
  await page.reload();
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await expect(bc).toContainText(/Approuvée/);
  await demandeObligatoire(page, true);
  await page.goto("/procurement/transactions");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const poNumero = (await bc.locator("td").nth(1).innerText()).trim();

  // V56 : suivi des livraisons — commande approuvée « à confirmer », accusé de réception du fournisseur.
  obs.etape("suivi des livraisons : accusé de réception du fournisseur");
  await page.getByRole("tab", { name: "Suivi des livraisons" }).click();
  await page.getByRole("searchbox", { name: /Rechercher une livraison/ }).fill(poNumero);
  const suivi = page.getByTestId("po-followup-row").filter({ hasText: poNumero });
  await expect(suivi).toContainText("À confirmer");
  await suivi.getByRole("button", { name: "Accusé de réception" }).click();
  const ar = page.getByRole("dialog");
  const dans7 = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  await ar.getByLabel("Date confirmée").fill(dans7);
  await ar.getByLabel("Référence du fournisseur").fill(`AR-${RUN}`);
  await ar.getByRole("button", { name: "Enregistrer" }).click();
  await expect(ar).toBeHidden();
  await expect(suivi).toContainText("Dans les délais");
  await expect(suivi).toContainText(`AR-${RUN}`);
  await expect(suivi).toContainText(`${dans7.split("-").reverse().join("/")} (confirmée)`);
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  // Les cellules portent leur étiquette mobile (« Statut »), présente dans le texte même masquée.
  await expect(bc.locator("td").nth(4), "accusé de réception : commande « commandée »").toHaveText(/^(Statut)?Commandée$/);

  obs.etape("réception partielle : fournisseur d'abord, sur-réception refusée");
  await page.getByRole("button", { name: "Nouvelle réception" }).click();
  let r = page.getByRole("dialog");
  await expect(r.getByLabel("Commande")).toBeDisabled();
  await r.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  const options = r.getByLabel("Commande").locator("option");
  expect(await options.count(), "seules les commandes de ce fournisseur (1) + « Sélectionner »").toBe(2);
  await r.getByLabel("Commande").selectOption(await options.filter({ hasText: poNumero }).getAttribute("value") ?? "");
  await expect(r.getByLabel("Quantité reçue ligne 1")).toHaveValue("10");
  await r.getByLabel("Quantité reçue ligne 1").fill("11");
  await r.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(r.getByRole("alert")).toContainText("Sur-réception");
  await r.getByLabel("Quantité reçue ligne 1").fill("6");
  await r.getByLabel("Quantité reçue ligne 2").fill("4");
  await expect(r.getByTestId("gr-footer"), "pied : 10 unités, 6 × 3 500 + 4 × 25 000").toHaveText("10 · 121 000 XOF");
  await r.getByRole("button", { name: "Enregistrer et valider" }).click();
  const m1 = await dernierToast(page);
  testInfo.annotations.push({ type: "réception 1", description: m1 });
  await expect(r, `réception partielle : ${m1}`).toBeHidden();
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await expect(ligne(page, fournisseur).locator("td").nth(4)).toHaveText(/^(Statut)?Reçue partiellement$/);

  obs.etape("reliquat soldé avec un motif, puis rouvert (V618)");
  await page.getByRole("tab", { name: "Suivi des livraisons" }).click();
  await page.getByRole("searchbox", { name: /Rechercher une livraison/ }).fill(poNumero);
  await expect(suivi, "reste 4 × 3 500").toContainText(/14\s000/);
  await suivi.getByRole("button", { name: "Solder le reliquat" }).click();
  const solde = page.getByRole("dialog");
  await expect(solde.getByTestId("remainder-lines").locator("li"), "seule la ligne en attente").toHaveCount(1);
  await expect(solde.getByRole("button", { name: "Solder le reliquat" }), "motif obligatoire").toBeDisabled();
  await solde.getByLabel(/Motif/).fill(`Rupture chez le fournisseur ${RUN}`);
  await solde.getByRole("button", { name: "Solder le reliquat" }).click();
  await expect(solde).toBeHidden();
  await expect(suivi, "plus rien d'attendu").toHaveCount(0);
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  const bcSoldee = ligne(page, fournisseur);
  await expect(bcSoldee.locator("td").nth(4)).toHaveText(/^(Statut)?Reçue$/);
  await expect(bcSoldee.getByRole("button", { name: "Réceptionner" })).toHaveCount(0);
  await bcSoldee.getByRole("button", { name: "Voir" }).click();
  await expect(page.getByTestId("po-reception-progress")).toContainText(`Rupture chez le fournisseur ${RUN}`);
  await page.screenshot({ path: testInfo.outputPath("reliquat-solde.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await bcSoldee.getByRole("button", { name: "Rouvrir le reliquat" }).click();
  await page.getByRole("dialog").getByLabel(/Motif/).fill("Le fournisseur livrera finalement");
  await page.getByRole("dialog").getByRole("button", { name: "Rouvrir le reliquat" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(bcSoldee.locator("td").nth(4)).toHaveText(/^(Statut)?Reçue partiellement$/);

  obs.etape("réception du solde");
  await page.getByRole("button", { name: "Nouvelle réception" }).click();
  r = page.getByRole("dialog");
  await r.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await r.getByLabel("Commande").selectOption(await r.getByLabel("Commande").locator("option").filter({ hasText: poNumero }).getAttribute("value") ?? "");
  await expect(r.getByLabel("Quantité reçue ligne 1"), "restant proposé : 10 − 6").toHaveValue("4");
  await expect(r.getByLabel("Quantité reçue ligne 2"), "ligne soldée").toBeDisabled();
  await r.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(r).toBeHidden();
  await expect(ligne(page, fournisseur).locator("td").nth(4), "commande entièrement reçue").toHaveText(/^(Statut)?Reçue$/);

  obs.etape("détail d'une réception et export");
  await page.getByRole("tab", { name: /Réceptions/ }).click();
  const gr = ligne(page, poNumero);
  await expect(gr).toContainText("Terminée");
  await gr.getByRole("button", { name: "Voir" }).click();
  const v = page.getByRole("dialog");
  await expect(v.getByRole("region", { name: "En-tête", exact: true })).toContainText(poNumero);
  await expect(v.getByRole("region", { name: "Pied", exact: true })).toContainText("Valeur au coût de la commande");
  await page.keyboard.press("Escape");
  testInfo.annotations.push({ type: "export", description: await exporter(page, /^receptions.*\.csv$/) });

  obs.etape("commande soldée : plus rien à réceptionner");
  await page.getByRole("button", { name: "Nouvelle réception" }).click();
  await expect(page.getByRole("dialog").getByLabel("Fournisseur").locator("option", { hasText: fournisseur })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // V52 : retour fournisseur sur la dernière réception (4 reçus en ligne 1), remplacement attendu.
  obs.etape("retour fournisseur avec remplacement attendu");
  await page.getByRole("tab", { name: /Réceptions/ }).click();
  await ligne(page, poNumero).getByRole("button", { name: "Retour" }).click();
  const rt = page.getByRole("dialog");
  await expect(rt.getByLabel("Quantité à retourner ligne 2"), "ligne 2 non reçue sur cette réception").toHaveCount(0);
  await rt.getByLabel("Motif (obligatoire)").fill(`Article défectueux ${RUN}`);
  await rt.getByLabel("Cause du retour").selectOption("defect");
  await rt.getByLabel("Quantité à retourner ligne 1").fill("5");
  await expect(rt.getByRole("alert"), "pas plus que le reçu de la réception").toContainText("4 retournable");
  await rt.getByLabel("Quantité à retourner ligne 1").fill("1");
  await expect(rt.getByTestId("return-value")).toHaveText("3 500 XOF");
  await rt.getByLabel(/Remplacement attendu/).check();
  await rt.getByRole("button", { name: "Enregistrer le retour" }).click();
  const mr = await dernierToast(page);
  testInfo.annotations.push({ type: "retour", description: mr });
  await expect(rt, `retour : ${mr}`).toBeHidden();
  await page.getByRole("tab", { name: /Retours/ }).click();
  const rl = page.getByTestId("supplier-return-row").filter({ hasText: poNumero });
  await expect(rl).toContainText(/RTF-\d{4}-\d{4}/);
  await expect(rl).toContainText("remplacement attendu");
  await rl.click();
  await expect(page.getByRole("dialog").getByRole("region", { name: "Pied", exact: true })).toContainText("3 500");
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: /Commandes fournisseurs/ }).click();
  await expect(ligne(page, fournisseur).locator("td").nth(4), "remplacement attendu : la commande se réceptionne de nouveau").toHaveText(/^(Statut)?Reçue partiellement$/);

  obs.etape("réception du remplacement");
  await page.getByRole("button", { name: "Nouvelle réception" }).click();
  r = page.getByRole("dialog");
  await r.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await r.getByLabel("Commande").selectOption(await r.getByLabel("Commande").locator("option").filter({ hasText: poNumero }).getAttribute("value") ?? "");
  await expect(r.getByLabel("Quantité reçue ligne 1"), "le retourné à remplacer").toHaveValue("1");
  await r.getByRole("button", { name: "Enregistrer et valider" }).click();
  await expect(r).toBeHidden();
  await expect(ligne(page, fournisseur).locator("td").nth(4)).toHaveText(/^(Statut)?Reçue$/);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
