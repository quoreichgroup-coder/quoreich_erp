import { test, expect } from "@playwright/test";
import { confirmerAction, identifiants, repondreAction, RUN, surveiller, verifierSocieteE2E } from "./outils";

/*
 * GL + Approvisionnement et import (audit 85, V690 à V695) : contrôles de clôture et cours de réception enregistrés et relus,
 * écritures d'une réception ouvertes depuis la pièce, frais saisi sans facture signalé, dossier clos avec un motif puis rouvert.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("clôture, écritures de réception et dossier d'import clos avec un motif", async ({ page }) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const toast = (t: string) => page.locator("[data-sonner-toast]").filter({ hasText: t }).last();

  obs.etape("réglages : contrôles de clôture et cours de réception");
  await page.goto("/procurement/settings?tab=controls");
  await verifierSocieteE2E(page);
  const receptions = page.getByLabel("Clôture : réceptions non facturées");
  const importation = page.getByLabel("Clôture : frais d'import non répartis");
  const cours = page.getByLabel("Cours des réceptions en devise");
  await expect(receptions).toBeEnabled();
  await expect(cours).toHaveValue("receipt");
  for (const [r, i] of [["info", "off"], ["warning", "warning"]]) {
    await receptions.selectOption(r);
    await importation.selectOption(i);
    const ecriture = page.waitForResponse((x) => ["PUT", "PATCH", "POST"].includes(x.request().method()) && /settings/.test(x.url()));
    await page.getByTestId("procurement-controls").getByRole("button", { name: "Enregistrer" }).click();
    expect((await ecriture).ok()).toBe(true);
    await page.reload();
    await expect(receptions).toHaveValue(r);
    await expect(importation).toHaveValue(i);
  }

  obs.etape("réception : écritures comptables");
  await page.goto("/procurement/transactions?tab=gr");
  const recue = page.getByTestId("purchase-receipt-row").filter({ hasText: "Terminée" }).first();
  await expect(recue).toBeVisible();
  await recue.getByRole("button", { name: "Voir" }).click();
  const ecritures = page.getByTestId("purchase-entries");
  await expect(ecritures).toContainText("Écritures comptables");
  await expect(ecritures).not.toContainText("Chargement");
  await page.keyboard.press("Escape");

  obs.etape("dossier d'import : frais sans facture, clôture avec motif, réouverture");
  await page.goto("/procurement/transactions?tab=imports");
  await page.getByRole("button", { name: "Dossier sans commande" }).click();
  const form = page.getByTestId("import-file-form");
  await form.getByLabel("Fournisseur *").selectOption({ index: 1 });
  await form.getByLabel("Transport").selectOption("sea");
  await form.getByLabel("Connaissement / LTA").fill(`GL-${RUN}`);
  await page.getByTestId("import-file-create").click();
  const detail = page.getByTestId("import-file-detail");
  await expect(detail).toContainText(`GL-${RUN}`);
  await detail.getByRole("tab", { name: "Coûts et douane", exact: true }).click();
  const frais = detail.getByTestId("import-cost-form");
  await frais.getByLabel("Type de frais").selectOption({ label: "Fret international" });
  await frais.getByLabel("Montant HT (XOF)").fill("25000");
  await frais.getByLabel("Libellé / facture").fill(`Fret à facturer ${RUN}`);
  await detail.getByTestId("import-cost-add").click();
  await expect(detail.getByTestId("import-cost-row").filter({ hasText: "Fret international" })).toContainText("sans facture");
  await expect(detail.getByTestId("purchase-entries")).toContainText("Aucune écriture");

  // Retirer un frais : la réponse sans corps ne doit pas passer pour une erreur, et la liste se relit.
  await frais.getByLabel("Type de frais").selectOption({ label: "Assurance transport" });
  await frais.getByLabel("Montant HT (XOF)").fill("4000");
  await detail.getByTestId("import-cost-add").click();
  const assurance = detail.getByTestId("import-cost-row").filter({ hasText: "Assurance transport" });
  await assurance.getByRole("button").click();
  await confirmerAction(page);
  await expect(assurance).toHaveCount(0);

  await detail.getByLabel("Statut du dossier").selectOption("closed");
  await repondreAction(page, "Envoi annulé, fret non dû");
  await expect(toast("Statut du dossier mis à jour")).toBeVisible();
  await expect(detail).toContainText("Clos sans répartir tous les frais : Envoi annulé, fret non dû");
  await expect(detail.getByTestId("import-cost-form")).toHaveCount(0);
  await detail.getByRole("button", { name: "Rouvrir le dossier" }).click();
  await expect(detail.getByTestId("import-cost-form")).toBeVisible();
  await expect(detail).not.toContainText("Clos sans répartir");
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
