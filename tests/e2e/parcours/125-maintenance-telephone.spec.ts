import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, codeAttribue, actionOrdre, ongletOrdre } from "./maintenance-outils";

/*
 * Maintenance (module « en développement ») à la largeur d'un téléphone (390 px) : aucune page ni aucun onglet ne
 * fait défiler la page horizontalement ; les tableaux larges défilent dans leur propre cadre (lecture seule). Puis le
 * travail de terrain au téléphone (UAT-EAM-03 et 14) : déclarer une anomalie, saisir les contrôles, joindre une photo.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const LARGEUR = 390;
const PAGES = [
  "/maintenance",
  "/maintenance/transactions?tab=notifications", "/maintenance/transactions?tab=orders",
  "/maintenance/transactions?tab=preventive", "/maintenance/transactions?tab=planning",
  "/maintenance/master-data?tab=equipment", "/maintenance/master-data?tab=locations", "/maintenance/master-data?tab=work-centers",
  "/maintenance/master-data?tab=calendars", "/maintenance/master-data?tab=task-lists", "/maintenance/master-data?tab=classes",
  "/maintenance/master-data?tab=crews",
  "/maintenance/transactions?tab=preventive&section=points", "/maintenance/transactions?tab=preventive&section=alerts",
  "/maintenance/transactions?tab=preventive&section=forecast",
  "/maintenance/reporting", "/maintenance/reporting?tab=reliability", "/maintenance/reporting?tab=work",
  "/maintenance/reporting?tab=technicians", "/maintenance/reporting?tab=orders", "/maintenance/control", "/maintenance/settings",
  ...["orders", "execution", "planning", "warranties"].map((x) => `/maintenance/settings?tab=${x}`),
];

/** Largeur de la page et, si elle déborde, les éléments les plus profonds qui dépassent l'écran (pour corriger). */
const mesurer = (page: Page) => page.evaluate((max) => {
  const largeur = document.documentElement.scrollWidth;
  if (largeur <= max) return { largeur, fautifs: [] as string[] };
  const fautifs = [...document.querySelectorAll<HTMLElement>("body *")]
    .filter((e) => e.getBoundingClientRect().right > max + 1 && ![...e.children].some((c) => c.getBoundingClientRect().right > max + 1))
    .filter((e) => !e.closest(".overflow-x-auto, .overflow-auto, [data-radix-scroll-area-viewport]"))
    .slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} « ${(e.textContent ?? "").trim().slice(0, 40)} »`);
  return { largeur, fautifs };
}, LARGEUR);

test("maintenance : pages et onglets à la largeur d'un téléphone", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.setViewportSize({ width: LARGEUR, height: 844 });

  const debordements: string[] = [];
  for (const chemin of PAGES) {
    obs.etape(chemin);
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Chargement…")).toHaveCount(0);
    const m = await mesurer(page);
    if (m.largeur > LARGEUR) debordements.push(`${chemin} : ${m.largeur} px — ${m.fautifs.join(" | ")}`);
  }

  obs.etape("dialogue « Identifier » contenu dans l'écran");
  await page.goto("/maintenance/master-data");
  await page.getByRole("button", { name: "Identifier" }).click();
  const d = page.getByRole("dialog", { name: "Identifier un équipement" });
  await expect(d).toBeVisible();
  await page.waitForTimeout(300); // fin de l'animation d'ouverture (zoom) avant la mesure
  const boite = await d.boundingBox();
  expect(boite!.x).toBeGreaterThanOrEqual(0);
  expect(boite!.x + boite!.width).toBeLessThanOrEqual(LARGEUR);

  expect(debordements, debordements.join("\n")).toEqual([]);
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });

/** Un dialogue ouvert tient dans la largeur de l'écran (après l'animation d'ouverture). */
async function contenuDansLEcran(page: Page, nom: string | RegExp) {
  const d = page.getByRole("dialog", { name: nom });
  await expect(d).toBeVisible();
  await expect.poll(async () => { const b = await d.boundingBox(); return b !== null && b.x >= 0 && b.x + b.width <= LARGEUR; }, { message: `dialogue « ${nom} »` }).toBe(true);
  return d;
}

async function separationDesTaches(page: Page, active: boolean) {
  await page.goto("/maintenance/settings?tab=orders");
  const sod = page.getByRole("switch", { name: /ne peut pas le libérer/ });
  await expect(sod).toBeVisible();
  if ((await sod.getAttribute("aria-checked")) === String(active)) return;
  await sod.click();
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(toast(page, "Paramètres enregistrés")).toBeVisible();
}

test("maintenance : déclarer, saisir les contrôles et joindre une preuve au téléphone", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Pompe terrain ${RUN}`, objet = `Vibration pompe ${RUN}`;

  obs.etape("préparation au bureau : équipement et gamme avec un contrôle, libérée");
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
  await page.goto("/maintenance/master-data?tab=task-lists");
  await page.getByRole("button", { name: "Nouvelle gamme" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(`Ronde pompe ${RUN}`);
  await d.getByLabel("Opération 1 *").fill("Contrôler les vibrations");
  await d.getByLabel("Heures").fill("1");
  await d.getByRole("button", { name: "Ajouter un contrôle" }).click();
  await d.getByLabel("Contrôle 1 *").fill("Fixations serrées");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const gamme = await codeAttribue(page, `Ronde pompe ${RUN}`, /GAM-\d+/);
  const v1 = page.locator("tr").filter({ hasText: `${gamme} v1` });
  await v1.getByRole("button", { name: "Libérer" }).click();
  await expect(v1).toContainText("Libérée");

  obs.etape("au téléphone : anomalie déclarée par le technicien");
  await page.setViewportSize({ width: LARGEUR, height: 844 });
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  d = await contenuDansLEcran(page, /anomalie/i);
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByLabel("Priorité").selectOption("high");
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await expect(page.locator("tr").filter({ hasText: objet })).toContainText(/AVM-\d{4}-\d{4}/);
  expect((await mesurer(page)).largeur, "liste des notifications").toBeLessThanOrEqual(LARGEUR);

  obs.etape("au bureau : ordre créé, gamme appliquée, ordre libéré");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  await expect(page.getByRole("tab", { name: "Ordres de travail" })).toHaveAttribute("data-state", "active");
  await page.locator("tr").filter({ hasText: objet }).click();
  await actionOrdre(page, "Appliquer une gamme");
  d = page.getByRole("dialog");
  await d.getByLabel("Gamme libérée *").selectOption({ label: await d.getByLabel("Gamme libérée *").locator("option", { hasText: gamme }).innerText() });
  await d.getByRole("button", { name: "Appliquer" }).click();
  await expect(d).toBeHidden();
  await separationDesTaches(page, false);
  try {
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: objet }).click();
    await actionOrdre(page, "Libérer");
    await expect(toast(page, "Ordre libéré")).toBeVisible();

    obs.etape("au téléphone : contrôles saisis sur l'ordre libéré");
    await page.setViewportSize({ width: LARGEUR, height: 844 });
    await page.goto("/maintenance/transactions?tab=orders");
    await page.locator("tr").filter({ hasText: objet }).click();
    await actionOrdre(page, "Saisir les contrôles");
    d = await contenuDansLEcran(page, /contrôles/i);
    await d.getByLabel("Résultat — Fixations serrées").selectOption("pass");
    await d.getByRole("button", { name: "Enregistrer" }).click();
    await expect(d).toBeHidden();
    await expect(toast(page, "Contrôles enregistrés")).toBeVisible();
    await expect(page.getByTestId("eam-order-checks")).toContainText("Fixations serrées : conforme");

    obs.etape("au téléphone : photo jointe à l'ordre comme preuve");
    await ongletOrdre(page, "Pièces jointes");
    const pj = page.getByTestId("attachments");
    await pj.getByTestId("attachment-file").setInputFiles({ name: `preuve-${RUN}.png`, mimeType: "image/png",
      buffer: Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex") });
    await pj.getByTestId("attachment-category").selectOption({ label: "Autre document" });
    await pj.getByTestId("attachment-upload").click();
    await expect(pj.getByTestId("attachment-row").filter({ hasText: `preuve-${RUN}.png` })).toBeVisible();
    const m = await mesurer(page);
    expect(m.largeur, m.fautifs.join(" | ")).toBeLessThanOrEqual(LARGEUR);
  } finally {
    await page.setViewportSize({ width: 1280, height: 900 });
    await separationDesTaches(page, true);
  }

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
