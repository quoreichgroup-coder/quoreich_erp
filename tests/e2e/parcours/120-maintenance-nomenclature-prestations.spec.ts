import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, actionOrdre, fermerFiche } from "./maintenance-outils";

/*
 * Maintenance V266 / V268 (module « en développement ») : nomenclature d'un équipement (pièce de rechange) puis
 * prestation externe sur un ordre, demandée à l'achat avec l'ordre (demande d'achat brouillon liée).
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test("maintenance : nomenclature et prestation externe demandée à l'achat", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Motopompe immergée ${RUN}`, objet = `Rebobinage moteur ${RUN}`, prestation = `Rebobinage externe ${RUN}`;

  obs.etape("équipement décrit et nomenclature");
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
  const ligne = page.locator("tr").filter({ hasText: equipement });
  await ligne.getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await ligne.getByRole("button", { name: "Fiche" }).click();
  const fiche = page.getByTestId("eam-equipment-sheet");
  await fiche.getByRole("button", { name: "Modifier la nomenclature" }).click();
  d = page.getByRole("dialog").filter({ hasText: "Nomenclature" }).last();
  await d.getByRole("button", { name: "Ajouter une pièce" }).click();
  await d.getByLabel("Pièce 1 *").selectOption({ index: 1 });
  const piece = (await d.getByLabel("Pièce 1 *").locator("option:checked").innerText()).split(" — ")[0];
  await d.getByLabel("Quantité").fill("2");
  await d.getByLabel("Note").fill("Joint d'étanchéité");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(toast(page, "Nomenclature enregistrée")).toBeVisible();
  await expect(page.getByTestId("eam-equipment-bom")).toContainText(`${piece} — `);
  await expect(page.getByTestId("eam-equipment-bom")).toContainText("Joint d'étanchéité");
  await fermerFiche(page);

  obs.etape("ordre et prestation externe");
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  const ligneOrdre = page.locator("tr").filter({ hasText: objet });
  await expect(ligneOrdre).toContainText(/OTM-\d{4}-\d{4}/);
  await ligneOrdre.click();
  await actionOrdre(page, "Prestations");
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une prestation" }).click();
  await d.getByLabel("Prestation 1 *").fill(prestation);
  await d.getByLabel("Quantité").fill("2");
  await d.getByLabel("Coût unitaire estimé (XOF)").fill("15000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Prestations enregistrées")).toBeVisible();
  await expect(page.getByTestId("eam-order-services").locator("tr").filter({ hasText: prestation })).toContainText(/2.*15\s000.*30\s000/);

  obs.etape("pièce qui manque : à demander, puis demandée");
  await actionOrdre(page, "Modifier");
  const panneau = page.getByRole("dialog");
  await panneau.getByRole("tab", { name: /Composants/ }).click();
  await panneau.getByRole("button", { name: "Ajouter une pièce" }).click();
  await panneau.locator("#eam-mat-item-0").selectOption({ label: await panneau.locator("#eam-mat-item-0 option", { hasText: piece }).first().innerText() });
  await panneau.locator("#eam-mat-wh-0").selectOption({ index: 1 });
  await panneau.locator("#eam-mat-qty-0").fill("9000");
  await panneau.getByRole("button", { name: "Enregistrer" }).click();
  await expect(panneau).toBeHidden();
  await page.getByTestId("eam-order-sections").getByRole("tab", { name: /Composants/ }).click();
  await expect(page.getByTestId("eam-order-parts")).toContainText("À demander");
  await expect(page.getByTestId("eam-order-supply")).toContainText("Aucune demande");

  obs.etape("demande d'achat de la prestation");
  await actionOrdre(page, "Demander l'achat");
  // Revue UX R1 : la demande d'achat se confirme avant d'être créée.
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmer" }).click();
  await expect(toast(page, "Demande d'achat créée")).toBeVisible();
  await page.getByTestId("eam-order-sections").getByRole("tab", { name: /Composants/ }).click();
  await expect(page.getByTestId("eam-order-parts")).toContainText("Demandée");
  await expect(page.getByTestId("eam-order-supply")).toContainText(/PR-/);
  await expect(page.locator("section", { hasText: "Demandes d'achat" }).last()).toContainText(/PR-.* · /);
  await testInfo.attach("pieces-demandees.png", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await page.goto("/maintenance/transactions?tab=orders");
  await page.getByTestId("eam-orders-situations").getByRole("button", { name: "Pièces à suivre" }).click();
  await page.locator("#eam-orders-search").fill(objet);
  await expect(page.locator("tbody tr").filter({ hasText: objet }).first()).toContainText("Demandée");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
