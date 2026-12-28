import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "./outils";
import { choisir, enregistrer, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V560 et V561 : un quart d'hier, 08:00 à 18:00 (600 min), sur un concasseur. Constat oublié puis retiré, heures corrigées,
 * avis créé comme panne, point déplacé sur une autre ligne, relève du quart. Les données restent dans la société de test.
 */
const S = `F${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const HIER = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

const disponibilite = (page: Page) => page.getByTestId("dt-kpi-availability");
async function rapport(page: Page) {
  await page.goto("/downtime/reporting");
  await page.getByLabel("Du", { exact: true }).fill(HIER);
  await page.getByLabel("Au", { exact: true }).fill(HIER);
  await choisir(page, "Point d'arrêt", `P${S}`);
  await expect(disponibilite(page)).toBeVisible();
}

test("arrêts fiables : preuve, correction, panne, ligne datée et relève", async ({ page }) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const registre = page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr");

  obs.etape("site, poste et concasseur chez leurs propriétaires");
  await siteEtPoste(page, S);
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  await d.getByLabel("Désignation").fill(`Concasseur à mâchoires ${S}`);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await enregistrer(page);

  obs.etape("deux lignes, un point daté du passé avec avertissement, un quart");
  await page.goto("/downtime/master-data");
  for (const [code, nom] of [[`L${S}`, "Concassage primaire"], [`M${S}`, "Concassage secondaire"]]) {
    await page.getByRole("button", { name: "Ajouter une ligne" }).click();
    await d.getByLabel("Code", { exact: true }).fill(code);
    await d.getByLabel("Libellé").fill(nom);
    await choisir(page, "Site", `Site ${S}`);
    await enregistrer(page);
  }
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur à mâchoires");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await expect(d.getByText(/^Date passée/)).toBeHidden();
  await d.getByLabel("Valable du").fill("2026-01-01");
  await expect(d.getByText(/^Date passée/)).toBeVisible();
  const equipement = d.getByLabel("Équipement (facultatif)");
  await equipement.fill(`Concasseur à mâchoires ${S}`);
  const proposition = page.locator("datalist option", { hasText: `Concasseur à mâchoires ${S}` });
  await expect(proposition).toBeAttached();
  await equipement.fill(await proposition.getAttribute("value") ?? "");
  await enregistrer(page);
  await page.getByRole("tab", { name: "Motifs" }).click();
  const proposer = page.getByRole("button", { name: "Proposer une liste de départ" });
  const panne = page.getByRole("table").locator("tbody tr").filter({ hasText: "PANNE-MECA" });
  await expect(proposer.or(panne)).toBeVisible();
  if (await proposer.isVisible()) await proposer.click();
  await expect(panne).toBeVisible();
  await page.getByRole("tab", { name: "Quarts" }).click();
  await page.getByRole("button", { name: "Ajouter un quart" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`J${S}`);
  await d.getByLabel("Libellé").fill("Équipe de jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("18:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("une heure de panne hier, une heure sans preuve : fourchette");
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await d.getByLabel("Début de l'arrêt").fill(`${HIER}T09:00`);
  await d.getByLabel("Reprise").fill(`${HIER}T10:00`);
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);
  await rapport(page);
  await expect(disponibilite(page)).toContainText("entre 80 % et 90 %");

  obs.etape("constat oublié : la preuve complète donne un chiffre");
  const constats = async () => {
    await page.goto("/downtime/control");
    await page.getByRole("button", { name: `Constats de P${S}` }).click();
  };
  await constats();
  await d.getByLabel("Heure observée").fill(`${HIER}T08:00`);
  await d.getByLabel("Motif de la saisie tardive").fill("Ronde notée sur papier");
  await d.getByRole("button", { name: "Ajouter le constat" }).click();
  await expect(d.getByRole("listitem").filter({ hasText: "Ronde notée sur papier" })).toContainText("Saisi le");
  await rapport(page);
  await expect(disponibilite(page)).toContainText("90 %");
  await expect(disponibilite(page)).not.toContainText("entre");

  obs.etape("constat retiré avec motif : il reste écrit, il ne prouve plus rien");
  await constats();
  await d.getByRole("button", { name: /^Retirer le constat/ }).click();
  await d.getByLabel("Motif du retrait").fill("Autre machine");
  await d.getByRole("button", { name: "Confirmer le retrait" }).click();
  await expect(d.getByText(/Retiré le .* : Autre machine/)).toBeVisible();

  obs.etape("heures corrigées avec motif, puis avis créé comme panne");
  await page.goto("/downtime/transactions");
  await choisir(page, "Filtrer par point", `P${S}`);
  await registre.first().getByRole("button").click();
  await d.getByText("Corriger les heures").click();
  await d.getByLabel("Début de l'arrêt").fill(`${HIER}T09:30`);
  await d.getByLabel("Motif de la correction").fill("Heure relue sur le cahier de quart");
  await d.getByRole("button", { name: "Enregistrer la correction" }).click();
  await expect(d.getByRole("region", { name: "Historique" })).toContainText("Heure relue sur le cahier de quart");
  await d.getByRole("checkbox", { name: /C'est une panne/ }).check();
  await d.getByRole("button", { name: "Créer un avis" }).click();
  const avis = d.getByRole("link", { name: /^AV/ });
  await expect(avis).toBeVisible();
  const numero = await avis.innerText();
  await page.screenshot({ path: test.info().outputPath("arret.png") });
  await avis.click();
  await expect(page).toHaveURL(/\/maintenance\/transactions\?tab=notifications/);
  await expect(page.getByText(numero).first()).toBeVisible();
  await rapport(page);
  await expect(disponibilite(page)).toContainText("entre 80 % et 95 %");

  obs.etape("le point change de ligne aujourd'hui : hier reste sur l'ancienne");
  await page.goto("/downtime/master-data?tab=points");
  await page.getByRole("button", { name: `Modifier P${S}` }).click();
  await choisir(page, "Ligne", `M${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await expect(d.getByLabel("Sur la nouvelle ligne depuis le")).toBeVisible();
  await enregistrer(page);
  await rapport(page);
  await expect(page.getByRole("table", { name: "Disponibilité par point" })).toContainText(`L${S} · P${S}`);
  await page.screenshot({ path: test.info().outputPath("rapport.png"), fullPage: true });

  obs.etape("relève du quart d'hier");
  await page.goto("/downtime/shifts");
  await choisir(page, "Ligne", `L${S}`);
  const releve = page.getByRole("table", { name: "Quarts" }).getByRole("row").filter({ hasText: HIER.split("-").reverse().join("/") });
  await expect(releve).toHaveCount(1);
  await releve.getByRole("button").click();
  await expect(page.getByTestId("dt-quart-stopped")).toContainText("30 min");
  await expect(page.getByTestId("dt-quart-availability")).toContainText("entre 80 % et 95 %");
  await expect(page.getByRole("table", { name: "Arrêts du quart" }).locator("tbody tr")).toHaveCount(1);

  obs.etape("les écrans et le panneau tiennent sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const chemin of ["/downtime/shifts", "/downtime/settings", "/downtime/settings?tab=entry", "/downtime/reporting"]) {
    await page.goto(chemin);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Arrêts");
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), chemin).toBeLessThanOrEqual(0);
  }
  await page.goto("/downtime/transactions");
  await choisir(page, "Filtrer par point", `P${S}`);
  await registre.first().getByRole("button", { name: /^ARR-/ }).click();
  await expect(d.getByText("Corriger les heures")).toBeVisible();
  expect(await d.evaluate((panneau) => panneau.scrollWidth - panneau.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: test.info().outputPath("arret-telephone.png") });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
