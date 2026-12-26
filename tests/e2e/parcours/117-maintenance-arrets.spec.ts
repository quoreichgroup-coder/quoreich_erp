import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, codeAttribue, vuePlanning, chercherOrdreOuvert } from "./maintenance-outils";

/*
 * Maintenance V268 (module « en développement ») : un ordre qui exige l'arrêt de l'équipement crée un conflit tant qu'il
 * n'est pas rattaché ; il est regroupé dans une fenêtre d'arrêt planifiée, puis détaché quand l'arrêt est annulé.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const jour = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

test("maintenance : arrêt planifié et regroupement des ordres", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Broyeur ${RUN}`, objet = `Remplacer les marteaux ${RUN}`;

  obs.etape("équipement, anomalie et ordre");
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
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/OTM-\d{4}-\d{4}/);
  const numero = (await page.locator("tr").filter({ hasText: objet }).innerText()).match(/OTM-\d{4}-\d{4}/)![0];

  obs.etape("ordre planifié avec arrêt requis : conflit");
  await page.goto("/maintenance/transactions?tab=planning&view=orders");
  const panneau = page.getByRole("tabpanel", { name: "Planification" });
  const ligne = panneau.locator("tr").filter({ hasText: objet });
  await chercherOrdreOuvert(page, objet);
  await ligne.getByRole("button", { name: "Planifier" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Début").fill(jour(7));
  await d.getByLabel("Fin").fill(jour(8));
  await d.getByRole("switch", { name: "Exige l'arrêt de l'équipement" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligne).toContainText("à rattacher");
  await expect(page.getByTestId("eam-planning-conflicts")).toContainText(`Ordre ${numero} : il exige un arrêt`);

  obs.etape("diagramme de Gantt : barre de l'ordre");
  await vuePlanning(page, "Planning");
  const barre = page.getByTestId("eam-gantt").getByRole("button", { name: new RegExp(`^${numero} `) });
  // L'objet se lit dans le tableau des ordres, à gauche de la frise : la barre ne porte plus de texte coupé.
  await expect(page.getByTestId("eam-gantt").getByTestId("eam-gantt-row").filter({ hasText: numero })).toContainText(objet);
  await expect(barre).toHaveAccessibleName(new RegExp(`^${numero} ${objet}`));
  await expect(barre).toHaveAccessibleName(/\d{2}\/\d{2}\/\d{4} → \d{2}\/\d{2}\/\d{4}$/);

  obs.etape("arrêt planifié et regroupement");
  await vuePlanning(page, "Arrêts planifiés");
  await panneau.getByRole("button", { name: "Nouvel arrêt" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(`Arrêt annuel ${RUN}`);
  await d.getByLabel("Début *").fill(jour(5));
  await d.getByLabel("Fin *").fill(jour(10));
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Arrêt enregistré")).toBeVisible();
  const arret = await codeAttribue(page, `Arrêt annuel ${RUN}`, /ARP-\d{4}-\d+/);
  const ligneArret = panneau.locator("tr").filter({ hasText: arret });
  await expect(ligneArret).toContainText("Planifié");
  await ligneArret.getByRole("button", { name: "Regrouper des ordres" }).click();
  d = page.getByRole("dialog");
  await expect(d.getByLabel(new RegExp(`${numero} — `))).toBeChecked();
  // Les ordres d'exécutions précédentes qui exigent aussi l'arrêt sont présélectionnés : ne garder que celui-ci.
  const elements = d.getByTestId("eam-shutdown-orders").locator("li");
  for (const texte of await elements.allInnerTexts()) {
    if (texte.includes(numero)) continue;
    await elements.filter({ hasText: texte.split(" — ")[0] }).getByRole("checkbox").uncheck();
  }
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Ordres regroupés dans l'arrêt")).toBeVisible();
  await expect(ligneArret.locator("td").nth(5)).toHaveText("1", { useInnerText: true });
  await vuePlanning(page, "Ordres ouverts");
  await chercherOrdreOuvert(page, objet);
  await expect(ligne).toContainText(arret);
  await expect(page.getByTestId("eam-planning-conflicts")).not.toContainText(`Ordre ${numero} : il exige un arrêt`);

  obs.etape("arrêt annulé : ordre détaché");
  await vuePlanning(page, "Arrêts planifiés");
  await ligneArret.getByRole("button", { name: "Modifier" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Statut").selectOption("cancelled");
  await expect(d).toContainText("détache ses ordres");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligneArret).toContainText("Annulé");
  await vuePlanning(page, "Ordres ouverts");
  await chercherOrdreOuvert(page, objet);
  await expect(ligne).toContainText("à rattacher");

  obs.etape("Gantt : la barre ouvre l'ordre");
  await vuePlanning(page, "Planning");
  await barre.click();
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  await expect(page.locator("tr[data-state=selected]")).toContainText(numero);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
