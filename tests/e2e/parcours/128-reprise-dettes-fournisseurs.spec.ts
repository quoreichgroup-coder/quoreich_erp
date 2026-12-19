import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, dernierToast } from "./outils";

/*
 * BL-PRC-11 (V330, option A): supplier payables take-over.
 *   • a file with an unknown supplier is refused whole, with the line to correct;
 *   • the corrected file takes over the invoices (no journal entry), the batch and its invoices are listed,
 *     and the reconciliation shows the aged balance at the cut-off date against the supplier account;
 *   • replaying the same file creates nothing;
 *   • a batch with no payment is cancelled with a reason.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const jour = (decalage: number) => new Date(Date.now() + decalage * 86400000).toISOString().slice(0, 10);

async function deposer(page: Page, nom: string, lignes: string[]) {
  const contenu = ["Fournisseur;IFU / NIF;N° facture;Date facture;Échéance;Reste dû", ...lignes].join("\r\n");
  await page.getByLabel("Fichier des dettes fournisseurs").setInputFiles({ name: nom, mimeType: "text/csv", buffer: Buffer.from("\ufeff" + contenu, "utf8") });
  await expect(page.getByTestId("ap-opening-preview")).toContainText(nom);
}

test("reprise des dettes fournisseurs : tout ou rien, sans doublon, rapprochement, annulation", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const nom = `${RUN} Fournisseur reprise`;
  const ifu = `IFU-REP-${RUN}`;

  obs.etape("fournisseur de la reprise");
  await page.goto("/suppliers");
  await page.getByRole("button", { name: "Ajouter un fournisseur" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom du fournisseur *").fill(nom);
  await d.getByLabel("IFU / NIF").fill(ifu);
  await d.getByRole("button", { name: "Créer" }).click();
  await expect(d).toBeHidden();

  obs.etape("écran de reprise, modèle Excel");
  await page.goto("/payables/transactions?tab=opening");
  await expect(page.getByTestId("ap-opening")).toBeVisible();
  const telechargement = page.waitForEvent("download");
  await page.getByRole("button", { name: "Modèle (Excel)" }).click();
  const modele = await (await telechargement).path();
  expect((await import("node:fs")).readFileSync(modele).subarray(0, 2).toString()).toBe("PK");
  await page.getByLabel("Date de reprise").fill(jour(-1));

  obs.etape("fichier avec un fournisseur inconnu : refusé entièrement");
  await deposer(page, `dettes-${RUN}-erreur.csv`, [
    `${nom};;FR-${RUN}-1;${fr(jour(-60))};${fr(jour(-30))};150 000,00`,
    `Inconnu ${RUN};;FR-${RUN}-X;${fr(jour(-10))};${fr(jour(20))};1 000`,
  ]);
  await page.getByRole("button", { name: "Reprendre les factures" }).click();
  const anomalies = page.getByTestId("ap-opening-anomalies");
  await expect(anomalies).toContainText("rien n'a été repris");
  await expect(anomalies).toContainText(`Inconnu ${RUN}`);
  await expect(anomalies.locator("tbody tr").first()).toContainText("3");

  obs.etape("fichier corrigé : deux factures reprises, sans écriture");
  const lignes = [
    `${nom};;FR-${RUN}-1;${fr(jour(-60))};${fr(jour(-30))};150 000,00`,
    `;${ifu};FR-${RUN}-2;${fr(jour(-5))};${fr(jour(25))};40 000,50`,
  ];
  await deposer(page, `dettes-${RUN}.csv`, lignes);
  await expect(page.getByTestId("ap-opening-preview")).toContainText(/190\s000,5/);
  await page.getByRole("button", { name: "Reprendre les factures" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "2 facture(s) reprise(s)" })).toBeVisible();
  const lot = page.getByRole("row").filter({ hasText: `dettes-${RUN}.csv` });
  await expect(lot).toContainText("REPF-");
  await expect(lot).toContainText(/190\s000,5/);
  await expect(page.getByTestId("ap-opening-reconciliation")).toContainText("Balance âgée fournisseurs");
  testInfo.annotations.push({ type: "rapprochement", description: await page.getByTestId("ap-opening-reconciliation").innerText() });

  obs.etape("détail du lot");
  await lot.getByRole("button", { name: /Voir le lot/ }).click();
  const detail = page.getByRole("dialog");
  await expect(detail).toContainText(`FR-${RUN}-1`);
  await expect(detail).toContainText(`FR-${RUN}-2`);
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();

  obs.etape("rejeu du même fichier : rien de nouveau");
  await page.mouse.move(0, 0);
  await deposer(page, `dettes-${RUN}.csv`, lignes);
  await page.getByRole("button", { name: "Reprendre les factures" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Rien de nouveau : 2 facture(s) déjà reprise(s)" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: `dettes-${RUN}.csv` })).toHaveCount(1);

  obs.etape("lot sans règlement : annulé avec motif");
  await deposer(page, `complement-${RUN}.csv`, [`${nom};;FR-${RUN}-3;${fr(jour(-2))};${fr(jour(10))};7 000`]);
  await page.getByRole("button", { name: "Reprendre les factures" }).click();
  const complement = page.getByRole("row").filter({ hasText: `complement-${RUN}.csv` });
  await expect(complement).toContainText("REPF-");
  // The button opens a modal prompt while the click is still in progress: activate it from the keyboard.
  await complement.getByRole("button", { name: /Annuler le lot/ }).focus();
  await page.keyboard.press("Enter");
  const motif = page.getByRole("dialog");
  await motif.locator("#app-dialog-answer").fill("Doublon du fichier principal");
  await motif.getByRole("button", { name: "Confirmer" }).click();
  await expect(complement).toContainText("Annulée");
  testInfo.annotations.push({ type: "message", description: await dernierToast(page) });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
