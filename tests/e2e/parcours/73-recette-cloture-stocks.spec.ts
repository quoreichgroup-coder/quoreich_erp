import { test, expect } from "@playwright/test";
import { identifiants, surveiller, verifierSocieteE2E, dernierToast } from "./outils";

/*
 * Recette Stocks, étape 5 de la fiche 38 : clôture d'un mois passé alors que des mouvements existent après lui.
 * La période est fixée par l'environnement (E2E_CLOTURE_STOCK, AAAA-MM) : une clôture verrouille le module Stocks
 * de la société de test pour ce mois, elle se décide donc explicitement. Sans période, le parcours est ignoré.
 * Rejoué sur une période déjà clôturée, il vérifie le refus idempotent et l'historique.
 */
const periode = process.env.E2E_CLOTURE_STOCK ?? "";
test.skip(!identifiants() || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periode), "identifiants absents ou E2E_CLOTURE_STOCK non fixée");

test(`recette stocks : clôture du mois ${periode} avec mouvements ultérieurs`, async ({ page }, testInfo) => {
  const obs = surveiller(page);
  await page.goto("/inventory/control");
  await verifierSocieteE2E(page);
  await page.getByLabel("Période (AAAA-MM)").fill(periode);
  const bouton = page.getByRole("button", { name: /Clôturer la période|Déjà clôturée/ });
  await expect(bouton).toBeVisible();
  if ((await bouton.innerText()).includes("Clôturer")) {
    obs.etape(`clôture de ${periode}`);
    await bouton.click();
    testInfo.annotations.push({ type: "clôture", description: await dernierToast(page, 60_000) });
    await expect(page.getByRole("button", { name: "Déjà clôturée" })).toBeVisible({ timeout: 60_000 });
  }
  obs.etape("historique : période figée, articles et valeur");
  const ligne = page.getByRole("row").filter({ hasText: periode }).first();
  await expect(ligne).toBeVisible();
  testInfo.annotations.push({ type: "historique", description: await ligne.innerText() });
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
