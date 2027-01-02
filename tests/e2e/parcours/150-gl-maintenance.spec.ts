import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { actionOrdre, chercherEquipement } from "./maintenance-outils";

/*
 * GL + Maintenance (audit 65, V478 / V479) : les comptes se choisissent dans « Comptabilisation », puis un ordre consomme
 * deux pièces à 2 500 et une heure et demie à 5 000. Le journal montre les deux écritures sur ces comptes, avec le numéro
 * de l'ordre, et la concordance du grand livre est nulle pour cet ordre.
 * Le parcours remet la comptabilisation, les comptes et la séparation des tâches comme il les a trouvés.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string) => page.locator("[data-sonner-toast]").filter({ hasText: text }).first();
const COMPTES = [
  { code: "6248", nom: "Main-d'œuvre d'entretien E2E", type: "expense", role: "Main-d'œuvre de maintenance" },
  { code: "7248", nom: "Transfert main-d'œuvre E2E", type: "revenue", role: "Contrepartie de la main-d'œuvre de maintenance" },
  { code: "6058", nom: "Pièces d'entretien E2E", type: "expense", role: "Pièces consommées par la maintenance" },
];

/** Compte du plan créé au premier passage, retrouvé ensuite. */
async function assurerCompte(page: Page, c: (typeof COMPTES)[number]) {
  await page.goto("/journal/master-data");
  await expect(page.getByRole("button", { name: "Ajouter un compte" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (await page.getByText(c.nom).count()) return;
  await page.getByRole("button", { name: "Ajouter un compte" }).click();
  const d = page.getByRole("dialog");
  await d.locator("#acc-code").fill(c.code);
  await d.locator("#acc-name").fill(c.nom);
  await d.locator("#acc-type").selectOption(c.type);
  await d.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(d).toBeHidden();
}

/** Choisit un compte par son code (« » = aucun) ; rend l'identifiant trouvé avant. */
async function choisirCompte(page: Page, role: string, option: { code: string } | { id: string }) {
  await page.goto("/maintenance/settings?tab=posting");
  const section = page.getByTestId("eam-settings-posting-section");
  const liste = section.getByLabel(`Compte pour ${role}`, { exact: true });
  await expect(liste).toBeEnabled({ timeout: 30_000 });
  const avant = await liste.inputValue();
  const id = "id" in option ? option.id
    : (await liste.locator("option", { hasText: new RegExp(`^${option.code}\\b`) }).first().getAttribute("value"))!;
  if (id !== avant) {
    await liste.selectOption(id);
    await expect(liste).toHaveValue(id);
    await expect(toast(page, "enregistré")).toBeVisible();
  }
  return avant;
}

async function interrupteur(page: Page, selecteur: string, active: boolean, bouton: string) {
  await page.goto("/maintenance/settings?tab=execution");
  const s = page.locator(selecteur);
  await expect(s).toBeVisible({ timeout: 30_000 });
  const avant = (await s.getAttribute("aria-checked")) === "true";
  if (avant !== active) {
    await s.click();
    await page.getByRole("button", { name: bouton, exact: true }).click();
    await expect(toast(page, "enregistré")).toBeVisible();
  }
  return avant;
}
const MAIN_OEUVRE = ["#eam-settings-post", "Enregistrer le préventif et la comptabilisation"] as const;

async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible({ timeout: 30_000 });
  const avant = (await sod.getAttribute("aria-checked")) === "true";
  if (avant !== active) {
    await sod.click();
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
  }
  return avant;
}

test("GL + Maintenance : comptes, ordre, pièces, temps, journal et concordance", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const piece = `ROUL-${RUN}`, depot = `GLM-${RUN}`, equipement = `Broyeur GL ${RUN}`, objet = `Roulement ${RUN}`;
  const poste = `PG${RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8)}`;

  obs.etape("comptes du plan");
  await page.goto("/");
  await verifierSocieteE2E(page);
  for (const c of COMPTES) await assurerCompte(page, c);

  obs.etape("dépôt et pièce en stock");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code").fill(depot);
  await d.getByLabel("Libellé").fill(`Magasin ${depot}`);
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("tab", { name: /Articles/ }).click();
  await page.getByRole("button", { name: "Nouvel article" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Libellé", { exact: true }).fill(piece);
  await d.getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Article").selectOption({ label: await d.getByLabel("Article").locator("option", { hasText: piece }).innerText() });
  await d.getByLabel("Dépôt").selectOption({ label: `${depot} — Magasin ${depot}` });
  await d.getByLabel("Quantité (±)").fill("10");
  await d.getByLabel("Coût unitaire (excédent)").fill("2500");
  await d.getByLabel("Motif (obligatoire)").fill(`Stock maintenance ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();

  obs.etape("équipement et poste de travail à 5 000 l'heure");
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
  await page.locator("tr").filter({ hasText: equipement }).getByRole("button", { name: "Décrire" }).click();
  d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.locator("#eam-center-code").fill(poste);
  await d.locator("#eam-center-name").fill(`Atelier ${poste}`);
  await d.locator("#eam-center-rate").fill("5000");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("comptes de la Maintenance dans « Comptabilisation »");
  const sod = await separationDesTaches(page, false);
  const avant: string[] = [];
  for (const c of COMPTES) avant.push(await choisirCompte(page, c.role, { code: c.code }));
  const comptabilisait = await interrupteur(page, MAIN_OEUVRE[0], true, MAIN_OEUVRE[1]);
  await expect(page.getByTestId("eam-settings-accounts")).toContainText("6248");
  try {
    obs.etape("ordre préparé et libéré");
    await page.goto("/maintenance/transactions?tab=notifications");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click({ timeout: 30_000 });
    d = page.getByRole("dialog");
    await d.locator("#eam-notify-equipment").selectOption({ label: await d.locator("#eam-notify-equipment option", { hasText: equipement }).innerText() });
    await d.locator("#eam-notify-title").fill(objet);
    await d.getByRole("button", { name: "Déclarer", exact: true }).click();
    await expect(d).toBeHidden();
    await page.locator("#eam-notifications-search").fill(objet);
    await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).press("Enter");
    const ligne = page.locator("tr").filter({ hasText: objet });
    await expect(ligne).toContainText(/OTM-\d{4}-\d{4}/);
    const ordre = (await ligne.innerText()).match(/OTM-\d{4}-\d{4}/)![0];
    await ligne.click();
    await actionOrdre(page, "Modifier");
    d = page.getByRole("dialog");
    await d.getByRole("button", { name: "Ajouter une opération" }).click();
    await d.getByLabel("Opération 1").fill("Remplacer le roulement");
    await d.getByLabel("Heures prévues 1", { exact: true }).fill("2");
    await d.getByLabel("Poste de travail 1").selectOption({ label: await d.getByLabel("Poste de travail 1").locator("option", { hasText: poste }).innerText() });
    await d.getByRole("tab", { name: /^Composants/ }).click();
    await d.getByRole("button", { name: "Ajouter une pièce" }).click();
    await d.getByLabel("Article 1").selectOption({ label: await d.getByLabel("Article 1").locator("option", { hasText: piece }).innerText() });
    await d.getByLabel("Dépôt").selectOption({ label: `Magasin ${depot}` });
    await d.getByLabel("Quantité").fill("2");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await actionOrdre(page, "Libérer");
    await expect(toast(page, "Ordre libéré")).toBeVisible();

    obs.etape("deux pièces sorties, une heure et demie saisie");
    await actionOrdre(page, "Sortir des pièces");
    d = page.getByRole("dialog");
    await d.getByLabel(new RegExp(`${piece}.*disponible 10`)).fill("2");
    await d.getByRole("button", { name: "Sortir" }).click();
    await expect(d).toBeHidden();
    await actionOrdre(page, "Saisir du temps");
    d = page.getByRole("dialog");
    await d.getByLabel("Durée réelle (heures) *").fill("1,5");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();

    obs.etape("journal : deux écritures de l'ordre, sur les comptes choisis");
    // Le libellé de la sortie de stock ne porte pas le numéro de l'ordre : l'écriture se retrouve par la pièce du mouvement.
    await page.goto("/inventory/transactions");
    const sortie = page.getByTestId("stock-movement-row").filter({ hasText: piece }).filter({ hasNotText: "Ajustement" });
    await expect(sortie).toContainText(/OD-\d{4}-\d{6}/);
    const pieceStock = (await sortie.innerText()).match(/OD-\d{4}-\d{6}/)![0];
    await page.goto("/journal/transactions");
    const ecritures = page.getByTestId("gl-entry-row");
    for (const [recherche, montant, comptes, nature] of [
      [ordre, /7\s500/, ["6248", "7248"], "Main-d'œuvre"], [pieceStock, /5\s000/, ["6058", "311"], "Pièces"]] as const) {
      await page.getByLabel("Rechercher une écriture").fill(recherche);
      await expect(ecritures).toHaveCount(1);
      await expect(ecritures).toContainText(montant);
      await ecritures.click();
      const detail = page.getByRole("dialog", { name: /^Écriture / });
      for (const c of comptes) await expect(detail.getByRole("region", { name: "Lignes", exact: true })).toContainText(c);
      await expect(detail.getByTestId("entry-maintenance-orders")).toContainText(ordre);
      await expect(detail.getByTestId("entry-maintenance-orders")).toContainText(nature);
      await testInfo.attach(`ecriture-${comptes[0]}`, { body: await page.screenshot(), contentType: "image/png" });
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
    }

    obs.etape("concordance : aucun écart pour cet ordre");
    await page.goto("/journal/control?tab=reconciliation");
    const bloc = page.getByTestId("maintenance-gl-concordance");
    await expect(bloc.getByTestId("maintenance-gl-totals")).toBeVisible({ timeout: 30_000 });
    await expect(bloc.getByTestId("maintenance-gl-row").filter({ hasText: ordre })).toHaveCount(0);
    await bloc.scrollIntoViewIfNeeded();
    await testInfo.attach("concordance", { body: await page.screenshot(), contentType: "image/png" });
  } finally {
    await interrupteur(page, MAIN_OEUVRE[0], comptabilisait, MAIN_OEUVRE[1]);
    for (const [i, c] of COMPTES.entries()) await choisirCompte(page, c.role, { id: avant[i] });
    await separationDesTaches(page, sod);
  }
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
