import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, dernierToast, verifierSocieteE2E } from "./outils";

/*
 * Stocks (V553) : une sortie saisie en retard, datée avant un changement de coût. La société choisit de la refuser ou
 * de l'accepter ; une sortie qui rendrait impossible une fin de mois est toujours refusée. La clôture du mois qui suit
 * se vérifie avec le parcours 73 (E2E_CLOTURE_STOCK), car elle verrouille le module pour ce mois.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const jour = (decalageMois: number, j: number) => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + decalageMois, j)).toISOString().slice(0, 10);
};

async function regler(page: Page, valeur: "allow" | "block") {
  await page.goto("/inventory/settings?tab=traitement");
  const choix = page.getByLabel("Mouvements antidatés");
  await expect(choix).toBeEnabled();
  if ((await choix.inputValue()) !== valeur) {
    await choix.selectOption(valeur);
    await page.getByRole("button", { name: "Enregistrer le traitement" }).click();
    await dernierToast(page);
  }
  await page.reload();
  await expect(page.getByLabel("Mouvements antidatés")).toHaveValue(valeur);
}

test("stocks : sortie saisie en retard, refusée ou acceptée selon le réglage", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const article = `Riz 25 kg ${RUN}`;
  const depot = `M-${RUN}`;

  obs.etape("dépôt et article");
  await page.goto("/inventory/master-data?tab=warehouses");
  await verifierSocieteE2E(page);
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  await page.getByRole("dialog").getByLabel("Code").fill(depot);
  await page.getByRole("dialog").getByLabel("Libellé").fill(`Magasin ${RUN}`);
  await page.getByRole("dialog").getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("tab", { name: /Articles/ }).click();
  await page.getByRole("button", { name: "Nouvel article" }).click();
  const fiche = page.getByRole("dialog");
  await fiche.getByLabel("Libellé").fill(article);
  await expect(fiche.getByLabel("Unité", { exact: true }).locator("option")).not.toHaveCount(1);
  await fiche.getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
  await fiche.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fiche).toBeHidden();

  const adj = page.getByRole("dialog");
  const saisir = async (date: string, quantite: string, cout: string | null, motif: string) => {
    await page.goto("/inventory/transactions");
    await page.getByRole("button", { name: "Ajustement de stock" }).click();
    await adj.getByLabel("Article").selectOption({ label: await adj.getByLabel("Article").locator("option", { hasText: article }).innerText() });
    await adj.getByLabel("Dépôt").selectOption({ label: `${depot} — Magasin ${RUN}` });
    await adj.getByLabel("Date").fill(date);
    await adj.getByLabel("Quantité (±)").fill(quantite);
    if (cout) await adj.getByLabel("Coût unitaire (excédent)").fill(cout);
    await adj.getByLabel("Motif (obligatoire)").fill(motif);
    await adj.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  };

  try {
    obs.etape("deux entrées à des coûts différents, sur deux mois");
    await regler(page, "allow");
    await saisir(jour(-1, 5), "10", "10000", "Achat du mois passé");
    await expect(adj).toBeHidden();
    await saisir(jour(0, 1), "10", "20000", "Achat du mois en cours");
    await expect(adj).toBeHidden();

    obs.etape("réglage « Refusés » : la vente saisie en retard est refusée");
    obs.refusAttendu(/antidaté/);
    await regler(page, "block");
    await saisir(jour(-1, 28), "-4", null, "Vente saisie en retard");
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Mouvement antidaté refusé" }).first()).toBeVisible();
    await expect(adj).toBeVisible();

    obs.etape("réglage « Acceptés » : la même vente passe");
    await regler(page, "allow");
    await saisir(jour(-1, 28), "-4", null, "Vente saisie en retard");
    await expect(adj).toBeHidden();
    // Datée du mois passé, la vente peut être au-delà de la première page : on la cherche.
    await page.getByPlaceholder(/pièce, motif/).fill(article);
    const vente = page.getByTestId("stock-movement-row").filter({ hasText: article }).filter({ hasText: "-4" });
    await expect(vente, "sortie au coût moyen du jour de la saisie : 4 × 15 000").toContainText("60 000");

    obs.etape("une sortie supérieure au stock de la fin du mois passé reste refusée");
    obs.refusAttendu(/Sortie du .* refusée/);
    await saisir(jour(-1, 28), "-8", null, "Vente trop grande");
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Choisissez une date plus récente" }).first()).toBeVisible();
  } finally {
    obs.etape("réglage par défaut rétabli");
    await regler(page, "allow");
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
