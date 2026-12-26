import { test, expect } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

// Gestion des travaux, lot WM-1 (V466) : type d'avis à la déclaration, panne dès l'avis, dates souhaitées selon la priorité,
// clôture d'un avis sans ordre, paramétrage des types et des délais, export des ordres réservé au droit d'export.
type Page = import("@playwright/test").Page;
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text });
/** Données envoyées à la fonction `maintenance` pour une action, au moment où le geste part. */
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /\/rpc\/maintenance(\?|$)/.test(r.url())
  && (r.postDataJSON() as { _action?: string })?._action === action).then((r) => (r.postDataJSON() as { _data: Record<string, unknown> })._data);
const AVIS = "/maintenance/transactions?tab=notifications";

for (const largeur of [390, 1440]) {
  test(`déclaration à ${largeur}px : le type vient d'abord, la panne et les dates souhaitées en découlent`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(AVIS);
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    const d = page.getByRole("dialog");
    const type = d.getByLabel("Type d’avis");
    // Le type par défaut de la société est proposé : rien à choisir pour une simple demande.
    await expect(type).toHaveValue("ty-dem");
    await expect(d.getByRole("switch", { name: "L’équipement est à l’arrêt" })).toHaveCount(0);
    await expect(d.getByTestId("eam-notify-desired")).toHaveCount(0);

    await type.selectOption({ label: "Panne" });
    const arret = d.getByRole("switch", { name: "L’équipement est à l’arrêt" });
    await expect(arret).toHaveAttribute("aria-checked", "true");
    await expect(d.getByLabel("Début de l’arrêt")).toBeVisible();
    // Seule la priorité urgente a un délai paramétré : les dates souhaitées n'apparaissent que pour elle.
    await d.locator("#eam-notify-priority").selectOption("urgent");
    await expect(d.getByTestId("eam-notify-desired")).toContainText("Dates souhaitées selon la priorité");

    const declarer = d.getByRole("button", { name: "Déclarer", exact: true });
    await expect(declarer).toBeDisabled();
    await d.locator("#eam-notify-equipment").selectOption("e3");
    await d.locator("#eam-notify-title").fill("Moteur bloqué");
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [donnees] = await Promise.all([envoi(page, "notify"), declarer.click()]);
    expect(donnees.type_id).toBe("ty-pan");
    expect(donnees.breakdown).toBe(true);
    expect(typeof donnees.breakdown_start).toBe("string");
    expect(typeof donnees.observed_at).toBe("string");
    await expect(toast(page, "Anomalie déclarée")).toBeVisible();
    await expect(d).toBeHidden();
    expect(inconnues).toEqual([]);
  });

  test(`paramètres à ${largeur}px : types d'avis et délais par priorité`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto("/maintenance/settings");
    const zone = page.getByTestId("eam-notice-types");
    const tableau = zone.getByRole("table", { name: "Types d’avis" });
    await expect(tableau).toBeVisible({ timeout: 30_000 });
    await expect(tableau.locator("tbody tr")).toHaveCount(3);
    await expect(tableau.locator("tbody tr").filter({ hasText: "DEM" })).toContainText("Par défaut");

    await tableau.locator("tbody tr").filter({ hasText: "PAN" }).getByRole("button", { name: "Modifier" }).click();
    const d = page.getByRole("dialog");
    await expect(d.getByRole("heading", { name: "Modifier le type PAN" })).toBeVisible();
    // Type déjà utilisé : code et nature figés, le reste se règle.
    await expect(d.getByLabel("Code *")).toBeDisabled();
    await expect(d.getByLabel("Nature")).toBeDisabled();
    await d.getByRole("switch", { name: "Clore l’avis à la clôture technique de l’ordre" }).click();
    expect(await debordement(page), "fenêtre sans débordement").toBeLessThanOrEqual(0);
    const [type] = await Promise.all([envoi(page, "save_notification_type"), d.getByRole("button", { name: "Enregistrer" }).click()]);
    expect(type).toMatchObject({ id: "ty-pan", expected_version: 1, code: "PAN", closes_with_order: false, breakdown_default: true });
    await expect(toast(page, "Type d’avis enregistré")).toBeVisible();

    const delais = zone.getByTestId("eam-priority-delays");
    await expect(delais.locator("#eam-delay-start-urgent")).toHaveValue("0");
    await expect(delais.locator("#eam-delay-end-urgent")).toHaveValue("2");
    // Aucun délai imposé : les autres priorités sont vides tant que la société n'en saisit pas.
    await expect(delais.locator("#eam-delay-end-low")).toHaveValue("");
    const enregistrer = delais.getByTestId("eam-delay-save-low");
    await expect(enregistrer).toBeDisabled();
    await delais.locator("#eam-delay-start-low").fill("9");
    await delais.locator("#eam-delay-end-low").fill("5");
    await expect(enregistrer, "fin avant début refusée").toBeDisabled();
    await delais.locator("#eam-delay-end-low").fill("30");
    const [delai] = await Promise.all([envoi(page, "save_priority_delay"), enregistrer.click()]);
    expect(delai).toMatchObject({ priority: "low", start_days: 9, end_days: 30 });
    await expect(toast(page, "Délais enregistrés")).toBeVisible();
    expect(await debordement(page), "paramètres sans débordement").toBeLessThanOrEqual(0);
    expect(inconnues).toEqual([]);
  });
}

test("liste des avis : type, dates souhaitées, clôture sans ordre avec motif", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(AVIS);
  const tableau = page.getByRole("table", { name: "Notifications de maintenance" });
  await expect(tableau).toBeVisible({ timeout: 30_000 });
  await expect(tableau.getByRole("columnheader", { name: "Type" })).toBeVisible();
  const premiere = tableau.locator("tbody tr").filter({ hasText: "AVM-2026-0001" });
  await expect(premiere).toContainText("Demande de travaux");
  await expect(premiere.getByTestId("eam-notification-desired")).toContainText("Souhaité :");

  await premiere.getByRole("button", { name: "Clore", exact: true }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByRole("heading", { name: "Clore l’avis AVM-2026-0001 sans ordre" })).toBeVisible();
  const confirmer = d.getByRole("button", { name: "Confirmer" });
  await expect(confirmer).toBeDisabled();
  await d.getByLabel("Motif *").fill("Resserrage fait sur place");
  const [donnees] = await Promise.all([envoi(page, "close_notification"), confirmer.click()]);
  expect(donnees).toMatchObject({ id: "n0", expected_version: 1, closing_note: "Resserrage fait sur place" });
  await expect(toast(page, "Avis clos")).toBeVisible();
  // Le statut « Close » se filtre comme les autres.
  await expect(page.locator("#eam-notifications-status option", { hasText: "Close" })).toHaveCount(1);
  expect(inconnues).toEqual([]);
});

test("ordres : sans le droit d'export, aucun bouton d'export", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page, ["maintenance.export"]);
  await page.goto("/maintenance/transactions?tab=orders");
  await expect(page.locator("main tbody > tr").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("eam-orders-export")).toHaveCount(0);
  await page.locator("main tbody > tr").first().getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Exporter", exact: true })).toHaveCount(0);
});

/** Toutes les données envoyées pour une action pendant un geste groupé. */
const envois = (page: Page, action: string) => {
  const recus: Record<string, unknown>[] = [];
  page.on("request", (r) => {
    if (!/\/rpc\/maintenance(\?|$)/.test(r.url())) return;
    const corps = r.postDataJSON() as { _action?: string; _data: Record<string, unknown> };
    if (corps?._action === action) recus.push(corps._data);
  });
  return recus;
};

for (const largeur of [390, 1440]) {
  test(`fiche de l'avis à ${largeur}px : détails, historique, impression et modification`, async ({ page }) => {
    await page.setViewportSize({ width: largeur, height: 900 });
    const inconnues = await seedMaintenance(page);
    await page.goto(AVIS);
    await page.getByTestId("eam-notification-open-AVM-2026-0001").click({ timeout: 30_000 });
    const fiche = page.getByTestId("eam-notification-sheet");
    await expect(fiche.getByRole("heading", { name: /AVM-2026-0001/ })).toBeVisible();
    // La fiche est un panneau à côté de la liste, comme celle d'un ordre : pas une fenêtre par-dessus.
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const liste = page.getByRole("table", { name: "Notifications de maintenance" });
    if (largeur >= 1280) await expect(liste).toBeVisible(); else await expect(liste).toBeHidden();
    await expect(fiche).toContainText("BRY — Broyage");
    await expect(fiche).toContainText("Demande de travaux");
    await expect(fiche).toContainText("Un avis ne se supprime pas");
    await fiche.getByRole("tab", { name: /^Historique/ }).click();
    const historique = fiche.getByTestId("eam-notification-history");
    await expect(historique).toContainText("Création");
    await expect(historique).toContainText("Qualification");
    expect(await debordement(page)).toBeLessThanOrEqual(0);

    // Impression : le fichier porte le numéro de l'avis et c'est un vrai PDF.
    await fiche.getByTestId("eam-notification-print").getByRole("button", { name: "Exporter" }).click();
    const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByTestId("btn-document-pdf-download").click()]);
    expect(pdf.suggestedFilename()).toMatch(/^avis-AVM-2026-0001.*\.pdf$/);

    // Modification : seules les valeurs changées partent, avec la version lue.
    await fiche.getByTestId("eam-notification-sheet-actions").getByRole("button", { name: "Modifier", exact: true }).click();
    const d = page.getByRole("dialog", { name: "Modifier l’avis AVM-2026-0001" });
    const enregistrer = d.getByRole("button", { name: "Enregistrer", exact: true });
    await expect(enregistrer).toBeDisabled();
    await d.getByLabel("Objet").fill("Fuite au palier");
    const [donnees] = await Promise.all([envoi(page, "update_notification"), enregistrer.click()]);
    expect(donnees).toMatchObject({ id: "n0", expected_version: 1, title: "Fuite au palier" });
    expect(donnees).not.toHaveProperty("priority");
    await expect(toast(page, "Avis modifié")).toBeVisible();
    // « Fermer » rend la liste et remet le focus sur le numéro cliqué.
    await fiche.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(fiche).toHaveCount(0);
    await expect(liste).toBeVisible();
    await expect(page.getByTestId("eam-notification-open-AVM-2026-0001")).toBeFocused();
    expect(inconnues).toEqual([]);
  });
}

test("avis : sélection, actions groupées selon le statut et export", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto(AVIS);
  const tableau = page.getByRole("table", { name: "Notifications de maintenance" });
  const ligne = (numero: string) => tableau.locator("tbody tr").filter({ hasText: numero });
  await expect(ligne("AVM-2026-0001")).toBeVisible({ timeout: 30_000 });
  // Nouveau avec panne en cours, qualifié, converti : le premier se qualifie, les deux premiers se traitent, le converti n'offre rien.
  // La panne encore ouverte retient le premier : seul le deuxième se clôt.
  for (const numero of ["AVM-2026-0001", "AVM-2026-0002", "AVM-2026-0003"]) await ligne(numero).getByRole("checkbox").check();
  const barre = page.getByTestId("eam-notifications-bulk");
  await expect(barre.getByRole("button", { name: "Qualifier (1)" })).toBeVisible();
  await expect(barre.getByRole("button", { name: "Créer les ordres (2)" })).toBeVisible();
  await expect(barre.getByRole("button", { name: "Refuser (2)" })).toBeVisible();

  const clos = envois(page, "close_notification");
  await barre.getByRole("button", { name: "Clore (1)" }).click();
  const d = page.getByRole("dialog");
  await expect(d.getByRole("heading", { name: "Clore 1 avis sans ordre" })).toBeVisible();
  await d.getByLabel("Motif *").fill("Réglés pendant la ronde");
  await d.getByRole("button", { name: "Confirmer" }).click();
  await expect(toast(page, "1 avis clos")).toBeVisible();
  expect(clos.map((x) => x.id)).toEqual(["n1"]);
  expect(clos.every((x) => x.closing_note === "Réglés pendant la ronde")).toBe(true);

  // Export : sans ligne cochée, toute la liste filtrée ; le fichier est un CSV au séparateur « ; ».
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("eam-notifications-export").getByRole("button").first().click()]);
  expect(csv.suggestedFilename()).toMatch(/^avis-de-maintenance.*\.csv$/);
  const contenu = await (await import("node:fs/promises")).readFile(await csv.path(), "utf8");
  expect(contenu.split(/\r?\n/)[0]).toContain("Numéro;Type;");
  expect(contenu).toContain("AVM-2026-0001;Demande de travaux;");
  expect(inconnues).toEqual([]);
});

test("avis : sans le droit d'export, aucun bouton d'export", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seedMaintenance(page, ["maintenance.export"]);
  await page.goto(AVIS);
  await expect(page.getByTestId("eam-notification-open-AVM-2026-0001")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("eam-notifications-export")).toHaveCount(0);
});

test("ordres : créer, ouvrir, modifier et annuler se lisent sur la ligne", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const inconnues = await seedMaintenance(page);
  await page.goto("/maintenance/transactions?tab=orders");
  await expect(page.getByTestId("eam-direct-order")).toHaveText("Nouvel ordre", { timeout: 30_000 });
  // Clos techniquement : il s'ouvre, il ne se modifie plus et ne s'annule plus.
  const clos = page.getByTestId("eam-order-row-actions-OT-2026-0004");
  await expect(clos.getByRole("button", { name: "Ouvrir l’ordre OT-2026-0004" })).toBeVisible();
  await expect(clos.getByRole("button")).toHaveCount(1);

  // Libéré : annulation avec motif, depuis la ligne.
  await page.getByTestId("eam-order-row-actions-OT-2026-0002").getByRole("button", { name: "Annuler l’ordre OT-2026-0002" }).click();
  const motif = page.getByRole("dialog");
  await expect(motif.getByRole("heading", { name: "Annuler l’ordre OT-2026-0002" })).toBeVisible();
  await motif.getByLabel("Motif *").fill("Doublon");
  const [annulation] = await Promise.all([envoi(page, "cancel_order"), motif.getByRole("button", { name: "Confirmer" }).click()]);
  expect(annulation).toMatchObject({ id: "o1", reason: "Doublon" });

  // Brouillon : « Modifier » ouvre l'ordre et sa fenêtre de modification.
  await page.getByTestId("eam-order-row-actions-OT-2026-0001").getByRole("button", { name: "Modifier l’ordre OT-2026-0001" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: /Modifier l.ordre OT-2026-0001/ })).toBeVisible();
  expect(inconnues).toEqual([]);
});
