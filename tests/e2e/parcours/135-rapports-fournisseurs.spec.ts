import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { identifiants, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Rapports fournisseurs (audit 51, lot 1) sur les factures laissées par les parcours précédents
 * (30-fournisseurs) : analyse par compte de charge (A9), prévision par semaine (GAP-020), piste d'audit AP
 * (GAP-015). Lecture seule.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const montant = (t: string) => Number(t.replace(/[^\d,-]/g, "").replace(",", ".")) || 0;

test("rapports fournisseurs : compte de charge, prévision par semaine, piste d'audit", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const obs = surveiller(page);

  obs.etape("analyse par compte de charge : total = somme des lignes, parts = 100 %");
  await page.goto("/payables/reporting");
  await verifierSocieteE2E(page);
  await page.getByRole("tab", { name: "Analyse par poste" }).click();
  await page.getByLabel("Début de la période").fill("2000-01-01");
  await page.getByLabel("Fin de la période").fill("2099-12-31");
  const tableau = page.getByRole("table", { name: "Analyse par compte de charge" });
  const totalLigne = tableau.getByRole("row", { name: /^Total/ });
  await expect(totalLigne).toBeVisible();
  const lignes = await tableau.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent ?? "")));
  const detail = lignes.filter((l) => l[0] !== "Total");
  const total = montant(lignes.find((l) => l[0] === "Total")![1]);
  testInfo.annotations.push({ type: "analyse", description: JSON.stringify(lignes) });
  expect(detail.length).toBeGreaterThan(0);
  expect(detail.reduce((s, l) => s + montant(l[1]), 0)).toBeCloseTo(total, 2);
  expect(Math.abs(detail.reduce((s, l) => s + montant(l[3]), 0) - 100)).toBeLessThan(0.1);

  obs.etape("export du même tableau");
  const [fichier] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter", exact: true }).click()]);
  const csv = readFileSync(await fichier.path(), "utf8");
  for (const l of detail) expect(csv).toContain(l[0]);

  obs.etape("période sans facture");
  await page.getByLabel("Fin de la période").fill("2000-01-31");
  await expect(tableau).toContainText("Aucune facture fournisseur approuvée sur la période");

  obs.etape("prévision : semaine repérée par son lundi et son année");
  await page.getByRole("tab", { name: "Prévision paiements" }).click();
  await expect(page.getByText(/^Sem\. du \d{2}\/\d{2}\/\d{4}$/).first()).toBeVisible();

  obs.etape("piste d'audit AP : lots GLB-AP seulement");
  await page.goto("/payables/control");
  await page.getByRole("tab", { name: "Piste d'audit" }).click();
  const audit = page.getByRole("table", { name: "Piste d'audit AP" });
  await expect(audit).toContainText("GLB-AP");
  await expect(audit).not.toContainText("GLB-AR");

  obs.etape("téléphone : pas de débordement de la page");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/payables/reporting");
  await page.getByRole("tab", { name: "Analyse par poste" }).click();
  await expect(totalLigne).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
