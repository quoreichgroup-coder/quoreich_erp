import { test, expect } from "@playwright/test";
import { identifiants, surveiller, verifierSocieteE2E } from "./outils";

/*
 * BL-PRC-09 / BL-PRC-10 (V240) on the data left in the test company by the earlier journeys (30-fournisseurs
 * approves and pays supplier invoices).
 *   • Aged balance at a date: the total by supplier equals the sum of the ranges, the 401 reconciliation is shown
 *     at the same date, and a date before any invoice gives an empty balance;
 *   • editable ranges: the column headers follow the entered limits;
 *   • planning: real treasury (active accounts), approved invoices only; "Payer" opens the supplier settlement
 *     with only the configured active payment methods.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const montant = (t: string) => Number(t.replace(/[^\d,-]/g, "").replace(",", ".")) || 0;

test("balance âgée à date rapprochée du 401 et planification des paiements sur données réelles", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);

  obs.etape("balance âgée du jour : total = somme des tranches, rapprochement 401");
  await page.goto("/payables/reporting");
  await verifierSocieteE2E(page);
  const rappro = page.getByTestId("ap-aging-reconciliation");
  await expect(rappro).toContainText("Écart");
  testInfo.annotations.push({ type: "rapprochement du jour", description: await rappro.innerText() });
  const tableau = page.getByRole("table", { name: "Balance âgée par fournisseur" });
  const total = page.getByTestId("ap-aging-total");
  if (await total.count()) {
    const cellules = tableau.locator("tfoot td");
    const n = await cellules.count();
    let somme = 0;
    for (let i = 1; i < n - 2; i++) somme += montant(await cellules.nth(i).innerText());
    expect(Math.round(somme * 100) / 100).toBeCloseTo(montant(await total.innerText()), 2);
  }

  obs.etape("tranches modifiables");
  await page.getByLabel("Tranches de retard (jours)").fill("15 45");
  await expect(tableau.locator("thead")).toContainText("1-15 j");
  await expect(tableau.locator("thead")).toContainText("16-45 j");
  await expect(tableau.locator("thead")).toContainText("+45 j");

  obs.etape("date antérieure à toute facture : balance vide");
  await page.getByLabel("Date de la balance").fill("2000-01-31");
  await expect(tableau).toContainText("Aucune dette ouverte à cette date");
  await expect(rappro).toContainText("Balance âgée 0");

  obs.etape("planification : trésorerie réelle, factures approuvées, règlement avec les modes paramétrés");
  await page.goto("/payables/payment-planning");
  await expect(page.getByTestId("ap-planning-cash")).toContainText(/compte\(s\) actif\(s\)/);
  await expect(page.getByTestId("ap-planning-cash")).not.toContainText("18 500 000");
  const lignes = page.getByRole("table", { name: "Échéancier de paiement" }).locator("tbody tr");
  await expect(lignes.first()).toBeVisible();
  const payer = page.getByRole("button", { name: "Payer" }).first();
  if (await payer.count()) {
    await payer.click();
    const dialogue = page.getByRole("dialog");
    const modes = await dialogue.locator("#st-method option").allInnerTexts();
    testInfo.annotations.push({ type: "modes proposés", description: modes.join(" | ") });
    expect(modes.length).toBeGreaterThan(0);
    expect(modes).not.toContain("Mobile money"); // the defaults of the AP settings do not include it
    await dialogue.getByRole("button", { name: "Annuler" }).click();
  }

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
