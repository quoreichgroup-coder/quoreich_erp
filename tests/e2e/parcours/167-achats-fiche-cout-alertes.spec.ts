import { test, expect } from "@playwright/test";
import { approuverFactureFournisseur, creerFournisseur, parametresFournisseurs } from "./actions";
import { champ, ligne } from "./champs";
import { aujourdhui, identifiants, RUN, surveiller } from "./outils";

/*
 * V623 et V624 : un fournisseur étranger, le coût rendu estimé avant la commande, la facture à payer annoncée par la cloche
 * et la fiche qui réunit commandes et dettes. Les alertes passent toutes les dix minutes, sauf installation d'essai réglée plus court.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
const PASSAGE = 11 * 60_000;

test("achats : coût rendu avant commande, facture annoncée par la cloche, fiche du fournisseur", async ({ page, browser }, testInfo) => {
  test.setTimeout(PASSAGE + 240_000);
  const obs = surveiller(page);
  const fournisseur = `${RUN} Pompes de Shanghai`;
  const facture = `${RUN}-FF1`;
  const d = page.getByRole("dialog");
  const fiche = page.getByTestId("supplier-sheet");

  obs.etape("fournisseur étranger, complété depuis sa fiche");
  await creerFournisseur(page, fournisseur);
  await page.getByLabel("Rechercher un fournisseur").fill(fournisseur);
  await page.getByRole("button", { name: fournisseur, exact: true }).click();
  await expect(fiche.getByTestId("supplier-payables")).toContainText("Solde net dû");
  await fiche.getByRole("button", { name: "Modifier la fiche" }).click();
  await d.getByLabel("Pays", { exact: true }).selectOption("CN");
  await d.getByLabel("Incoterm par défaut").selectOption("FOB");
  await d.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(d).toBeHidden();

  obs.etape("coût rendu estimé avant la commande, puis sur la commande enregistrée");
  await page.goto("/procurement/transactions?tab=po");
  await page.getByRole("button", { name: /Nouvelle commande/i }).click();
  await d.getByLabel("Fournisseur").selectOption({ label: fournisseur });
  await d.locator("#po-supply-type").selectOption("import");
  await d.getByLabel("Libellé ligne 1").fill("Pompe centrifuge");
  await d.getByLabel("Quantité ligne 1").fill("4");
  await d.getByLabel("Prix unitaire ligne 1").fill("250000");
  await d.getByRole("button", { name: "Estimer le coût rendu" }).click();
  const total = async () => Number((await d.getByTestId("landed-cost-total").innerText()).replace(/\D/g, ""));
  await expect.poll(total).toBeGreaterThanOrEqual(1_000_000);
  const estime = await total();
  // Une ligne libre n'a pas de catégorie TEC : l'estimation le dit au lieu de passer pour complète.
  await expect(d.getByTestId("landed-cost-gaps")).toContainText(/Pompe centrifuge|tarif douanier|Pays de dédouanement/);
  await d.getByRole("button", { name: "Créer la commande" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("searchbox", { name: /Rechercher une commande/ }).fill(fournisseur);
  await page.getByTestId("purchase-order-row").getByRole("button", { name: /^PO-/ }).click();
  await d.getByRole("button", { name: "Estimer le coût rendu" }).click();
  await expect.poll(total, "même calcul avant et après l'enregistrement").toBe(estime);
  await page.keyboard.press("Escape");

  obs.etape("facture approuvée par un tiers, échéance du jour");
  await parametresFournisseurs(page, "optional", false);
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture fournisseur" }).click();
  await d.locator("select").first().selectOption({ label: fournisseur });
  await champ(d, "N° facture").fill(facture);
  await champ(d, "Date").fill(aujourdhui());
  await champ(d, "Échéance").fill(aujourdhui());
  await d.getByLabel("Libellé ligne 1").fill("Frais de dossier");
  await d.getByLabel("Quantité ligne 1").fill("1");
  await d.getByLabel("Prix unitaire ligne 1").fill("75000");
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toBeHidden();
  await ligne(page, facture).getByRole("button", { name: "Soumettre" }).click();
  await expect(ligne(page, facture)).toContainText("Soumise");
  await approuverFactureFournisseur(browser, testInfo.project.use.baseURL, facture);
  await parametresFournisseurs(page, "mandatory", true);

  obs.etape("la cloche l'annonce et ouvre la facture");
  await page.getByTestId("notification-bell").click();
  const alerte = page.getByRole("listitem").filter({ hasText: facture });
  await expect(alerte).toBeVisible({ timeout: PASSAGE });
  await expect(alerte).toContainText("Facture à payer");
  await alerte.getByRole("menuitem", { name: /^Ouvrir/ }).click();
  await expect(page).toHaveURL(/\/payables\/transactions\?invoice=/);
  await expect(page.getByRole("dialog", { name: `Facture ${facture}` })).toBeVisible();
  await page.keyboard.press("Escape");

  obs.etape("la fiche réunit commande et dette");
  await page.goto("/suppliers");
  await page.getByLabel("Rechercher un fournisseur").fill(fournisseur);
  await page.getByRole("button", { name: fournisseur, exact: true }).click();
  await expect(fiche.getByTestId("supplier-payables")).toContainText(/Factures à payer\s*75[\s\u202f]000/);
  await fiche.getByRole("tab", { name: "Commandes (1)" }).click();
  await expect(fiche.getByTestId("supplier-order-row")).toContainText("Brouillon");
  await fiche.getByRole("tab", { name: "Factures (1)" }).click();
  await expect(fiche.getByTestId("supplier-invoice-row")).toContainText(facture);
  await fiche.getByRole("tab", { name: "Articles et prix" }).click();
  await expect(fiche.getByText(/Aucun article dans le tarif/)).toBeVisible();
  await fiche.getByRole("tab", { name: "Historique" }).click();
  await expect(fiche.getByRole("tabpanel")).toContainText(/Champ|Aucun changement sensible/);
  await page.goBack();
  await expect(fiche).toHaveCount(0);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
