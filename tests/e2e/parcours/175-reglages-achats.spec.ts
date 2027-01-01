import { test, expect } from "@playwright/test";
import { identifiants, surveiller } from "./outils";

/* V661 : ce qui était figé dans le code se règle à l'écran. Chaque valeur est relue après rechargement, puis rétablie. */
test.skip(!identifiants(), "identifiants du compte de test absents");

test("réglages des achats : taux de douane, demandes de prix, textes du portail, seuils de paiement", async ({ page }) => {
  const obs = surveiller(page);
  obs.etape("taux de douane de la société");
  await page.goto("/procurement/settings?tab=international");
  const taux = page.getByTestId("customs-tariffs");
  const ligne = taux.getByTestId("tariff-row").filter({ hasText: "Redevance de recette" });
  await taux.getByLabel("Pays affiché").selectOption("BF");
  await expect(taux.getByTestId("tariff-row").first()).toBeVisible();
  if (!(await ligne.count())) {
    await taux.getByRole("button", { name: "Ajouter un taux" }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Pays", { exact: true }).selectOption("BF");
    await d.getByLabel("Code", { exact: true }).fill("RECETTE");
    await d.getByLabel("Libellé", { exact: true }).fill("Redevance de recette");
    await d.getByLabel("Taux (%)", { exact: true }).fill("1,5");
    await d.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(d).toBeHidden();
  }
  await page.reload();
  await expect(ligne).toContainText("1,5");
  await expect(ligne).toContainText("Société");
  await ligne.getByRole("button", { name: /^Retirer/ }).click();
  await page.getByRole("alertdialog").or(page.getByRole("dialog")).last().getByRole("button", { name: /Retirer|Confirmer|OK/ }).click();
  await expect(ligne).toHaveCount(0);

  obs.etape("demandes de prix");
  const rfq = page.getByTestId("rfq-settings");
  const regler = async (jours: string) => {
    await page.goto("/procurement/settings?tab=controls");
    await rfq.getByLabel("Validité proposée des offres (jours)").fill(jours);
    await rfq.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await page.waitForLoadState("networkidle");
    await page.reload();
    await expect(rfq.getByLabel("Validité proposée des offres (jours)")).toHaveValue(jours);
  };
  await regler("45");
  await regler("30");

  obs.etape("textes du portail");
  await page.goto("/procurement/settings?tab=portal");
  const portail = page.getByTestId("portal-settings");
  await portail.getByText("Textes des courriels").click();
  const message = portail.locator("#portal-invite_message-fr");
  await expect(message).toHaveValue(/\{lien\}/);
  await message.fill("Bonjour sans lien");
  await expect(portail.getByText("Le message doit contenir {lien}.")).toBeVisible();
  await expect(portail.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();

  obs.etape("seuils de paiement à temps");
  page.on("dialog", (d) => d.accept());
  await page.goto("/payables/settings?tab=general");
  await expect(page.getByLabel("Paiement à temps : bon à partir de (%)")).toHaveValue(/\d+/);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus())).toEqual([]);
});
