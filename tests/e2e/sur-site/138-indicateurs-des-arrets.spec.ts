import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";
import { choisir, enregistrer, siteEtPoste } from "./arrets-outils";

/*
 * V434 sur site : disponibilité provisoire d'un point, de la saisie au rapport. Quart d'hier de 08:00 à 19:00 avec une
 * heure de pause (600 min) et 45 min de panne : 92,5 %. Aujourd'hui sans constat : jamais de pourcentage inventé.
 */
const S = `I${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
/** Jour du site (UTC), il y a tant de jours. */
const jour = (recul: number) => new Date(Date.now() - recul * 86_400_000).toISOString().slice(0, 10);

const carte = (page: Page, cle: string) => page.getByTestId(`dt-kpi-${cle}`);
async function periode(page: Page, de: string, a: string) {
  await page.getByLabel("Du", { exact: true }).fill(de);
  await page.getByLabel("Au", { exact: true }).fill(a);
  await choisir(page, "Point d'arrêt", `P${S}`);
}

test("indicateurs : disponibilité prouvée, causes, exports et règles", async ({ page }) => {
  test.setTimeout(420_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");

  obs.etape("site, poste, ligne, point, motif et quart");
  await siteEtPoste(page, S);
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill(`Ligne ${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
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
  await d.getByLabel("Libellé").fill("Jour");
  await choisir(page, "Site", `Site ${S}`);
  await d.getByLabel("Début", { exact: true }).fill("08:00");
  await d.getByLabel("Fin", { exact: true }).fill("19:00");
  await d.getByLabel(/Pauses/).fill("12:00-13:00");
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);

  obs.etape("sans aucune saisie, rien n'est calculable");
  await page.goto("/downtime/reporting");
  await periode(page, jour(1), jour(1));
  await expect(carte(page, "availability")).toContainText("Non calculable");
  await expect(carte(page, "unknown")).toContainText("10 h 00");

  obs.etape("panne de 45 minutes hier");
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await d.getByLabel("Début de l'arrêt").fill(`${jour(1)}T08:00`);
  await d.getByLabel("Reprise").fill(`${jour(1)}T08:45`);
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);

  obs.etape("disponibilité, cause et arrêts qui la composent");
  await page.goto("/downtime/reporting");
  await periode(page, jour(1), jour(1));
  await expect(carte(page, "availability")).toContainText("92,5 %");
  await expect(carte(page, "required")).toContainText("10 h 00");
  await expect(carte(page, "retained")).toContainText("45 min");
  await expect(page.getByText("Provisoire, non officiel")).toBeVisible();
  await expect(page.locator(".recharts-line-dots circle, .recharts-line-dot").first()).toBeVisible();
  const causes = page.getByRole("table", { name: "Causes des arrêts" }).locator("tbody tr");
  await expect(causes).toHaveCount(1);
  await causes.getByRole("button", { name: /PANNE-MECA/ }).click();
  await expect(d.getByText("Arrêts : 1 · Durée : 45 min")).toBeVisible();
  await d.getByRole("button", { name: /^ARR-/ }).click();
  await expect(d.getByLabel("Motif 1", { exact: true })).not.toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(d.getByText("Arrêts : 1 · Durée : 45 min")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.screenshot({ path: test.info().outputPath("rapport.png"), fullPage: true });

  obs.etape("exports de la période affichée");
  for (const [bouton, nom] of [["dt-export-points-xlsx", `downtime-availability-${jour(1)}-${jour(1)}.xlsx`], ["dt-export-causes-pdf", `downtime-causes-${jour(1)}-${jour(1)}.pdf`]]) {
    const fichier = page.waitForEvent("download");
    await page.getByTestId(bouton).click();
    expect((await fichier).suggestedFilename()).toBe(nom);
  }

  obs.etape("un jour sans preuve : la période devient une fourchette");
  await page.getByLabel("Du", { exact: true }).fill(jour(2));
  await expect(carte(page, "availability")).toContainText("entre 46,25 % et 96,25 %");
  await expect(carte(page, "availability")).toContainText("50 % du temps requis");

  obs.etape("la règle de la société change le calcul, puis revient");
  await page.goto("/downtime/settings");
  await expect(page.getByLabel("Tolérance de preuve en début de quart (minutes)")).toHaveValue("15");
  await page.getByLabel("Micro-arrêt : jusqu'à (minutes)").fill("60");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await page.goto("/downtime/reporting");
  await periode(page, jour(1), jour(1));
  await expect(carte(page, "availability")).toContainText("100 %");
  await expect(carte(page, "retained")).toContainText("Micro-arrêts à part : 45 min");
  await page.goto("/downtime/settings");
  await expect(page.getByLabel("Micro-arrêt : jusqu'à (minutes)")).toHaveValue("60");
  await page.getByLabel("Micro-arrêt : jusqu'à (minutes)").fill("10");
  await page.getByRole("button", { name: "Enregistrer" }).click();

  obs.etape("tableau de bord, puis registre filtré sur le point");
  await page.goto("/downtime");
  const point = page.getByRole("table", { name: "Disponibilité par point" }).getByRole("link", { name: `L${S} · P${S}` });
  await point.click();
  await expect(page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr")).toHaveCount(1);

  obs.etape("les écrans tiennent sur un téléphone");
  await page.setViewportSize({ width: 390, height: 844 });
  for (const chemin of ["/downtime", "/downtime/reporting"]) {
    await page.goto(chemin);
    await expect(page.getByRole("region", { name: "Indicateurs des arrêts" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  }
  await page.screenshot({ path: test.info().outputPath("rapport-telephone.png"), fullPage: true });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
