import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement } from "./maintenance-outils";

/*
 * Maintenance V266 (module « en développement ») : caractéristiques (nombre, liste de valeurs), classe avec une
 * caractéristique obligatoire, équipement classé et valeurs relues à la réouverture de « Décrire ».
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

test("maintenance : classes, caractéristiques et valeurs d'un équipement", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const puissance = `PW${suffixe}`, energie = `EN${suffixe}`, classe = `PO${suffixe}`, equipement = `Pompe classée ${RUN}`;

  obs.etape("caractéristiques et classe");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/master-data?tab=classes");
  await page.getByRole("button", { name: "Nouvelle caractéristique" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(puissance);
  await d.getByLabel("Libellé *").fill(`Puissance ${suffixe}`);
  await d.getByLabel("Type").selectOption("number");
  await d.getByLabel("Unité").fill("kW");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("button", { name: "Nouvelle caractéristique" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(energie);
  await d.getByLabel("Libellé *").fill(`Énergie ${suffixe}`);
  await d.getByLabel("Type").selectOption("choice");
  await d.getByLabel("Valeurs (séparées par ;) *").fill("Diesel; Électrique");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: energie })).toContainText("Diesel, Électrique");

  await page.getByRole("button", { name: "Nouvelle classe" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(classe);
  await d.getByLabel("Nom *").fill(`Pompes ${suffixe}`);
  await d.getByRole("button", { name: "Ajouter une caractéristique" }).click();
  await d.getByLabel("Caractéristique 1").selectOption({ label: `${puissance} — Puissance ${suffixe}` });
  await d.locator("#eam-class-req-0").click();
  await d.getByRole("button", { name: "Ajouter une caractéristique" }).click();
  await d.getByLabel("Caractéristique 2").selectOption({ label: `${energie} — Énergie ${suffixe}` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: classe })).toContainText(`Puissance ${suffixe} *, Énergie ${suffixe}`);

  obs.etape("équipement classé");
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
  await d.getByLabel("Classe").selectOption({ label: `${classe} — Pompes ${suffixe}` });
  await d.getByLabel(`Puissance ${suffixe} (kW) *`).fill("7,5");
  await d.getByLabel(`Énergie ${suffixe}`).selectOption("Électrique");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Équipement décrit")).toBeVisible();

  obs.etape("valeurs relues");
  await ligne.getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await expect(d.getByLabel("Classe")).toHaveValue(/.+/);
  await expect(d.getByLabel(`Puissance ${suffixe} (kW) *`)).toHaveValue("7.5");
  await expect(d.getByLabel(`Énergie ${suffixe}`)).toHaveValue("Électrique");
  await d.getByRole("button", { name: "Annuler" }).click();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
