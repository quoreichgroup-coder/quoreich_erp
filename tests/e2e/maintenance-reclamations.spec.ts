import { test, expect } from "./fixtures/test";
import { ongletOrdre, seedMaintenance } from "./fixtures/maintenance";

// Lot E3b (V461) : réclamation de garantie. Onglet « Réclamations » des Transactions (ordres sans réclamation, liste, fiche en
// trois zones, cycle brouillon → envoi → décision → solde), section sur l'ordre, rappel sur la fiche, rapport et paramètres.
const debordement = (page: import("@playwright/test").Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: import("@playwright/test").Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });

for (const largeur of [390, 1440]) {
  test(`réclamations à ${largeur}px : ordres sans réclamation, liste, fiche et cycle complet`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=claims");
    const zone = page.getByTestId("eam-claims");
    const tableau = zone.getByRole("table", { name: "Réclamations de garantie" });
    await expect(tableau).toBeVisible({ timeout: 30_000 });
    // Vue « En cours » : brouillon, envoyée, acceptée en partie ; la soldée n'y est pas.
    await expect(tableau.locator("tbody tr")).toHaveCount(3);
    await expect(tableau.locator("tbody tr").filter({ hasText: "RG-2026-0003" })).toContainText("Retours attendus : 1");
    await zone.getByLabel("Afficher").selectOption("settled");
    await expect(tableau.locator("tbody tr")).toHaveCount(1);
    await zone.getByLabel("Afficher").selectOption("open");

    // Ordres sous garantie sans réclamation : délai restant, puis création depuis les coûts réels de l'ordre.
    const oublis = page.getByTestId("eam-claims-unclaimed");
    await expect(oublis).toContainText("OT-2026-0008");
    await expect(oublis).toContainText("encore 22 j");
    await expect(oublis).toContainText("Délai de réclamation de la société : 30 jours après la panne.");
    expect(await debordement(page), "onglet sans débordement").toBeLessThanOrEqual(0);
    await oublis.getByRole("button", { name: /Réclamer/ }).click();
    let d = page.getByRole("dialog");
    await expect(d.getByRole("table", { name: "Lignes proposées" })).toContainText("ROUL-6204 Roulement");
    await expect(d.getByTestId("eam-claim-proposed-total")).toContainText(/90\s000/);
    expect(await debordement(page), "création sans débordement").toBeLessThanOrEqual(0);
    await d.getByRole("button", { name: "Créer la réclamation" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Réclamation créée en brouillon")).toBeVisible();

    // Brouillon : fiche en trois zones, modification des lignes, envoi.
    await tableau.getByRole("button", { name: "RG-2026-0001" }).click();
    const fiche = page.getByTestId("eam-claim-detail");
    await expect(fiche.getByRole("table", { name: "Lignes de la réclamation RG-2026-0001" }).locator("tbody tr")).toHaveCount(2);
    await expect(fiche.getByTestId("eam-claim-claimed")).toContainText(/350\s000/);
    await expect(fiche.getByRole("button", { name: "Solder" })).toHaveCount(0);
    await expect(fiche.getByTestId("eam-claim-print").getByRole("button").first()).toBeVisible();
    expect(await debordement(page), "fiche sans débordement").toBeLessThanOrEqual(0);
    await fiche.getByRole("button", { name: "Modifier" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Demandé").nth(1).fill("");
    await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await expect(d.getByTestId("eam-claim-issue")).toContainText("Ligne 2");
    await d.getByLabel("Demandé").nth(1).fill("120 000");
    await d.getByLabel("Pièce à retourner au fournisseur").first().click();
    await expect(d.getByLabel("À retourner avant le")).toBeVisible();
    expect(await debordement(page), "modification sans débordement").toBeLessThanOrEqual(0);
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(toast(page, "Réclamation enregistrée")).toBeVisible();
    await fiche.getByRole("button", { name: "Envoyer au fournisseur" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Référence chez le fournisseur").fill("SAV-5000");
    await d.getByRole("button", { name: "Envoyer au fournisseur" }).click();
    await expect(toast(page, "Réclamation envoyée")).toBeVisible();

    // Envoyée : décision du fournisseur, ligne par ligne.
    await tableau.getByRole("button", { name: "RG-2026-0002" }).click();
    await page.getByTestId("eam-claim-detail").getByRole("button", { name: "Enregistrer la décision" }).click();
    d = page.getByRole("dialog");
    await d.getByLabel(/Accordé pour « Main-d'œuvre »/).fill("200 000");
    await expect(d.getByTestId("eam-claim-issue")).toContainText("ne dépasse pas le montant demandé");
    await d.getByLabel(/Accordé pour « Main-d'œuvre »/).fill("60 000");
    await expect(d.getByText(/260\s000.*\/.*350\s000/)).toBeVisible();
    await d.getByLabel("Décision", { exact: true }).selectOption("refuse");
    await expect(d.getByTestId("eam-claim-issue")).toHaveText("Saisissez le motif du refus.");
    await d.getByLabel("Décision", { exact: true }).selectOption("accept");
    expect(await debordement(page), "décision sans débordement").toBeLessThanOrEqual(0);
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(toast(page, "Décision enregistrée")).toBeVisible();

    // Acceptée en partie : retour de la pièce, puis solde par avoir (référence obligatoire).
    await tableau.getByRole("button", { name: "RG-2026-0003" }).click();
    const partielle = page.getByTestId("eam-claim-detail");
    await expect(partielle.getByTestId("eam-claim-granted")).toContainText(/260\s000/);
    await expect(partielle).toContainText("Motif : Main-d'œuvre plafonnée");
    await partielle.getByRole("button", { name: /Saisir le retour/ }).click();
    d = page.getByRole("dialog");
    await d.getByLabel("Référence de transport").fill("DHL-778");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(toast(page, "Retour de pièce enregistré")).toBeVisible();
    await partielle.getByRole("button", { name: "Solder" }).click();
    d = page.getByRole("dialog");
    await expect(d.getByRole("button", { name: "Solder" })).toBeDisabled();
    await expect(d.getByTestId("eam-claim-issue")).toHaveText("Saisissez la référence de l'avoir ou du paiement.");
    await expect(d).toContainText("La Maintenance ne passe aucune écriture comptable.");
    await d.getByLabel("Référence de l'avoir ou du paiement *").fill("AV-F-0101");
    await d.getByRole("button", { name: "Solder" }).click();
    await expect(toast(page, "Réclamation soldée")).toBeVisible();

    // Annulation : motif obligatoire.
    await tableau.getByRole("button", { name: "RG-2026-0001" }).click();
    await page.getByTestId("eam-claim-detail").getByRole("button", { name: "Annuler la réclamation" }).click();
    d = page.getByRole("dialog");
    await d.getByRole("textbox").first().fill("Saisie en double");
    await d.getByRole("button", { name: "Confirmer" }).click();
    await expect(toast(page, "Réclamation annulée")).toBeVisible();
    expect(inconnues).toEqual([]);
  });

  test(`réclamations à ${largeur}px : ordre, fiche de l'équipement, rapports et paramètres`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=orders&order=o1");
    await ongletOrdre(page, "Coûts et prestations");
    const section = page.getByTestId("eam-order-claims");
    await expect(section.getByRole("table", { name: "Réclamations de garantie" })).toContainText("RG-2026-0001", { timeout: 30_000 });
    await expect(page.getByTestId("eam-claim-new")).toBeVisible();
    await expect(section.getByLabel("Afficher")).toHaveCount(0);
    expect(await debordement(page), "ordre sans débordement").toBeLessThanOrEqual(0);

    await page.goto("/maintenance/master-data?tab=equipment&equipment=e2");
    await expect(page.getByTestId("eam-equipment-claims")).toContainText("RG-2026-0002", { timeout: 30_000 });
    await page.goto("/maintenance/master-data?tab=equipment&equipment=e30");
    await expect(page.getByTestId("eam-equipment-warranties")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("eam-equipment-claims")).toHaveCount(0);
    expect(await debordement(page), "fiche sans débordement").toBeLessThanOrEqual(0);

    // Rapport : la liste des ordres sans réclamation, sans action.
    await page.goto("/maintenance/reporting?tab=warranties");
    const oublis = page.getByTestId("eam-claims-unclaimed");
    await expect(oublis).toContainText("OT-2026-0008", { timeout: 30_000 });
    await expect(oublis.getByRole("button", { name: /Réclamer/ })).toHaveCount(0);
    expect(await debordement(page), "rapport sans débordement").toBeLessThanOrEqual(0);

    // Coûts : le récupéré sous garantie est une colonne à part ; le coût réel ne change pas.
    await page.goto("/maintenance/reporting?tab=costs");
    const couts = page.getByRole("table", { name: "Coûts par ordre" });
    await expect(couts).toBeVisible({ timeout: 30_000 });
    await expect(couts).toContainText("Récupéré sous garantie");
    await expect(couts).toContainText("Coût net");
    expect(await debordement(page), "coûts sans débordement").toBeLessThanOrEqual(0);

    await page.goto("/maintenance/settings?tab=warranties");
    const reglages = page.getByTestId("eam-claim-settings");
    const enregistrer = reglages.getByRole("button", { name: "Enregistrer le délai de réclamation" });
    await expect(enregistrer).toBeDisabled({ timeout: 30_000 });
    await reglages.getByLabel("Délai de réclamation après la panne (jours)").fill("4000");
    await expect(reglages.getByText("Entre 1 et 3650 jours entiers, ou vide.")).toBeVisible();
    await reglages.getByLabel("Délai de réclamation après la panne (jours)").fill("45");
    await reglages.getByRole("switch").click();
    await enregistrer.click();
    await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
    expect(await debordement(page), "paramètres sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual(["save_settings"]);
  });
}
