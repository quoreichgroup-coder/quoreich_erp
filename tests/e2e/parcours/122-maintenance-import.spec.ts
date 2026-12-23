import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement } from "./maintenance-outils";

/*
 * Maintenance V266 (module « en développement ») : import en masse des emplacements et des équipements.
 * Un import avec un équipement inconnu est refusé en entier (l'emplacement du même fichier n'est pas créé) ;
 * le même fichier corrigé crée les emplacements et décrit l'équipement.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const csv = (name: string, lines: string[]) => ({ name, mimeType: "text/csv", buffer: Buffer.from(lines.join("\r\n"), "utf-8") });

test("maintenance : import des emplacements et des équipements, tout ou rien", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const site = `IMP${suffixe}`, ligne = `IMP${suffixe}-L1`;
  const equipement = `Presse à injecter ${RUN}`;

  obs.etape("équipement créé dans Stocks");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(equipement);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, equipement);
  const ligneEquipement = page.locator("tr").filter({ hasText: equipement });
  await expect(ligneEquipement).toContainText("Non décrit");
  const code = (await ligneEquipement.locator("td").nth(1).innerText()).trim();
  expect(code).not.toBe("");

  const emplacements = (avecLigne: boolean) => csv("emplacements.csv", [
    "Code;Nom;Code parent", `${site};Site import ${suffixe};`, ...(avecLigne ? [`${ligne};Ligne import ${suffixe};${site}`] : []),
  ]);

  obs.etape("import refusé en entier");
  await page.getByRole("button", { name: "Importer" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Fichier des emplacements").setInputFiles(emplacements(false));
  await expect(dialog.getByTestId("eam-import-locations-result")).toContainText("1 ligne(s) reconnue(s)");
  await dialog.getByLabel("Fichier des équipements").setInputFiles(csv("equipements.csv",
    ["Code équipement;Emplacement;Criticité;Mobile", `INCONNU-${suffixe};${site};Élevée;Non`]));
  await expect(dialog.getByTestId("eam-import-objects-result")).toContainText("1 ligne(s) reconnue(s)");
  obs.refusAttendu(/Import refusé/);
  await dialog.getByRole("button", { name: "Importer" }).click();
  await expect(toast(page, `équipement INCONNU-${suffixe} inconnu`)).toBeVisible();
  // Un seul message d'alerte dans la fenêtre : le refus de la base, avec la ligne en cause ; la consigne suit, sans alerte.
  await expect(dialog.getByRole("alert")).toHaveCount(1);
  await expect(dialog.getByTestId("eam-dialog-error")).toContainText(`INCONNU-${suffixe}`);
  await expect(dialog.getByText(/rien n'a été enregistré/)).toBeVisible();
  await dialog.getByRole("button", { name: "Annuler" }).click();
  // Des fichiers sont choisis : la fenêtre demande confirmation avant de perdre la saisie.
  const sortie = page.getByRole("alertdialog");
  await expect(sortie).toContainText("Votre saisie n'est pas enregistrée");
  await sortie.getByRole("button", { name: "Confirmer" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: "Emplacements fonctionnels" }).click();
  // Le changement d'onglet passe par l'URL et peut s'appliquer en différé : attendre qu'il soit visible, sinon
  // « Importer » ouvrirait le dialogue de l'onglet Équipements, démonté (et refermé) quand l'onglet change.
  await expect(page.getByRole("tab", { name: "Emplacements fonctionnels" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Emplacements fonctionnels" })).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: site })).toHaveCount(0);

  obs.etape("import corrigé");
  await page.getByRole("button", { name: "Importer" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Fichier des emplacements").setInputFiles(emplacements(true));
  await dialog.getByLabel("Fichier des équipements").setInputFiles(csv("equipements.csv",
    ["Code équipement;Emplacement;Criticité;Mobile", `${code};${ligne};Élevée;Non`]));
  await expect(dialog.getByTestId("eam-import-locations-result")).toContainText("2 ligne(s) reconnue(s)");
  await expect(dialog.getByTestId("eam-import-objects-result")).toContainText("1 ligne(s) reconnue(s)");
  await dialog.getByRole("button", { name: "Importer" }).click();
  await expect(dialog).toBeHidden();
  await expect(toast(page, "2 emplacement(s) créé(s), 0 mis à jour, 1 équipement(s) décrit(s)")).toBeVisible();
  await expect(page.locator("tr").filter({ hasText: ligne })).toContainText(`Ligne import ${suffixe}`);
  await page.getByRole("tab", { name: "Équipements" }).click();
  await chercherEquipement(page, equipement);
  await expect(ligneEquipement).toContainText(`Ligne import ${suffixe}`);
  await expect(ligneEquipement).toContainText("Élevée");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
