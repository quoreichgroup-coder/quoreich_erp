import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, codeAttribue, actionOrdre } from "./maintenance-outils";

/*
 * Maintenance V231–V267 (module « en développement ») : gamme avec contrôles, libération, application à un ordre,
 * préparation de l'ordre sans perdre les contrôles, saisie des contrôles (valeur hors plage → constat obligatoire),
 * nouvelle version de la gamme. Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible();
  if ((await sod.getAttribute("aria-checked")) === String(active)) return;
  await sod.click();
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
}

test("maintenance : gamme, contrôles de fin d'intervention et versions", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Convoyeur ${RUN}`, objet = `Bruit anormal ${RUN}`;

  obs.etape("équipement décrit");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("gamme avec deux contrôles, libérée");
  await page.goto("/maintenance/master-data?tab=task-lists");
  await page.getByRole("button", { name: "Nouvelle gamme" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(`Révision convoyeur ${RUN}`);
  await d.getByLabel("Opération 1 *").fill("Contrôler la courroie");
  await d.getByLabel("Heures").fill("1");
  await d.getByRole("button", { name: "Ajouter un contrôle" }).click();
  await d.getByLabel("Contrôle 1 *").fill("Tension courroie");
  await d.locator("#eam-tl-check-kind-0-0").selectOption("value");
  await d.getByLabel("Unité").fill("mm");
  await d.getByLabel("Minimum").fill("10");
  await d.getByLabel("Maximum").fill("20");
  await d.getByRole("button", { name: "Ajouter un contrôle" }).click();
  await d.getByLabel("Contrôle 2 *").fill("Absence de fuite");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const gamme = await codeAttribue(page, `Révision convoyeur ${RUN}`, /GAM-\d+/);
  const v1 = page.locator("tr").filter({ hasText: `${gamme} v1` });
  await expect(v1).toContainText("2 contrôle(s)");
  await expect(v1).toContainText("En préparation");
  await v1.getByRole("button", { name: "Libérer" }).click();
  await expect(v1).toContainText("Libérée");

  obs.etape("anomalie, ordre et gamme appliquée");
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  const ligneOrdre = page.locator("tr").filter({ hasText: objet });
  await expect(ligneOrdre).toContainText(/OTM-\d{4}-\d{4}/);
  await ligneOrdre.click();
  await actionOrdre(page, "Appliquer une gamme");
  d = page.getByRole("dialog");
  await d.getByLabel("Gamme libérée *").selectOption({ label: await d.getByLabel("Gamme libérée *").locator("option", { hasText: gamme }).innerText() });
  await d.getByRole("button", { name: "Appliquer" }).click();
  await expect(d).toBeHidden();
  const controles = page.getByTestId("eam-order-checks");
  await expect(controles).toContainText("Tension courroie : à saisir");
  await expect(controles).toContainText("Absence de fuite : à saisir");

  obs.etape("préparation de l'ordre : les contrôles restent");
  await actionOrdre(page, "Modifier");
  d = page.getByRole("dialog");
  await d.getByLabel("Heures prévues 1", { exact: true }).fill("1,5");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.getByTestId("eam-order-operations").locator("tr").filter({ hasText: "Contrôler la courroie" })).toContainText("1,5 h");
  await expect(controles).toContainText("Tension courroie : à saisir");

  obs.etape("libération et saisie des contrôles");
  await separationDesTaches(page, false);
  try {
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: objet }).click();
    await actionOrdre(page, "Libérer");
    await expect(toast(page, "Ordre libéré")).toBeVisible();
    await actionOrdre(page, "Saisir les contrôles");
    d = page.getByRole("dialog");
    await d.getByLabel("Valeur mesurée — Tension courroie").fill("25");
    await d.getByLabel("Résultat — Absence de fuite").selectOption("pass");
    // Hors plage : le constat devient obligatoire.
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await d.getByLabel("Constat — Tension courroie *").fill("Courroie détendue, retendue à 15 mm");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Contrôles enregistrés")).toBeVisible();
    await expect(controles).toContainText("Tension courroie : non conforme (Courroie détendue, retendue à 15 mm) — 25 mm");
    await expect(controles).toContainText("Absence de fuite : conforme");
  } finally {
    await separationDesTaches(page, true);
  }

  obs.etape("nouvelle version de la gamme");
  await page.goto("/maintenance/master-data?tab=task-lists");
  await page.locator("tr").filter({ hasText: `${gamme} v1` }).getByRole("button", { name: "Nouvelle version" }).click();
  await expect(toast(page, "Nouvelle version créée")).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: `${gamme} v2` })).toContainText("En préparation");
  await expect(page.locator("tr").filter({ hasText: `${gamme} v1` })).toContainText("Libérée");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
