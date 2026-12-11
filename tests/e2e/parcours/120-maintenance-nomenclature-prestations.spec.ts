import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, SUR_SITE, surveiller, verifierSocieteE2E } from "./outils";

/*
 * Maintenance V251 / V253 (module « en développement ») : nomenclature d'un équipement (pièce de rechange) puis
 * prestation externe sur un ordre, demandée à l'achat avec l'ordre (demande d'achat brouillon liée).
 * Parcours sur site seulement (V231–V253 ne sont pas déployées dans le nuage).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
test.skip(!SUR_SITE, "V231–V253 ne sont pas déployées dans le nuage : parcours sur site seulement");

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
  await expect(page.getByTestId("eam-equipment-bom")).toContainText("(Joint d'étanchéité)");
  await page.keyboard.press("Escape");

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
  await page.getByRole("button", { name: "Prestations", exact: true }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une prestation" }).click();
  await d.getByLabel("Prestation 1 *").fill(prestation);
  await d.getByLabel("Quantité").fill("2");
  await d.getByLabel("Coût unitaire estimé (XOF)").fill("15000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Prestations enregistrées")).toBeVisible();
  await expect(page.getByText(new RegExp(`${prestation} · 2 × 15\\s000 XOF`))).toBeVisible();

  obs.etape("demande d'achat de la prestation");
  await page.getByRole("button", { name: "Demander l'achat" }).click();
  await expect(toast(page, "Demande d'achat créée")).toBeVisible();
  await expect(page.getByText(/Demande d'achat PR-/)).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
