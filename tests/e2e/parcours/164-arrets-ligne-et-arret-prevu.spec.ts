import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";
import { chercherEquipement, codeAttribue, vuePlanning } from "./maintenance-outils";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V567 et V568 : une ligne a deux goulots, un concasseur et un crible. Hier, quart 08:00 à 18:00 (600 min).
 * La Maintenance avait prévu un arrêt du concasseur : il est proposé, puis confirmé de 09:00 à 10:00 (planifié, retiré du
 * temps requis de la ligne : 540 min). Le crible tombe en panne de 14:00 à 15:00, le concasseur de 14:30 à 15:30 : la ligne
 * s'arrête 90 min, soit 83,33 %. Les points, eux, additionnent 120 min. Les données restent dans la société de test.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
const S = `G${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const jour = (recul: number) => new Date(Date.now() - recul * 86_400_000).toISOString().slice(0, 10);
const HIER = jour(1), AFFICHE = HIER.split("-").reverse().join("/");
const MACHINE = `Concasseur à mâchoires ${S}`;

async function declarer(page: Page, point: string, de: string, a: string) {
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", point);
  await page.getByLabel("Début de l'arrêt").fill(`${HIER}T${de}`);
  await page.getByLabel("Reprise").fill(`${HIER}T${a}`);
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);
}
async function ouvrirQuart(page: Page, statut: string) {
  await page.goto("/downtime/shifts");
  await choisir(page, "Ligne", `L${S}`);
  const rangee = page.getByRole("table", { name: "Quarts" }).locator("tbody tr").filter({ hasText: AFFICHE }).filter({ hasText: `L${S}` });
  await expect(rangee).toContainText(statut);
  await rangee.getByRole("button").click();
}
async function rapport(page: Page) {
  await page.goto("/downtime/reporting?tab=lines");
  await page.getByLabel("Du", { exact: true }).fill(HIER);
  await page.getByLabel("Au", { exact: true }).fill(HIER);
  await choisir(page, "Ligne", `L${S}`);
}
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("ligne à deux goulots et arrêt prévu par la Maintenance", async ({ page, browser }, info) => {
  test.setTimeout(480_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  await assurerRoleApprobateur(browser, info.project.use.baseURL, page, "Chef de quart");

  obs.etape("concasseur chez la Maintenance");
  await siteEtPoste(page, S);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  await d.getByLabel("Désignation").fill(MACHINE);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await enregistrer(page);
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, MACHINE);
  await page.locator("tr").filter({ hasText: MACHINE }).getByRole("button", { name: "Décrire" }).click();
  await enregistrer(page);

  obs.etape("ligne, deux points, quart de jour");
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill("Concassage et criblage");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  for (const [code, nom] of [[`P${S}`, "Concasseur à mâchoires"], [`C${S}`, "Crible vibrant"]]) {
    await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
    await d.getByLabel("Code", { exact: true }).fill(code);
    await d.getByLabel("Libellé").fill(nom);
    await choisir(page, "Ligne", `L${S}`);
    await choisir(page, "Poste de production", `W${S}`);
    await d.getByLabel("Valable du").fill("2026-01-01");
    if (code.startsWith("P")) {
      const equipement = d.getByLabel("Équipement (facultatif)");
      await equipement.fill(MACHINE);
      const proposition = page.locator("datalist option", { hasText: MACHINE });
      await expect(proposition).toBeAttached();
      await equipement.fill(await proposition.getAttribute("value") ?? "");
      await d.getByLabel("Goulot de la ligne").check();
    } else await d.getByLabel("Goulot de la ligne").uncheck();
    await enregistrer(page);
  }
  await motifs(page);
  await page.getByRole("tab", { name: "Quarts" }).click();
  await page.getByRole("button", { name: "Ajouter un quart" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`J${S}`);
  await d.getByLabel("Libellé").fill("Équipe de jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("18:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("la Maintenance planifie un arrêt du concasseur");
  const objet = `Remplacer les mâchoires ${S}`;
  await page.goto("/maintenance/transactions");
  await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
  await d.getByLabel("Équipement *").selectOption({ label: await d.getByLabel("Équipement *").locator("option", { hasText: MACHINE }).innerText() });
  await d.getByLabel("Objet *").fill(objet);
  await d.getByRole("button", { name: "Déclarer" }).click();
  await expect(d).toBeHidden();
  await page.locator("tr").filter({ hasText: objet }).getByRole("button", { name: "Créer l'ordre" }).click();
  const numero = await codeAttribue(page, objet, /OTM-\d{4}-\d{4}/);
  await page.goto("/maintenance/transactions?tab=planning&view=orders");
  await vuePlanning(page, "Arrêts planifiés");
  const panneau = page.getByRole("tabpanel", { name: "Planification" });
  await panneau.getByRole("button", { name: "Nouvel arrêt" }).click();
  await d.getByLabel("Nom *").fill(`Révision du concasseur ${S}`);
  await d.getByLabel("Début *").fill(HIER);
  await d.getByLabel("Fin *").fill(HIER);
  await enregistrer(page);
  const plan = await codeAttribue(page, `Révision du concasseur ${S}`, /ARP-\d{4}-\d+/);
  await panneau.locator("tr").filter({ hasText: plan }).getByRole("button", { name: "Regrouper des ordres" }).click();
  const ordres = d.getByTestId("eam-shutdown-orders").locator("li");
  await expect(ordres.filter({ hasText: numero })).toBeVisible();
  for (const texte of await ordres.allInnerTexts()) await ordres.filter({ hasText: texte.split(" — ")[0] }).getByRole("checkbox").setChecked(texte.includes(numero));
  await enregistrer(page);

  obs.etape("l'arrêt prévu est proposé, rien n'est déclaré d'office ; il se confirme avec l'heure réelle");
  await page.goto("/downtime");
  await page.getByRole("link", { name: /Arrêts prévus à confirmer/ }).click();
  const prevus = page.getByRole("table", { name: "Arrêts prévus" }).locator("tbody tr").filter({ hasText: plan });
  await expect(prevus).toContainText("À confirmer");
  await expect(prevus).toContainText(numero);
  await page.screenshot({ path: info.outputPath("prevus.png") });
  await prevus.getByRole("button", { name: `Confirmer l'arrêt ${plan} de P${S}` }).click();
  await expect(d.getByLabel("Début de l'arrêt")).toHaveValue("");
  await d.getByLabel("Début de l'arrêt").fill(`${HIER}T09:00`);
  await d.getByLabel("Reprise").fill(`${HIER}T10:00`);
  await choisir(page, "Motif", "PLAN-PREVENTIF");
  await enregistrer(page);
  await expect(prevus).toContainText("Confirmé");
  await prevus.getByRole("link", { name: /^ARR-/ }).click();
  await expect(d.getByText(`Confirme l'arrêt planifié ${plan} · Révision du concasseur ${S}.`)).toBeVisible();

  obs.etape("deux pannes qui se chevauchent, et la marche constatée au début du quart");
  await declarer(page, `C${S}`, "14:00", "15:00");
  await declarer(page, `P${S}`, "14:30", "15:30");
  for (const point of [`P${S}`, `C${S}`]) {
    await page.goto("/downtime/control");
    await page.getByRole("button", { name: `Constats de ${point}` }).click();
    await d.getByLabel("Heure observée").fill(`${HIER}T08:00`);
    await d.getByLabel("Motif de la saisie tardive").fill("Ronde notée sur papier");
    await d.getByRole("button", { name: "Ajouter le constat" }).click();
    await expect(d.getByRole("listitem").filter({ hasText: "Ronde notée sur papier" })).toBeVisible();
  }

  obs.etape("un seul goulot : 60 min ; le crible devient goulot : 90 min, comptées une fois");
  const ligne = page.getByRole("table", { name: "Disponibilité par ligne" }).locator("tbody tr").filter({ hasText: `L${S} ·` });
  await rapport(page);
  await expect(ligne).toContainText("88,89 %");
  await page.goto("/downtime/master-data?tab=points");
  await page.getByRole("button", { name: `Modifier C${S}` }).click();
  await d.getByLabel("Goulot de la ligne").check();
  await d.getByLabel("Changement valable depuis le").fill(HIER);
  await enregistrer(page);
  await rapport(page);
  await expect(ligne).toContainText("83,33 %");
  await expect(ligne).toContainText(`C${S}, P${S}`);
  await expect(page.getByTestId("dt-kpi-line")).toContainText("Un goulot arrêté arrête la ligne");
  await expect(page.getByTestId("dt-kpi-availability")).toContainText("89,47 %");
  await page.screenshot({ path: info.outputPath("ligne.png"), fullPage: true });
  const excel = page.waitForEvent("download");
  await page.getByTestId("dt-export-lines-xlsx").click();
  expect((await excel).suggestedFilename()).toMatch(/^downtime-lines-/);

  obs.etape("le quart approuvé fige la mesure de ligne, le rapport officiel la reprend");
  await ouvrirQuart(page, "À soumettre");
  await expect(page.getByTestId("dt-quart-line")).toContainText("83,33 %");
  await page.getByRole("button", { name: "Soumettre le quart" }).click();
  await expect(page.getByRole("button", { name: "Soumettre le quart" })).toBeHidden();
  const { ctx, page: chef } = await pageApprobateur(browser, info.project.use.baseURL);
  const vu = surveiller(chef);
  await ouvrirQuart(chef, "Soumis");
  await chef.getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(chef.getByText(/approuvée par/).first()).toBeVisible();
  await page.goto("/downtime/reporting?tab=official");
  await page.getByRole("button", { name: "Préparer un rapport" }).click();
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Du", { exact: true }).fill(HIER);
  await d.getByLabel("Au", { exact: true }).fill(HIER);
  await expect(page.getByTestId("dt-official-line")).toContainText("83,33 %");
  await page.getByRole("button", { name: "Publier le rapport" }).click();
  await expect(d.getByRole("heading", { name: /^RAR-\d{4}-\d{5} · Version 1$/ })).toBeVisible();
  await d.getByRole("button", { name: "Exporter" }).click();
  const fichier = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "PDF" }).click();
  await (await fichier).saveAs(info.outputPath("rapport-ligne.pdf"));

  obs.etape("la règle de ligne change : l'indicateur suit, le rapport publié garde 83,33 %");
  const regle = async (valeur: string) => {
    await page.goto("/downtime/settings");
    await page.getByLabel("Arrêt d'une ligne à plusieurs goulots").selectOption(valeur);
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Règles enregistrées" })).toBeVisible();
  };
  await regle("all_bottlenecks");
  try {
    await rapport(page);
    // Les deux goulots ne sont arrêtés ensemble que de 14:30 à 15:00 : 30 min sur 600.
    await expect(ligne).toContainText("95 %");
    await page.goto("/downtime/reporting?tab=official");
    const publie = page.getByRole("table", { name: "Rapports officiels" }).locator("tbody tr").filter({ hasText: "83,33" }).first();
    await expect(publie).toBeVisible();
  } finally { await regle("any_bottleneck"); }
  expect(vu.inattendus(), JSON.stringify(vu.inattendus(), null, 1)).toEqual([]);
  await ctx.close();

  obs.etape("arrêts prévus et rapport de ligne sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const adresse of ["/downtime/transactions?situation=planned", "/downtime/reporting?tab=lines", "/downtime/settings"]) {
    await page.goto(adresse);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await debordement(page), adresse).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`telephone-${adresse.split("/").pop()!.split("?")[0]}.png`) });
  }
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
