import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * V601 : un concasseur arrêté depuis neuf heures arrive dans la cloche ; l'alerte ouvre l'arrêt ; la reprise la ferme seule.
 * L'ordonnanceur passe toutes les dix minutes : l'attente est longue, sauf si l'installation d'essai le règle plus court.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const S = `A${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const PASSAGE = 11 * 60_000;
const ilYA = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString().slice(0, 16);

test("arrêts : l'alerte arrive dans la cloche, ouvre l'arrêt et se ferme à la reprise", async ({ page }) => {
  test.setTimeout(2 * PASSAGE + 240_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");

  obs.etape("site, poste, ligne et point");
  await siteEtPoste(page, S);
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill(`Concassage primaire ${S}`);
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`P${S}`);
  await d.getByLabel("Libellé").fill("Concasseur à mâchoires");
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  await enregistrer(page);
  await motifs(page);

  obs.etape("le menu n'offre plus l'import d'essai, les délais sont réglables");
  await expect(page.getByRole("link", { name: "Import CSV" })).toHaveCount(0);
  await page.goto("/downtime/settings?tab=alerts");
  await expect(page.getByLabel("Arrêt toujours ouvert après (heures)")).toHaveValue("8");

  obs.etape("arrêt commencé il y a neuf heures, jamais repris");
  await page.goto("/downtime/transactions");
  await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
  await choisir(page, "Point d'arrêt", `P${S}`);
  await page.getByLabel("Début de l'arrêt").fill(ilYA(540));
  await choisir(page, "Motif", "PANNE-MECA");
  await enregistrer(page);
  await page.goto("/downtime");

  obs.etape("la cloche l'annonce, sans recharger la page");
  await page.getByTestId("notification-bell").click();
  const alerte = page.getByRole("listitem").filter({ hasText: `P${S} (L${S})` });
  await expect(alerte).toBeVisible({ timeout: PASSAGE });
  await expect(alerte).toContainText("Arrêt toujours ouvert");
  await alerte.getByRole("menuitem", { name: /^Ouvrir/ }).click();
  await expect(page).toHaveURL(/\/downtime\/transactions\?stop=/);

  obs.etape("la reprise ferme l'alerte");
  await d.getByLabel("Heure de reprise").fill(ilYA(5));
  await d.getByRole("button", { name: "Enregistrer la reprise" }).click();
  await expect(d.getByRole("button", { name: "Enregistrer la reprise" })).toBeHidden();
  await page.goto("/alerts");
  await page.getByLabel("Rechercher dans les alertes").fill(`P${S} (L${S})`);
  await expect(page.getByRole("row").filter({ hasText: `P${S} (L${S})` })).toHaveCount(0, { timeout: PASSAGE });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
