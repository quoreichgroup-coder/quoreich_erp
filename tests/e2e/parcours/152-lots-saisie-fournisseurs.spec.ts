import { test, expect } from "@playwright/test";
import { aujourdhui, confirmerAction, RUN, surveiller } from "./outils";
import { champ, ligne } from "./champs";
import { creerFournisseur, pageApprobateur, parametresFournisseurs } from "./actions";

/*
 * Grand livre + Fournisseurs (audit 68, V510 à V513), de bout en bout : un lot de deux factures est vérifié puis soumis,
 * une seconde personne approuve, l'écriture cite son lot ; un avoir sans facture s'impute puis son solde se rembourse.
 * Les données restent dans la société de test, sous des noms lisibles.
 */
const fournisseur = `Transports Sahel ${RUN}`;
const lot = `Transports du chantier de Kaya ${RUN}`;
const numeros = [`TS-${RUN}-01`, `TS-${RUN}-02`];

test("lot de saisie : vérifier, soumettre, approuver ; puis avoir sans facture, imputé et remboursé", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  obs.etape("réglages et fournisseur");
  await parametresFournisseurs(page, "optional", false);
  await creerFournisseur(page, fournisseur);

  obs.etape("créer un lot et y saisir deux factures");
  await page.goto("/payables/transactions?tab=batches");
  await page.getByRole("button", { name: "Nouveau lot" }).click();
  await page.getByLabel("Description").fill(lot);
  await page.getByRole("button", { name: "Créer le lot" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(lot) })).toBeVisible();
  const numeroLot = (await page.getByRole("heading", { name: new RegExp(lot) }).locator("span").first().innerText()).trim();
  expect(numeroLot).toMatch(/^LS-FF-\d{6}$/);
  for (const [i, numero] of numeros.entries()) {
    await page.getByRole("button", { name: "Nouvelle facture dans ce lot" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByLabel("Lot", { exact: true })).not.toHaveValue("");
    await d.locator("select").first().selectOption({ label: fournisseur });
    await champ(d, "N° facture").fill(numero);
    await d.getByLabel("Libellé ligne 1").fill("Transport de ciment Ouagadougou - Kaya");
    await d.getByLabel("Quantité ligne 1").fill("1");
    await d.getByLabel("Prix unitaire ligne 1").fill(String(150000 * (i + 1)));
    await d.getByRole("button", { name: "Créer" }).click();
    await expect(d).toBeHidden();
  }
  const lignes = page.getByTestId("ap-batch-invoice");
  await expect(lignes).toHaveCount(2);
  await expect(page.getByTestId("ap-batch-total")).toContainText(/450.000/);

  obs.etape("comptes prévus, vérifier, soumettre");
  await page.getByRole("button", { name: `Voir les comptes de ${numeros[0]}` }).click();
  await expect(page.getByTestId("journal-entry-preview")).toContainText("Prévision");
  await expect(page.getByTestId("journal-entry-preview")).toContainText("Équilibrée");
  await page.getByRole("button", { name: "Vérifier le lot" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "2 factures peuvent être soumises" })).toBeVisible();
  await expect(lignes.filter({ hasText: "Brouillon" })).toHaveCount(2);
  await page.getByRole("button", { name: "Soumettre le lot (2)" }).click();
  await confirmerAction(page);
  await expect(lignes.filter({ hasText: "En approbation" })).toHaveCount(2);

  obs.etape("une seconde personne approuve les deux factures du lot");
  const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
  await pa.goto("/payables/transactions?tab=batches");
  await pa.getByRole("button", { name: numeroLot }).click();
  await pa.getByRole("checkbox", { name: "Sélectionner toutes les factures affichées du lot" }).check();
  await pa.getByTestId("bulk-bar-ap").getByRole("button", { name: /Approuver/ }).click();
  await confirmerAction(pa);
  await expect(pa.getByTestId("ap-batch-invoice").filter({ hasText: "Comptabilisée" })).toHaveCount(2);
  await ctx.close();

  obs.etape("l'écriture existe et le grand livre cite le lot de saisie");
  await page.goto("/payables/transactions?tab=batches");
  await page.getByRole("button", { name: numeroLot }).click();
  await page.getByRole("button", { name: "Écritures du lot" }).click();
  await expect(page.getByTestId("ap-batch-entries-total")).toContainText("Équilibrée");
  await expect(page.getByTestId("ap-batch-entry-line").filter({ hasText: "401" })).toHaveCount(2);
  await testInfo.attach("ecritures-du-lot", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  obs.etape("avoir sans facture d'origine");
  await page.goto("/payables/transactions?tab=credit-notes");
  await page.getByRole("button", { name: /Avoir sans facture/ }).click();
  const a = page.getByRole("dialog");
  await a.locator("#ap-direct-supplier").selectOption({ label: fournisseur });
  await a.locator("#ap-direct-reason").fill("Ristourne annuelle 2026");
  await a.locator("#ap-direct-date").fill(aujourdhui());
  const compte = a.getByLabel(/Compte.*ligne 1/i);
  await compte.selectOption(await compte.locator("option", { hasText: /^6/ }).first().getAttribute("value") ?? "");
  await a.getByLabel(/Montant.*ligne 1/i).fill("60000");
  await a.getByRole("button", { name: /Comptabiliser/ }).click();
  await expect(a).toBeHidden();
  const avoir = page.getByTestId("ap-credit-note-row").filter({ hasText: fournisseur });
  await expect(avoir).toContainText(/60.000/);

  obs.etape("imputer une partie sur la première facture");
  await page.goto("/payables/transactions");
  await page.getByPlaceholder(/Rechercher/).first().fill(numeros[0]);
  await ligne(page, numeros[0]).getByRole("button", { name: numeros[0] }).click();
  const credits = page.getByTestId("invoice-supplier-advances");
  await credits.getByRole("textbox").fill("40000");
  await credits.getByRole("button").click();
  await expect(credits).toContainText(/20.000/);

  obs.etape("rembourser le solde");
  await page.goto("/payables/transactions?tab=credit-notes");
  await avoir.getByRole("button", { name: /Rembours/ }).click();
  await page.getByRole("dialog").locator("#ap-refund-method").selectOption("cash");
  await page.getByRole("dialog").getByRole("button", { name: /20.000/ }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(avoir.getByRole("button", { name: /Rembours/ })).toHaveCount(0);
  await testInfo.attach("avoirs-fournisseurs", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
