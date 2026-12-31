import AxeBuilder from "@axe-core/playwright";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { assurerRoleApprobateur, pageApprobateur } from "./actions";
import { activer, choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V569 : une presse à pavés, hier, quart 08:00 à 16:00 (480 min), une heure de panne. L'ordre prévoit 0,5 min par pavé ;
 * 700 pavés sont confirmés avec leurs heures, dont 35 rebutés. Disponibilité 87,5 %, Performance 350 / 420 = 83,33 %,
 * Qualité 95 %, TRS 332,5 / 480 = 69,27 %. Une confirmation sans heures retire le taux et dit pourquoi ; annulée, le taux
 * revient. Les données et le réglage restent dans la société de test, pour que le propriétaire puisse les consulter.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");
const S = `T${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const HIER = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const PAVE = `Pavé autobloquant 6 cm ${S}`, CIMENT = `Ciment CPJ 35 ${S}`, DEPOT = `PV-${S}`;

async function prendre(select: Locator, texte: string) {
  const option = select.locator("option", { hasText: texte });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value"))!);
}
async function article(page: Page, nom: string, mode: "purchased" | "manufactured") {
  const d = page.getByRole("dialog");
  await page.goto("/inventory/master-data");
  await page.getByRole("button", { name: "Nouvel article" }).click();
  await d.getByLabel("Libellé").fill(nom);
  await expect(d.getByLabel("Unité", { exact: true }).locator("option")).not.toHaveCount(1);
  await d.getByLabel("Unité", { exact: true }).selectOption({ index: 1 });
  await d.getByLabel("Mode d’approvisionnement").selectOption(mode);
  await enregistrer(page);
}
async function approuver(page: Page, chef: Page, preparation: string, validation: string) {
  await page.goto(`/production/master-data?tab=${preparation}`);
  const ligne = page.getByRole("row").filter({ hasText: PAVE });
  await ligne.getByRole("button", { name: "Validation", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Soumettre", exact: true }).click();
  await expect(ligne).toContainText("Soumise");
  await chef.goto(`/production/transactions?tab=${validation}`);
  await chef.getByRole("row").filter({ hasText: PAVE }).getByRole("button", { name: "Validation", exact: true }).click();
  await chef.getByRole("dialog").getByRole("button", { name: "Approuver", exact: true }).click();
  await expect(chef.getByRole("dialog")).toBeHidden();
}
async function agir(page: Page, nom: string) {
  const barre = page.getByTestId("production-order-actions"), direct = barre.getByRole("button", { name: nom, exact: true });
  await expect(barre).toBeVisible();
  if (await direct.isVisible()) return direct.click();
  await barre.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: nom, exact: true }).click();
}
async function confirmer(page: Page, bonnes: string, rebuts: string, minutes: string, heures?: [string, string]) {
  await agir(page, "Confirmer une opération");
  const d = page.getByRole("dialog").last();
  await d.getByLabel("Quantité bonne", { exact: true }).fill(bonnes);
  await d.getByLabel("Rebut", { exact: true }).fill(rebuts);
  await d.getByLabel("Date", { exact: true }).fill(HIER);
  await d.getByLabel("Confirmation finale").uncheck();
  if (heures) {
    await d.getByLabel(/^Saisir les heures/).check();
    await d.getByLabel("Début du travail").fill(`${HIER}T${heures[0]}`);
    await d.getByLabel("Fin du travail").fill(`${HIER}T${heures[1]}`);
  }
  await d.getByLabel("Minutes", { exact: true }).fill(minutes);
  await d.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(d.getByRole("button", { name: "Confirmer", exact: true })).toBeHidden();
}
async function calculer(page: Page, oui: boolean) {
  await page.goto("/downtime/settings");
  await page.getByLabel("Calculer le TRS").setChecked(oui);
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Règles enregistrées" })).toBeVisible();
}
async function rapport(page: Page) {
  await page.goto("/downtime/reporting?tab=lines");
  await page.getByLabel("Du", { exact: true }).fill(HIER);
  await page.getByLabel("Au", { exact: true }).fill(HIER);
  await choisir(page, "Ligne", `L${S}`);
}

test("TRS d'une presse à pavés, de la confirmation au rapport", async ({ page, browser }, info) => {
  test.setTimeout(480_000);
  const obs = surveiller(page), d = page.getByRole("dialog");
  await assurerRoleApprobateur(browser, info.project.use.baseURL, page, "Responsable de production");

  obs.etape("site, poste, dépôt et articles");
  await siteEtPoste(page, S, "6000");
  await activer(page, "Gestion des stocks");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  await d.getByLabel("Code").fill(DEPOT);
  await d.getByLabel("Libellé").fill(`Parc à pavés ${S}`);
  await enregistrer(page);
  await article(page, PAVE, "manufactured");
  await article(page, CIMENT, "purchased");

  obs.etape("nomenclature, gamme à 0,5 min par pavé, version approuvée par un tiers");
  const { ctx, page: chef } = await pageApprobateur(browser, info.project.use.baseURL);
  await page.goto("/production/master-data?tab=boms");
  await page.getByRole("button", { name: "Nouvelle nomenclature" }).click();
  const nomenclature = page.locator("form").filter({ has: page.getByRole("heading", { name: "Nouvelle nomenclature" }) });
  await prendre(nomenclature.getByRole("combobox", { name: "Site", exact: true }), `Site ${S}`);
  await prendre(nomenclature.getByRole("combobox", { name: "Produit", exact: true }), PAVE);
  await nomenclature.getByLabel(/^Quantité de base/).fill("100");
  await prendre(nomenclature.getByRole("combobox", { name: "Composant 1", exact: true }), CIMENT);
  await nomenclature.getByLabel(/^Quantité ·/).fill("45");
  await nomenclature.getByRole("button", { name: "Enregistrer le brouillon" }).click();
  await expect(page.getByText(/^Nomenclature .+ créée\.$/)).toBeVisible();
  await approuver(page, chef, "boms", "reviews");
  await page.goto("/production/master-data?tab=routings");
  await page.getByRole("button", { name: "Nouvelle gamme" }).click();
  await prendre(page.getByRole("combobox", { name: "Nomenclature source approuvée", exact: true }), PAVE);
  await expect(page.getByLabel("Nom de la gamme")).toHaveValue(`Fabrication de ${PAVE}`);
  await page.getByLabel("Description de l’opération").fill("Presser");
  await prendre(page.getByRole("combobox", { name: "Poste de production validé", exact: true }), `W${S}`);
  await page.getByLabel("Préparation fixe (minutes)").fill("30");
  await page.getByLabel("Exécution pour la quantité de base (minutes)").fill("50");
  await page.getByRole("button", { name: "Enregistrer le brouillon" }).click();
  await expect(page.getByText(/^Gamme .+ créée en brouillon\.$/)).toBeVisible();
  await approuver(page, chef, "routings", "routing-reviews");
  await page.goto("/production/master-data?tab=versions");
  await page.getByRole("button", { name: "Nouvelle version productive" }).click();
  await prendre(page.getByRole("combobox", { name: "Nomenclature approuvée", exact: true }), PAVE);
  await expect(page.getByLabel("Gamme approuvée")).not.toHaveValue("");
  await page.getByRole("button", { name: "Enregistrer le brouillon" }).click();
  await expect(page.getByText(/enregistrée · Brouillon$/)).toBeVisible();
  await approuver(page, chef, "versions", "version-reviews");
  await ctx.close();

  obs.etape("ligne, presse goulot, quart de jour");
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill("Ligne de pavés");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Presse à pavés");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  await d.getByLabel("Goulot de la ligne").check();
  await enregistrer(page);
  await motifs(page);
  await page.getByRole("tab", { name: "Quarts" }).click();
  await page.getByRole("button", { name: "Ajouter un quart" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`J${S}`);
  await d.getByLabel("Libellé").fill("Équipe de jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("16:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("une heure de panne, la marche constatée à 08:00");
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await page.getByLabel("Début de l'arrêt").fill(`${HIER}T10:00`);
  await page.getByLabel("Reprise").fill(`${HIER}T11:00`);
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);
  await page.goto("/downtime/control");
  await page.getByRole("button", { name: `Constats de P${S}` }).click();
  await d.getByLabel("Heure observée").fill(`${HIER}T08:00`);
  await d.getByLabel("Motif de la saisie tardive").fill("Ronde notée sur papier");
  await d.getByRole("button", { name: "Ajouter le constat" }).click();
  await expect(d.getByRole("listitem").filter({ hasText: "Ronde notée sur papier" })).toBeVisible();

  obs.etape("ordre de 1 000 pavés lancé, 700 confirmés avec leurs heures");
  await page.goto("/production/transactions?tab=orders");
  await page.getByRole("button", { name: "Nouvel ordre" }).click();
  await prendre(page.getByRole("combobox", { name: "Version de fabrication", exact: true }), PAVE);
  await page.locator("#production-order-quantity").fill("1000");
  await prendre(page.getByRole("combobox", { name: "Dépôt de sortie", exact: true }), DEPOT);
  await prendre(page.getByRole("combobox", { name: "Dépôt d'entrée", exact: true }), DEPOT);
  await page.getByRole("button", { name: "Créer l'ordre" }).click();
  const fiche = page.getByTestId("production-order-panel");
  await expect(fiche).toBeVisible();
  const ordre = page.url();
  await agir(page, "Lancer");
  await expect(fiche).toContainText("Lancé");
  await confirmer(page, "665", "35", "480", ["08:00", "16:00"]);

  obs.etape("réglage arrêté : aucun TRS ; activé : les trois taux");
  await calculer(page, false);
  await rapport(page);
  await expect(page.getByTestId("dt-kpi-line")).toContainText("87,5 %");
  await expect(page.getByTestId("dt-kpi-oee")).toHaveCount(0);
  await calculer(page, true);
  await rapport(page);
  const taux = (cle: string) => page.getByTestId(`dt-kpi-${cle}`);
  await expect(taux("performance")).toContainText("83,33 %");
  await expect(taux("quality")).toContainText("95 %");
  await expect(taux("oee")).toContainText("69,27 %");
  await expect(page.getByRole("table", { name: "Disponibilité par ligne" }).locator("tbody tr").filter({ hasText: `L${S} ·` })).toContainText("69,27 %");
  await page.screenshot({ path: info.outputPath("trs.png"), fullPage: true });
  const export_ = page.waitForEvent("download");
  await page.getByTestId("dt-export-lines").click();
  await (await export_).saveAs(info.outputPath("trs.csv"));

  obs.etape("une confirmation sans heures retire le taux, le contrôle dit pourquoi, l'annulation le rend");
  await page.goto(ordre);
  await confirmer(page, "20", "0", "10");
  await rapport(page);
  await expect(taux("oee")).toContainText("Non calculable");
  await expect(taux("oee")).toContainText("Incomplet : 1 confirmation sans heures.");
  await taux("oee").getByRole("link").click();
  const controle = page.getByRole("table", { name: "TRS" }).locator("tbody tr").filter({ hasText: `P${S}` });
  await expect(controle).toContainText("1 confirmation sans heures");
  await page.screenshot({ path: info.outputPath("controle.png"), fullPage: true });
  await page.goto(ordre);
  await page.getByTestId("production-order-sections").getByRole("tab", { name: /^Opérations/ }).click();
  await page.getByRole("table", { name: "Confirmations" }).locator("tbody tr").filter({ hasNotText: "08:00 – 16:00" }).getByRole("button", { name: "Contre-passer", exact: true }).click();
  await page.getByRole("dialog").last().getByLabel("Motif").fill("Pièces déjà comptées le matin");
  await page.getByRole("dialog").last().getByRole("button", { name: "Contre-passer", exact: true }).click();
  await expect(page.getByLabel("Motif")).toBeHidden();
  await rapport(page);
  await expect(taux("oee")).toContainText("69,27 %");

  obs.etape("le relevé de quart ne contient aucun TRS");
  await page.goto("/downtime/shifts");
  await choisir(page, "Ligne", `L${S}`);
  await page.getByRole("table", { name: "Quarts" })
    .getByRole("button", { name: new RegExp(`^${HIER.split("-").reverse().join("/")}.*ligne L${S}$`) }).click();
  await expect(page.getByTestId("dt-quart-line")).toContainText("87,5 %");
  await expect(d).not.toContainText("TRS");

  obs.etape("téléphone et accessibilité");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const adresse of ["/downtime", "/downtime/reporting?tab=lines", "/downtime/control?tab=oee", "/downtime/settings"]) {
    await page.goto(adresse);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), adresse).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(violations.map((one) => `${one.id} : ${one.nodes[0]?.html}`), adresse).toEqual([]);
    await page.screenshot({ path: info.outputPath(`telephone${adresse.replace(/\W/g, "_")}.png`), fullPage: true });
  }
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
