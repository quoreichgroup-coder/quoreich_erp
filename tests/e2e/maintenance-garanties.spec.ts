import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Lot E3a (V460) : garanties reçues pour un équipement. Liste paginée et saisie dans les Données de base, bandeau
// « sous garantie » à la déclaration d'une anomalie et sur la fiche, rapport des garanties arrivant à terme, paramètres.
const debordement = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: import("@playwright/test").Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

for (const largeur of [390, 1440]) {
  test(`garanties à ${largeur}px : liste paginée, filtre et saisie d'une garantie au compteur`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/master-data?tab=warranties");
    const zone = page.getByTestId("eam-warranties");
    const tableau = zone.getByRole("table", { name: "Garanties" });
    await expect(tableau).toBeVisible({ timeout: 30_000 });
    // 18 garanties : 15 par page, la recherche et la barre de pagination apparaissent.
    await expect(tableau.locator("tbody tr")).toHaveCount(15);
    await expect(zone.getByTestId("eam-paged-bar")).toBeVisible();
    await expect(tableau.locator("tbody tr").first()).toContainText("EQ-0001");
    await expect(tableau.locator("tbody tr").first()).toContainText("Fin dans 20 j");
    await expect(tableau.locator("tbody tr").filter({ hasText: "EQ-0002" })).toContainText(/4\s000 h \(relevé 3\s200,5 h\)/);
    await zone.getByLabel("Afficher").selectOption("expiring");
    await expect(tableau.locator("tbody tr")).toHaveCount(1);
    await zone.getByLabel("Afficher").selectOption("expired");
    await expect(tableau.locator("tbody tr")).toContainText(["Expirée (date)"]);
    expect(await debordement(page), "liste sans débordement").toBeLessThanOrEqual(0);

    await zone.getByRole("button", { name: "Nouvelle garantie" }).click();
    const d = page.getByRole("dialog");
    const enregistrer = d.getByRole("button", { name: "Enregistrer" });
    await expect(enregistrer).toBeDisabled();
    await d.getByLabel("Équipement *").selectOption({ label: "EQ-0041 — " + (await d.getByLabel("Équipement *").locator("option[value=e40]").innerText()).split(" — ")[1] });
    await d.getByLabel("Fournisseur *").selectOption({ label: "Atlas Garant" });
    await d.getByLabel("Fin *").fill("2099-12-31");
    await expect(enregistrer).toBeEnabled();
    await d.getByLabel("Compteur de fin de garantie").selectOption({ label: "H-140 · Heures de marche (h)" });
    await expect(d.getByTestId("eam-warranty-issue")).toHaveText("Saisissez la valeur de fin au compteur, supérieure à 0.");
    await d.getByLabel("Valeur de fin au compteur *").fill("6 000");
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    await enregistrer.click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Garantie enregistrée")).toBeVisible();
    expect(inconnues).toEqual([]);
  });

  test(`contrôle de garantie à ${largeur}px : bandeau à la déclaration, fiche de l'équipement, rapport et paramètres`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=notifications");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    await expect(d.getByTestId("eam-warranty-notice")).toHaveCount(0);
    await d.getByLabel("Équipement").selectOption("e0");
    const bandeau = d.getByTestId("eam-warranty-notice");
    await expect(bandeau).toContainText("Équipement sous garantie");
    await expect(bandeau).toContainText("Atlas Garant");
    await expect(bandeau).toContainText("Contactez le garant avant d'intervenir");
    // Une information, pas une alerte : la fenêtre ne porte que l'alerte d'un refus.
    await expect(d.getByRole("alert")).toHaveCount(0);
    expect(await debordement(page), "déclaration sans débordement").toBeLessThanOrEqual(0);
    // Équipement dont la garantie est expirée, puis sans garantie : plus de bandeau.
    await d.getByLabel("Équipement").selectOption("e2");
    await expect(bandeau).toHaveCount(0);
    await d.getByLabel("Équipement").selectOption("e30");
    await expect(bandeau).toHaveCount(0);

    await page.goto("/maintenance/master-data?tab=equipment&equipment=e0");
    const section = page.getByTestId("eam-equipment-warranties");
    await expect(section.getByRole("table", { name: "Garanties" })).toContainText("CT-2026-014", { timeout: 30_000 });
    await expect(section.getByLabel("Afficher")).toHaveCount(0);
    await page.goto("/maintenance/master-data?tab=equipment&equipment=e5");
    await expect(page.getByTestId("eam-equipment-warranties").getByRole("table", { name: "Garanties" })).toBeVisible({ timeout: 30_000 });
    await page.goto("/maintenance/master-data?tab=equipment&equipment=e30");
    await expect(page.getByTestId("eam-equipment-warranties")).toContainText("Aucune garantie saisie.", { timeout: 30_000 });
    expect(await debordement(page), "fiche sans débordement").toBeLessThanOrEqual(0);

    await page.goto("/maintenance/reporting?tab=warranties");
    const rapport = page.getByTestId("eam-warranties-report");
    await expect(rapport.getByLabel("Afficher")).toHaveValue("expiring", { timeout: 30_000 });
    await expect(rapport.getByRole("table", { name: "Garanties arrivant à terme" }).locator("tbody tr")).toHaveCount(1);
    await expect(rapport.getByRole("button", { name: "Nouvelle garantie" })).toHaveCount(0);
    expect(await debordement(page), "rapport sans débordement").toBeLessThanOrEqual(0);

    await page.goto("/maintenance/settings?tab=warranties");
    const reglages = page.getByTestId("eam-warranty-settings");
    await expect(reglages.getByLabel("Contrôle de garantie")).toHaveValue("warn", { timeout: 30_000 });
    await expect(reglages.getByRole("button", { name: "Enregistrer le contrôle de garantie" })).toBeDisabled();
    await reglages.getByLabel("Alerte avant la fin de garantie (jours)").fill("0");
    await expect(reglages.getByText("Saisissez un nombre entier de jours entre 1 et 3650, ou laissez vide.")).toBeVisible();
    await reglages.getByLabel("Alerte avant la fin de garantie (jours)").fill("45");
    await reglages.getByLabel("Contrôle de garantie").selectOption("reason");
    await reglages.getByRole("button", { name: "Enregistrer le contrôle de garantie" }).click();
    await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
    expect(await debordement(page), "paramètres sans débordement").toBeLessThanOrEqual(0);
    // Le jeu simulé ne connaît pas l'enregistrement des paramètres : c'est la seule action hors jeu attendue.
    expect(inconnues).toEqual(["save_settings"]);
  });
}
