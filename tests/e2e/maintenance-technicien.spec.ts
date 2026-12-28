import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gestion des travaux, lot WM-3 (V468) : « Mes travaux » (démarrer, terminer, outils de la carte, clôture proposée),
// début et fin dans la saisie du temps, contrôles de clôture et dommage d'une panne.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const MES_TRAVAUX = "/maintenance/transactions?tab=my-work";

for (const largeur of [390, 1440]) {
  test(`Mes travaux à ${largeur}px : démarrer, puis terminer avec le début gardé ; la clôture est proposée`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(MES_TRAVAUX);
    const cartes = page.getByTestId("eam-my-work-item");
    await expect(cartes).toHaveCount(4, { timeout: 30_000 });
    // Une seule action en avant par carte : « Démarrer » tant que l'opération ne l'est pas, « Terminer » ensuite.
    await expect(cartes.nth(0).getByRole("button", { name: "Démarrer", exact: true })).toBeVisible();
    await expect(cartes.nth(0).getByRole("button", { name: "Terminer", exact: true })).toHaveCount(0);
    await expect(cartes.nth(1).getByTestId("eam-my-work-facts")).toContainText("Équipement à l’arrêt");
    await expect(cartes.nth(1).getByTestId("eam-my-work-facts")).toContainText("Démarrée le");
    await expect(cartes.nth(0).getByRole("button", { name: "Sortir des pièces (1)" })).toBeVisible();
    await expect(cartes.nth(3).getByRole("button", { name: "Saisir les contrôles (1)" })).toBeVisible();
    for (const bouton of await cartes.nth(0).getByRole("button").all()) expect((await bouton.boundingBox())!.height).toBeGreaterThanOrEqual(largeur === 390 ? 44 : 36);
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);

    const [demarrage] = await Promise.all([envoi(page, "start_operation"), cartes.nth(0).getByRole("button", { name: "Démarrer", exact: true }).click()]);
    expect(demarrage).toMatchObject({ id: "o1", operation_id: "op1", expected_version: 1 });
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Opération démarrée" })).toBeVisible();

    await cartes.nth(1).getByRole("button", { name: "Terminer", exact: true }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("heading")).toContainText("Terminer OT-2026-0003");
    await expect(d.getByLabel("Début des travaux")).not.toHaveValue("");
    await expect(d.getByTestId("eam-my-span-span")).toContainText("Durée calculée : 2 h");
    // Opération terminée : pas de travail restant à saisir.
    await expect(d.getByLabel("Travail restant (heures)")).toHaveCount(0);
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
    expect(temps).toMatchObject({ id: "o2", operation_id: "op2", final: true });
    expect(temps.hours, "la durée se déduit du début et de la fin").toBeUndefined();
    expect(typeof temps.started_at).toBe("string");
    expect(typeof temps.ended_at).toBe("string");
    // Dernière opération de l'ordre : la clôture technique est proposée.
    const question = page.getByRole("alertdialog");
    await expect(question).toContainText("Toutes les opérations de l’ordre OT-2026-0003 sont terminées");
    await question.getByRole("button").last().click();
    await expect(page).toHaveURL(/order=o2/);
    expect(inconnues).toEqual([]);
  });
}

test("Mes travaux : la job card s'ouvre depuis la carte ; un temps partiel garde le travail restant", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(MES_TRAVAUX);
  const carte = page.getByTestId("eam-my-work-item").nth(2);
  await carte.getByRole("button", { name: "Job card", exact: true }).click({ timeout: 30_000 });
  const apercu = page.getByRole("dialog").filter({ hasText: "Fiche d'intervention" });
  await expect(apercu).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(apercu).toBeHidden();

  await carte.getByRole("button", { name: "Saisir mon temps" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#eam-my-hours").fill("1,5");
  await d.getByLabel("Travail restant (heures)").fill("abc");
  await expect(d.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await d.getByLabel("Travail restant (heures)").fill("2,5");
  const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(temps).toMatchObject({ hours: 1.5, remaining_hours: 2.5, final: false });
  expect(inconnues).toEqual([]);
});

test("saisie du temps de l'ordre : fin avant début refusée à l'écran, début et fin envoyés", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await page.getByTestId("eam-order-actions").getByRole("button", { name: "Saisir du temps", exact: true }).click({ timeout: 30_000 });
  const d = page.getByRole("dialog");
  await d.locator("#eam-confirm-op").selectOption("op2");
  await d.getByLabel("Début des travaux").fill("2026-12-20T10:00");
  await d.getByLabel("Fin des travaux").fill("2026-12-20T09:00");
  await expect(d.getByTestId("eam-confirm-span-span")).toContainText("La fin doit suivre le début");
  await expect(d.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
  await d.getByLabel("Fin des travaux").fill("2026-12-20T11:30");
  await expect(d.getByTestId("eam-confirm-span-span")).toContainText("1,5 h");
  // La durée et la date se remplissent ; une pause se déduit, dépasser le temps écoulé avertit, vider revient au calcul.
  const duree = d.getByLabel("Durée réelle (heures) *");
  await expect(duree).toHaveValue("1,5");
  await expect(d.getByLabel("Date des travaux")).toHaveValue("2026-12-20");
  await duree.fill("3");
  await expect(d.getByTestId("eam-confirm-span-span")).toContainText("dépasse le temps entre le début et la fin (1,5 h)");
  await duree.fill("1");
  await d.getByLabel("Fin des travaux").fill("2026-12-20T12:15");
  await expect(duree).toHaveValue("2,25");
  await duree.fill("");
  await duree.blur();
  await expect(duree).toHaveValue("2,25");
  await page.screenshot({ path: "test-results/duree-calculee.png" });
  const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(temps.hours).toBeUndefined();
  expect(typeof temps.started_at).toBe("string");
  expect(inconnues).toEqual([]);
});

for (const largeur of [390, 1440]) {
  test(`clôture technique à ${largeur}px : panne bloquée sans dommage ni cause, avertissement gardé`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/transactions?tab=orders&order=o14");
    await page.getByTestId("eam-order-actions").getByRole("button", { name: "Clôture technique", exact: true }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    await expect(d.getByTestId("eam-close-blocked")).toContainText("Panne : dommage et cause à renseigner");
    await expect(d.getByTestId("eam-close-warnings")).toContainText("Pièces prévues non sorties (GRAISSE-EP2)");
    await d.locator("#eam-close-notes").fill("Roulement remplacé");
    await d.locator("#eam-close-condition").selectOption({ index: 1 });
    const cloturer = d.getByRole("button", { name: "Clôturer", exact: true });
    await expect(cloturer).toBeDisabled();
    await d.locator("#eam-close-cause").selectOption("r3");
    await expect(cloturer).toBeDisabled();
    await d.locator("#eam-close-damage").selectOption("r4");
    // Dommage et cause choisis : le blocage tombe, l'avertissement reste et n'empêche pas de clore.
    await expect(d.getByTestId("eam-close-blocked")).toHaveCount(0);
    await expect(d.getByTestId("eam-close-warnings")).toBeVisible();
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "close_technical"), cloturer.click()]);
    expect(donnees).toMatchObject({ id: "o14", cause_id: "r3", damage_id: "r4", closing_notes: "Roulement remplacé" });
    expect(inconnues).toEqual([]);
  });
}

test("paramètres : les contrôles de clôture se règlent à part de ceux de la libération", async ({ page }) => {
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/settings?tab=orders");
  const zone = page.getByTestId("eam-release-checks");
  await expect(zone.getByRole("heading", { name: "Avant la clôture technique" })).toBeVisible({ timeout: 30_000 });
  const panne = zone.getByLabel("Rigueur du contrôle : Dommage et cause renseignés pour une panne");
  await expect(panne).toContainText("Ne pas contrôler");
  await panne.click();
  const [donnees] = await Promise.all([envoi(page, "save_release_check"), page.getByRole("option", { name: "Bloquer" }).click()]);
  expect(donnees).toMatchObject({ check: "close_failure", mode: "block", expected_version: 0 });
  expect(inconnues).toEqual([]);
});

for (const largeur of [390, 1440]) {
  test(`paramètres à ${largeur}px : huit onglets, adresse gardée, saisie conservée en changeant d'onglet`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/settings");
    const onglets = page.getByRole("tablist", { name: "Rubriques des paramètres" });
    await expect(onglets.getByRole("tab")).toHaveText(["Données de base", "Ordres de travail", "Exécution et préventif", "Comptabilisation",
      "Planification et équipes", "Permis de travail", "Fiabilité et objectifs", "Garanties"], { timeout: 30_000 });
    // Un seul onglet à la fois : la libération n'est pas sous les données de base.
    await expect(page.getByTestId("eam-notice-types")).toBeVisible();
    await expect(page.getByTestId("eam-release-checks")).toBeHidden();
    await page.locator("#eam-ref-code").fill("USURE");
    await onglets.getByRole("tab", { name: "Ordres de travail" }).click();
    await expect(page).toHaveURL(/settings\?tab=orders$/);
    await expect(page.getByTestId("eam-release-checks")).toBeVisible();
    await expect(page.getByTestId("eam-notice-types")).toBeHidden();
    expect(await debordement(page), "page sans débordement").toBeLessThanOrEqual(0);
    await onglets.getByRole("tab", { name: "Données de base" }).click();
    await expect(page.locator("#eam-ref-code")).toHaveValue("USURE");
    expect(inconnues).toEqual([]);
  });

  test(`Mes travaux à ${largeur}px : cartes ou lignes, filtre, choix gardé au rechargement`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(MES_TRAVAUX);
    await expect(page.getByTestId("eam-my-work-item")).toHaveCount(4, { timeout: 30_000 });
    await page.getByRole("button", { name: "Lignes", exact: true }).click();
    const lignes = page.getByTestId("eam-my-work-row");
    await expect(lignes).toHaveCount(4);
    await expect(page.getByTestId("eam-my-work-item")).toHaveCount(0);
    expect(await debordement(page), "lignes sans débordement").toBeLessThanOrEqual(0);

    // Le filtre vaut pour les deux affichages ; une seule opération est démarrée.
    await page.getByLabel("Travaux à afficher").selectOption({ label: "Démarrés" });
    await expect(lignes).toHaveCount(1);
    await expect(lignes).toContainText("OT-2026-0003");
    await expect(lignes.getByRole("button", { name: "Terminer", exact: true })).toBeVisible();
    await page.getByLabel("Travaux à afficher").selectOption({ label: "À démarrer" });
    await expect(lignes).toHaveCount(3);
    const [demarrage] = await Promise.all([envoi(page, "start_operation"), lignes.first().getByRole("button", { name: "Démarrer", exact: true }).click()]);
    expect(demarrage).toMatchObject({ id: "o1", operation_id: "op1" });

    await page.reload();
    await expect(lignes).toHaveCount(4, { timeout: 30_000 });
    await page.getByRole("button", { name: "Cartes", exact: true }).click();
    await expect(page.getByTestId("eam-my-work-item")).toHaveCount(4);
    expect(inconnues).toEqual([]);
  });
}

for (const largeur of [390, 1440]) test(`technicien choisi par matricule et poste à ${largeur}px : confirmation et affectation, rien à taper`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  const barre = page.getByTestId("eam-order-actions");
  if (largeur < 768) {
    await barre.getByRole("button", { name: "Plus d'actions" }).click({ timeout: 30_000 });
    await page.getByRole("menuitem", { name: "Saisir du temps", exact: true }).click();
  } else await barre.getByRole("button", { name: "Saisir du temps", exact: true }).click({ timeout: 30_000 });
  const d = page.getByRole("dialog");
  await d.locator("#eam-confirm-op").selectOption("op4");
  const personne = d.getByLabel("Personne qui a travaillé");
  // Les électriciens du poste d'abord, avec ou sans compte ; aucun nom à saisir.
  await expect(personne.locator("optgroup").first()).toHaveAttribute("label", "Techniciens du poste ELE");
  await expect(personne.locator("optgroup").first().locator("option")).toHaveText(["M-014 · Salif Zongo · ELE"]);
  await expect(d.locator("#eam-confirm-tech")).toHaveCount(0);
  await personne.selectOption("emp-salif");
  await d.locator("#eam-confirm-hours").fill("2");
  await page.screenshot({ path: `test-results/technicien-confirmation-${largeur}.png` });
  const [temps] = await Promise.all([envoi(page, "confirm"), d.getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(temps).toMatchObject({ operation_id: "op4", technician_id: "emp-salif", hours: 2 });
  expect(temps).not.toHaveProperty("technician_name");

  await page.goto("/maintenance/transactions?tab=orders&order=o2");
  await page.getByRole("button", { name: /^Affecter 40\./ }).click({ timeout: 30_000 });
  const choix = page.getByRole("dialog").getByLabel("Technicien");
  await expect(choix.locator("option", { hasText: "Salif" })).toHaveText("M-014 · Salif Zongo · ELE · 4 h sur 12 h");
  await choix.selectOption("emp-salif");
  await page.screenshot({ path: `test-results/technicien-affectation-${largeur}.png` });
  const [affecte] = await Promise.all([envoi(page, "assign_operation"), page.getByRole("dialog").getByRole("button", { name: "Enregistrer", exact: true }).click()]);
  expect(affecte).toMatchObject({ operation_id: "op4", user_id: "emp-salif" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(inconnues).toEqual([]);
});
