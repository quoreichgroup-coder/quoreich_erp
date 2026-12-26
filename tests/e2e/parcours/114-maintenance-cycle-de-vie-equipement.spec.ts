import { test, expect, type Locator, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, fermerFiche } from "./maintenance-outils";

/*
 * Maintenance V266 (module « en développement ») : fiche équipement et cycle de vie — prévu → mise en service →
 * installation sur un emplacement → démontage → déclassement — puis historique des relevés et annulation du dernier.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026). Le module est activé par le parcours 111 ou 113.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

async function choisir(select: Locator, texte: string) {
  await select.selectOption({ label: await select.locator("option", { hasText: texte }).first().innerText() });
}

async function etape(page: Page, bouton: string, remplir: (d: Locator) => Promise<void>) {
  const fiche = page.getByTestId("eam-equipment-sheet");
  await fiche.getByRole("button", { name: bouton, exact: true }).click();
  const d = page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: bouton, exact: true }) });
  await remplir(d);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, `${bouton} : enregistré`)).toBeVisible();
}

test("maintenance : fiche équipement, cycle de vie et relevés", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Pompe doseuse ${RUN}`, emplacement = `ST${RUN}`.slice(0, 30), point = `Compteur d'heures ${RUN}`;

  obs.etape("emplacement fonctionnel et équipement prévu");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/master-data?tab=locations");
  await page.getByRole("button", { name: "Nouvel emplacement" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code *").fill(emplacement);
  await d.getByLabel("Nom *").fill(`Station de traitement ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  d = page.getByRole("dialog");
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
  await d.getByLabel("Statut technique").selectOption("planned");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(ligne).toContainText("Prévu");

  obs.etape("mise en service, installation, démontage, déclassement");
  await ligne.getByRole("button", { name: "Fiche" }).click();
  const fiche = page.getByTestId("eam-equipment-sheet");
  await expect(fiche).toContainText("Prévu");
  await expect(fiche.getByRole("button", { name: "Déclasser" })).toBeVisible();
  await etape(page, "Mettre en service", async () => undefined);
  await expect(fiche).toContainText("En service");

  await etape(page, "Installer", async (dialog) => {
    await choisir(dialog.getByLabel("Emplacement fonctionnel *"), emplacement);
    await dialog.getByLabel("Motif").fill("Mise en place initiale");
  });
  await expect(fiche).toContainText(`Installation : ${emplacement}`);
  // V485 : la fiche de l'emplacement montre l'équipement ; ses pièces et les composants d'un ensemble s'y dépliaient.
  const adresse = page.url();
  await page.goto("/maintenance/master-data?tab=locations");
  await page.getByLabel("Rechercher un emplacement").fill(emplacement);
  await expect(page.locator("tr").filter({ hasText: emplacement })).toContainText("1");
  await page.getByRole("link", { name: emplacement, exact: true }).click();
  const lieu = page.getByTestId("eam-location-sheet"), arbre = lieu.getByTestId("eam-structure");
  await expect(arbre).toContainText(equipement);
  await lieu.getByRole("button", { name: "Modifier les pièces" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Ajouter une pièce" }).click();
  await d.getByLabel("Pièce 1 *").selectOption({ index: 1 });
  await d.getByLabel("Quantité").fill("2");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(arbre.locator('tr[data-kind="item"]').first()).toContainText("2");
  await page.goto(adresse);
  // Installé : pas de déclassement possible avant le démontage.
  await expect(fiche.getByRole("button", { name: "Déclasser" })).toHaveCount(0);

  await etape(page, "Démonter", async (dialog) => {
    // Le démontage ne peut pas précéder l'installation enregistrée à l'instant : on garde l'heure proposée.
    await dialog.getByLabel("Motif *").fill(`Fuite au joint ${RUN}`);
  });
  await expect(fiche).toContainText("non installé");
  await expect(fiche).toContainText(`Fuite au joint ${RUN}`);

  await etape(page, "Déclasser", async (dialog) => {
    await dialog.getByLabel("Motif *").fill("Remplacée par un modèle neuf");
  });
  await expect(fiche).toContainText("Déclassé le");
  await expect(fiche.getByRole("button", { name: "Installer" })).toHaveCount(0);
  await fermerFiche(page);
  await chercherEquipement(page, equipement);
  await expect(ligne).toContainText("Déclassé");

  obs.etape("relevés : historique et annulation du dernier");
  // Un équipement déclassé n'accepte plus de point : on mesure le groupe électrogène du parcours 113 s'il existe.
  await page.goto("/maintenance/transactions?tab=preventive&section=points");
  await page.getByRole("button", { name: "Nouveau point" }).click();
  d = page.getByRole("dialog");
  const options = d.getByLabel("Équipement").locator("option");
  const libelles = (await options.allInnerTexts()).filter((t) => t.trim() && !t.includes("Pompe doseuse") && !t.startsWith("—"));
  expect(libelles.length).toBeGreaterThan(0);
  await d.getByLabel("Équipement").selectOption({ label: libelles.find((t) => t.includes("Groupe électrogène")) ?? libelles[0] });
  await d.getByLabel("Libellé *").fill(point);
  await d.getByLabel("Type").selectOption("counter");
  await d.getByLabel("Unité *").fill("h");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  for (const valeur of ["10", "25"]) {
    await page.locator("tr").filter({ hasText: point }).getByRole("button", { name: "Saisir un relevé" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel(/^Valeur/).fill(valeur);
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
  }
  await page.locator("tr").filter({ hasText: point }).getByRole("button", { name: "Relevés" }).click();
  d = page.getByRole("dialog");
  await expect(d.locator("tbody tr")).toHaveCount(2);
  // Seul le dernier relevé valide d'un compteur s'annule.
  await expect(d.getByRole("button", { name: "Annuler", exact: true })).toHaveCount(1);
  await d.getByRole("button", { name: "Annuler", exact: true }).click();
  await d.getByLabel("Motif de l'annulation *").fill("Erreur de saisie");
  await d.getByRole("button", { name: "Confirmer l'annulation" }).click();
  await expect(toast(page, "Relevé annulé")).toBeVisible();
  await expect(d.locator("tbody tr").filter({ hasText: "Annulé" })).toHaveCount(1);
  await expect(d.getByRole("button", { name: "Annuler", exact: true })).toHaveCount(1);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
