import { downloadDocumentPreview } from "../fixtures/document-preview";
import { test, expect, type Download } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { identifiants, RUN, surveiller, dernierToast, confirmerAction } from "./outils";
import { creerClient, assurerPlanComptable } from "./actions";
import { ligne } from "./champs";

test.skip(!identifiants(), "identifiants du compte de test absents");

async function verifierPdf(download: Download, pattern: RegExp) {
  expect(download.suggestedFilename()).toMatch(pattern);
  const path = await download.path();
  expect(path).not.toBeNull();
  const content = await readFile(path!);
  expect(content.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect(content.byteLength).toBeGreaterThan(1000);
}

async function verifierCsv(download: Download, pattern: RegExp, value: string) {
  expect(download.suggestedFilename()).toMatch(pattern);
  const path = await download.path();
  expect(path).not.toBeNull();
  expect(await readFile(path!, "utf8")).toContain(value);
}

test("CRM et ventes : opportunité, devis, commande, références et exports", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const client = `${RUN} Client CRM ventes`;
  const crmClient = `${RUN} Client CRM conversion`;
  const opportunity = `${RUN} Opportunité CRM ventes`;

  obs.etape("créer le client de la vente");
  await creerClient(page, client);
  await creerClient(page, crmClient);

  obs.etape("créer une opportunité CRM et vérifier les exports");
  await page.goto("/crm/opportunities");
  await page.getByRole("button", { name: "Nouvelle", exact: true }).click();
  const createDialog = page.getByRole("dialog");
  await createDialog.locator("#crm-opportunity-name").fill(opportunity);
  await createDialog.locator("#crm-opportunity-amount").fill("150000");
  await createDialog.getByRole("button", { name: "Créer l’opportunité" }).click();
  await expect(createDialog).toBeHidden();
  await expect(page.getByText(opportunity, { exact: true })).toBeVisible();
  const crmCsv = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  await verifierCsv(await crmCsv, /crm-opportunities-.*\.csv/, opportunity);
  const crmPdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  await verifierPdf(await crmPdf, /crm-opportunities-.*\.pdf/);

  obs.etape("convertir l'opportunité en devis puis en commande");
  await page.getByText(opportunity, { exact: true }).click();
  const crmDialog = page.getByRole("dialog");
  // V622 : le devis se crée depuis l'affaire ouverte ; la commande confirmée la gagnera.
  await crmDialog.getByRole("tab", { name: "Conversion" }).click();
  await crmDialog.locator("#crm-quote-customer").click();
  await page.getByRole("option", { name: crmClient }).click();
  await crmDialog.getByRole("button", { name: "Convertir en devis" }).click();
  await expect(crmDialog.getByText(/Devis créé/)).toBeVisible();
  const convertQuoteResponse = page.waitForResponse((response) => /\/(rpc|actions)\/convert_quote_to_so$/.test(new URL(response.url()).pathname));
  await crmDialog.getByRole("button", { name: "Convertir en bon de commande" }).click();
  const convertedOrder = await convertQuoteResponse;
  expect(convertedOrder.ok(), await convertedOrder.text()).toBeTruthy();
  await expect(crmDialog.getByText(/Bon de commande SO-/)).toBeVisible();

  // V622 : la commande confirmée gagne l'affaire, sans saisie dans le CRM ; l'affaire close est verrouillée.
  obs.etape("confirmer la commande issue du CRM : affaire gagnée");
  await page.goto("/sales/transactions");
  await page.getByRole("tab", { name: /^Commandes/ }).click();
  const crmOrder = page.getByRole("row").filter({ hasText: crmClient });
  await crmOrder.getByRole("button", { name: "Confirmer" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(crmOrder).toContainText("Confirmée");
  await page.goto("/crm/opportunities");
  await page.getByText(opportunity, { exact: true }).click();
  await expect(page.getByRole("dialog").getByText("Gagné", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("dialog").getByTestId("crm-closed-notice")).toBeVisible();

  obs.etape("créer un devis numéroté par la base");
  await page.goto("/sales/transactions");
  await page.getByRole("button", { name: "Nouveau devis" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.locator("select").first().selectOption({ label: client });
  // V43 : devis à lignes, remise par ligne, pied HT / TVA / TTC calculé.
  await dialog.getByLabel("Libellé ligne 1").fill("Prestation de conseil");
  await dialog.getByLabel("Quantité ligne 1").fill("2");
  await dialog.getByLabel("Prix unitaire ligne 1").fill("50000");
  await dialog.getByLabel("Remise ligne 1").fill("10");
  await dialog.getByTestId("btn-add-line").click();
  await dialog.getByLabel("Libellé ligne 2").fill("Frais de dossier");
  await dialog.getByLabel("Quantité ligne 2").fill("1");
  await dialog.getByLabel("Prix unitaire ligne 2").fill("35000");
  await expect(dialog.getByTestId("sales-totals"), "2 × 50 000 − 10 % + 35 000 = 125 000 HT").toContainText("125");
  await dialog.getByRole("button", { name: "Créer" }).click();
  await expect(dialog).toBeHidden();
  const quoteRow = page.getByRole("row").filter({ hasText: client });
  await expect(quoteRow).toContainText(/(?:QT-\d{4}-\d{4,}|QUO-\d{5})/);
  const quoteCsv = page.waitForEvent("download");
  await page.getByRole("button", { name: /Exporter l'onglet quotations en CSV/ }).click();
  await verifierCsv(await quoteCsv, /quotations-.*\.csv/, client);
  const quotePdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter l'onglet actif en PDF" }).click();
  await verifierPdf(await quotePdf, /quotations-.*\.pdf/);

  const numeroDevis = (await quoteRow.locator("td").nth(1).innerText()).trim(); // colonne 0 : case de sélection

  // V46 : un devis non encore commandé se modifie.
  obs.etape("modifier le devis (libellé d'une ligne)");
  await quoteRow.getByRole("button", { name: "Modifier" }).click();
  const edition = page.getByRole("dialog", { name: `Modifier le devis ${numeroDevis}` });
  await expect(edition.getByLabel("Libellé ligne 2")).toHaveValue("Frais de dossier");
  await edition.getByLabel("Libellé ligne 2").fill("Frais de dossier et déplacement");
  await edition.getByRole("button", { name: "Enregistrer" }).click();
  await expect(edition).toBeHidden();

  // Vue d'une pièce : clic sur la ligne → en-tête, lignes, pied ; exporter et imprimer.
  obs.etape("détail du devis : lignes, pied, export et impression");
  await quoteRow.click();
  const vue = page.getByRole("dialog", { name: `Devis ${numeroDevis}` });
  await expect(vue.getByRole("region", { name: "Lignes", exact: true }), "modification enregistrée").toContainText("Frais de dossier et déplacement");
  await expect(vue.getByRole("region", { name: "Lignes", exact: true })).toContainText("10 %");
  await expect(vue.getByRole("region", { name: "Pied", exact: true })).toContainText("125 000");
  const devisCsv = page.waitForEvent("download");
  await vue.getByRole("button", { name: "Exporter", exact: true }).click();
  await page.getByTestId("btn-document-csv").click();
  expect((await devisCsv).suggestedFilename()).toMatch(/^devis-.*\.csv$/);
  const devisPdf = downloadDocumentPreview(page, vue.getByTestId("btn-document-pdf")); // fichier du lien « Télécharger le PDF », pas celui du cadre d\'aperçu
  await verifierPdf(await devisPdf, /^devis-.*\.pdf$/);
  await page.keyboard.press("Escape");
  await expect(vue).toBeHidden();

  // V44 : client → SES devis ouverts → lignes à commander (comme fournisseur → ses commandes → lignes).
  obs.etape("commande depuis les lignes du devis du client");
  await page.getByRole("button", { name: "Nouvelle commande" }).click();
  dialog = page.getByRole("dialog");
  await dialog.locator("select").first().selectOption({ label: client });
  await expect(dialog.getByTestId("customer-exposure"), "encours du client affiché").toContainText("Encours");
  const source = dialog.getByLabel("Devis ouvert du client");
  await source.selectOption(await source.locator("option", { hasText: numeroDevis }).getAttribute("value") ?? "");
  const picker = dialog.getByTestId("quote-lines-picker");
  await expect(picker).toContainText("Prestation de conseil");
  await picker.getByRole("button", { name: "Tout reprendre" }).click();
  await expect(dialog.getByLabel("Quantité à commander ligne 1")).toHaveValue("2");
  await dialog.getByRole("button", { name: "Créer" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: /^Commandes/ }).click();
  const orderRow = page.getByRole("row").filter({ hasText: client });
  await expect(orderRow).toContainText(/SO-(?:\d{4}-)?\d{4,5}/);
  obs.etape("confirmer la commande de vente");
  const confirmResponse = page.waitForResponse((response) => /\/(rpc|actions)\/confirm_so$/.test(new URL(response.url()).pathname));
  await orderRow.getByRole("button", { name: "Confirmer" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer", exact: true }).click();
  const confirmResult = await confirmResponse;
  expect(confirmResult.ok(), await confirmResult.text()).toBeTruthy();
  await expect(orderRow, JSON.stringify(obs.incidents, null, 1)).toContainText("Confirmée");
  const orderCsv = page.waitForEvent("download");
  await page.getByRole("button", { name: /Exporter l'onglet orders en CSV/ }).click();
  await verifierCsv(await orderCsv, /orders-.*\.csv/, client);
  const orderPdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter l'onglet actif en PDF" }).click();
  await verifierPdf(await orderPdf, /orders-.*\.pdf/);
  await orderRow.getByRole("button", { name: "Livrer" }).click();
  dialog = page.getByRole("dialog");
  // Commande issue du devis : deux lignes ; la livraison propose le reste à livrer de chacune.
  await expect(dialog.locator('input[id^="deliver-qty-"]')).toHaveCount(2);
  await dialog.getByRole("button", { name: "Livrer" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: /^Livraisons/ }).click();
  const deliveryRow = page.getByRole("row").filter({ hasText: client });
  await expect(deliveryRow).toContainText(client);
  await expect(deliveryRow).toContainText("Terminée");
  // Livraison facturée : un lien mène à sa facture (pièces chaînées, bandeau « Prochaine étape »).
  await expect(deliveryRow.getByRole("link", { name: "Ouvrir la facture" })).toBeVisible();
  const deliveryCsv = page.waitForEvent("download");
  await page.getByRole("button", { name: /Exporter l'onglet deliveries en CSV/ }).click();
  await verifierCsv(await deliveryCsv, /deliveries-.*\.csv/, client);
  const deliveryPdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter l'onglet actif en PDF" }).click();
  await verifierPdf(await deliveryPdf, /deliveries-.*\.pdf/);

  // V42 : la livraison prépare une facture BROUILLON reprenant ses lignes (avant : facture émise
  // d'office, sans lignes, TVA à 0). Le comptable choisit les codes TVA puis l'émet.
  obs.etape("facture préparée en brouillon depuis la livraison, puis émise");
  await assurerPlanComptable(page);
  await page.goto("/receivables/transactions");
  const brouillon = ligne(page, client);
  await expect(brouillon).toContainText("Brouillon");
  await expect(brouillon).toContainText("125");
  await brouillon.click();
  const panneau = page.getByRole("dialog", { name: /^Facture BROUILLON-/ });
  const zone = panneau.getByRole("region", { name: "Brouillon", exact: true });
  await expect(zone.getByLabel("Code TVA ligne 1")).toBeVisible();
  await expect(panneau.getByRole("region", { name: "Lignes", exact: true }), "lignes reprises avec leur remise").toContainText("10 %");
  await expect(panneau.getByRole("region", { name: "Pied", exact: true })).toContainText("125 000");
  await zone.getByRole("button", { name: "Émettre la facture" }).click();
  await confirmerAction(page);
  testInfo.annotations.push({ type: "émission", description: await dernierToast(page) });
  await expect(panneau).toBeHidden();
  await expect(ligne(page, client)).toContainText("Émise");
  const numero = (await ligne(page, client).locator("td").nth(1).innerText()).trim();
  testInfo.annotations.push({ type: "numéro", description: numero });
  expect(numero, "numéro légal attribué à l'émission").not.toMatch(/BROUILLON/);

  // V50 : retour client sur la livraison facturée → avoir lié, imputé sur la facture.
  obs.etape("retour client sur la livraison : avoir lié");
  await page.goto("/sales/transactions");
  await page.getByRole("tab", { name: /^Livraisons/ }).click();
  await page.getByRole("row").filter({ hasText: client }).getByRole("button", { name: "Retour" }).click();
  const retour = page.getByRole("dialog", { name: /Retour client sur la livraison/ });
  await retour.getByLabel("Motif (obligatoire)").fill("Prestation partiellement refusée");
  await retour.getByLabel("Quantité retournée ligne 1").fill("1");
  await expect(retour.getByRole("checkbox"), "avoir lié proposé (livraison facturée)").toBeChecked();
  await retour.getByRole("button", { name: "Enregistrer le retour" }).click();
  testInfo.annotations.push({ type: "retour", description: await dernierToast(page) });
  await expect(retour).toBeHidden();
  await page.getByRole("tab", { name: "Retours" }).click();
  const ligneRetour = page.getByTestId("return-row").filter({ hasText: client });
  await expect(ligneRetour).toContainText(/RET-\d{4}-\d{4}/);
  await expect(ligneRetour, "numéro de l'avoir lié").toContainText(/(CN|AV)-\d{4}-\d{4}/);
  await ligneRetour.click();
  const vueRetour = page.getByRole("dialog", { name: /^Retour RET-/ });
  await expect(vueRetour.getByRole("region", { name: "Lignes", exact: true })).not.toContainText("Aucune ligne");
  const retourPdf = downloadDocumentPreview(page, vueRetour.getByTestId("btn-document-pdf")); // fichier du lien « Télécharger le PDF », pas celui du cadre d\'aperçu
  await verifierPdf(await retourPdf, /^retour-.*\.pdf$/);
  await page.keyboard.press("Escape");

  await obs.joindre(testInfo);
  expect(obs.incidents, JSON.stringify(obs.incidents, null, 1)).toEqual([]);
});
