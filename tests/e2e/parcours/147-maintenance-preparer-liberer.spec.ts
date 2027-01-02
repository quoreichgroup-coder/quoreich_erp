import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * Gestion des travaux, lot WM-2 (V467) : la société règle ses contrôles avant libération. Avec « Personne affectée »
 * en « Bloquer », un ordre sans personne ne se libère pas et l'écran nomme le manque. Une fois la personne affectée,
 * il reste un avertissement (dates en « Avertir ») : « Libérer et imprimer » libère l'ordre et ouvre la job card.
 * Le parcours remet les contrôles et la séparation des tâches comme il les a trouvés, même en cas d'échec.
 * Règles, droits et isolation : MaintenancePreparerLibererIT.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const MODES = ["Ne pas contrôler", "Avertir", "Bloquer"] as const;
type Mode = (typeof MODES)[number];

/** Règle un contrôle avant libération ; rend le réglage trouvé. */
async function controle(page: Page, libelle: string, mode: Mode): Promise<Mode> {
  await page.goto("/maintenance/settings?tab=orders");
  const liste = page.getByTestId("eam-release-checks").getByLabel(`Rigueur du contrôle : ${libelle}`);
  await expect(liste).toBeEnabled({ timeout: 30_000 });
  const lu = (await liste.innerText()).trim();
  const avant = MODES.find((m) => m === lu) ?? "Ne pas contrôler";
  if (avant !== mode) {
    await liste.click();
    await page.getByRole("option", { name: mode, exact: true }).click();
    await expect(toast(page, "Contrôle enregistré").first()).toBeVisible();
    await expect(liste).toContainText(mode);
  }
  return avant;
}

/** Séparation des tâches à la libération ; rend l'état trouvé. */
async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible({ timeout: 30_000 });
  const avant = (await sod.getAttribute("aria-checked")) === "true";
  if (avant !== active) {
    await sod.click();
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(toast(page, "Paramètres enregistrés").first()).toBeVisible();
  }
  return avant;
}

const PERSONNE = "Personne affectée à chaque opération", DATES = "Début et fin prévus saisis";

test("maintenance : contrôles avant libération, blocage puis « Libérer et imprimer »", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const equipement = `Convoyeur WM2 ${RUN}`, objet = `Bande déchirée ${RUN}`;

  obs.etape("équipement du parcours");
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

  obs.etape("contrôles de la société : personne en « Bloquer », dates en « Avertir »");
  const sod = await separationDesTaches(page, false);
  const personneAvant = await controle(page, PERSONNE, "Bloquer");
  const datesAvant = await controle(page, DATES, "Avertir");
  try {
    obs.etape("avis, ordre, préparation sans personne");
    await page.goto("/maintenance/transactions?tab=notifications");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    d = page.getByRole("dialog");
    await d.locator("#eam-notify-equipment").selectOption({ label: await d.locator("#eam-notify-equipment option", { hasText: equipement }).innerText() });
    await d.locator("#eam-notify-title").fill(objet);
    await d.getByRole("button", { name: "Déclarer", exact: true }).click();
    await expect(d).toBeHidden();
    await page.locator("#eam-notifications-search").fill(objet);
    await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).press("Enter");
    await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
    await page.locator("tr").filter({ hasText: objet }).click();
    const fil = page.getByTestId("eam-order-steps");
    await expect(fil.locator('[aria-current="step"]')).toContainText("Préparé");
    await actionOrdre(page, "Modifier");
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Ajouter une opération" }).click();
    await d.getByLabel("Opération 1").fill("Remplacer la bande");
    await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(fil.locator('[aria-current="step"]')).toContainText("Libéré");

    obs.etape("libération bloquée : le manque est nommé");
    await actionOrdre(page, "Libérer");
    const constats = page.getByTestId("eam-release-findings");
    await expect(constats.getByTestId("eam-release-blocked")).toContainText("Personne non affectée");
    await expect(constats.getByRole("button", { name: "Libérer", exact: true })).toHaveCount(0);
    await constats.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(page.locator("p").getByText("Brouillon", { exact: true })).toBeVisible();

    obs.etape("préparation complétée : jour et personne de l'opération");
    await actionOrdre(page, "Modifier");
    d = page.getByRole("dialog");
    const personne = d.getByLabel("Personne (op. 1)");
    await expect(personne.locator("option")).not.toHaveCount(1);
    await personne.selectOption({ index: 1 });
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();

    obs.etape("avertissement sur les dates, puis « Libérer et imprimer »");
    await actionOrdre(page, "Libérer");
    await expect(constats.getByTestId("eam-release-warnings")).toContainText("Début et fin prévus à saisir");
    await expect(constats.getByTestId("eam-release-blocked")).toHaveCount(0);
    await constats.getByRole("button", { name: "Libérer et imprimer" }).click();
    await expect(toast(page, "Ordre libéré").first()).toBeVisible();
    // La job card s'ouvre seule sur l'ordre libéré.
    const apercu = page.getByRole("dialog").filter({ hasText: "Fiche d'intervention" });
    await expect(apercu).toBeVisible({ timeout: 60_000 });
    await page.keyboard.press("Escape");
    await expect(apercu).toBeHidden();
    await expect(page.locator("p").getByText("Libéré", { exact: true })).toBeVisible();
    await expect(fil.locator('[aria-current="step"]')).toContainText("En cours");
  } finally {
    await controle(page, PERSONNE, personneAvant);
    await controle(page, DATES, datesAvant);
    await separationDesTaches(page, sod);
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
