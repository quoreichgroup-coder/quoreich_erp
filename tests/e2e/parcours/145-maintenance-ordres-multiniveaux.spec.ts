import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, ongletOrdre } from "./maintenance-outils";

/*
 * Maintenance après MVP, lot E4 (V462) : ordres multiniveaux. Un sous-ordre se crée depuis son ordre supérieur, qui le
 * liste ; la vue arborescente de la liste le range dessous ; le sous-ordre cite son ordre supérieur et s'en détache avec
 * un motif, gardé dans l'historique.
 * Profondeur, boucle, cycle de vie, coûts, paramètre, écritures simultanées et isolation : MaintenanceOrdresMultiniveauxIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test("maintenance : sous-ordre créé, rangé sous son ordre supérieur, puis détaché", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Broyeur niveaux ${RUN}`, objet = `Révision générale ${RUN}`, sousObjet = `Dépose du moteur ${RUN}`;

  obs.etape("équipement décrit, anomalie, ordre supérieur");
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
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
  const numero = (await page.locator("tr").filter({ hasText: objet }).innerText()).match(/OTM-\d{4}-\d{4}/)![0];

  obs.etape("sous-ordre créé depuis l'ordre supérieur");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("tr").filter({ hasText: objet }).click();
  await ongletOrdre(page, "Relations");
  const arbre = page.getByTestId("eam-order-tree");
  await expect(arbre.getByTestId("eam-order-parent")).toContainText("Aucun", { timeout: 30_000 });
  await arbre.getByTestId("eam-sub-order-create").click();
  d = page.getByRole("dialog");
  await expect(d).toContainText(`Sous-ordre de ${numero}`);
  // L'équipement de l'ordre supérieur est repris.
  await expect(d.locator("#eam-sub-equipment")).toContainText(equipement);
  await d.locator("#eam-sub-title").fill(sousObjet);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Sous-ordre créé")).toBeVisible();
  const enfants = arbre.getByTestId("eam-order-children");
  await expect(enfants).toContainText(sousObjet);
  const sousNumero = (await enfants.innerText()).match(/OTM-\d{4}-\d{4}/)![0];
  expect(sousNumero).not.toBe(numero);

  obs.etape("liste : vue arborescente, le sous-ordre sous son ordre supérieur");
  await page.goto("/maintenance/transactions?tab=orders");
  const liste = page.getByTestId("eam-orders-tree-toggle").getByRole("switch");
  await expect(liste).toBeVisible({ timeout: 30_000 });
  if ((await liste.getAttribute("aria-checked")) !== "true") await liste.click();
  const ligneParent = page.locator("tr").filter({ hasText: objet });
  await expect(ligneParent.getByTestId("eam-order-children-count")).toContainText("1");
  await expect(page.locator("tr").filter({ hasText: sousObjet })).toContainText(numero);

  obs.etape("le sous-ordre cite son ordre supérieur, puis s'en détache avec un motif");
  await page.locator("tr").filter({ hasText: sousObjet }).click();
  await ongletOrdre(page, "Relations");
  await expect(arbre.getByTestId("eam-order-parent")).toContainText(numero, { timeout: 30_000 });
  await arbre.getByTestId("eam-order-detach").click();
  d = page.getByRole("dialog");
  await expect(d).toContainText(`Détacher ${sousNumero} de ${numero}`);
  const confirmer = d.getByRole("button", { name: "Confirmer", exact: true });
  // Sans motif, le détachement n'est pas proposé.
  await expect(confirmer).toBeDisabled();
  await d.locator("#eam-tree-reason").fill(`Rattaché par erreur ${RUN}`);
  await confirmer.click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Ordre détaché")).toBeVisible();
  await expect(arbre.getByTestId("eam-order-parent")).toContainText("Aucun");

  obs.etape("l'ordre supérieur n'a plus de sous-ordre");
  await page.goto("/maintenance/transactions?tab=orders");
  await page.locator("tr").filter({ hasText: objet }).click();
  await ongletOrdre(page, "Relations");
  await expect(arbre).toContainText("Aucun sous-ordre.", { timeout: 30_000 });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
