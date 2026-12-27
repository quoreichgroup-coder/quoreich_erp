import { test, expect, type Locator } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { codeAttribue } from "./maintenance-outils";

/*
 * Plan préventif renforcé (V509) : une avance plus longue que le cycle ne remplit plus le portefeuille d'ordres, deux
 * cycles du même jour font un seul ordre, l'avance se donne en part du cycle, et le plan peut attendre l'ordre précédent.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const jour = (n: number) => {
  const d = new Date(); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const affiche = (n: number) => jour(n).split("-").reverse().join("/");
const lignes = (zone: Locator) => zone.getByTestId("eam-plan-forecast").locator("tbody tr");

test("maintenance : un ordre par échéance, créé au bon moment", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const nom = `Graissage du convoyeur ${RUN}`;

  obs.etape("plan hebdomadaire et toutes les 4 semaines, ordre demandé 21 jours avant");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/transactions?tab=preventive&section=plans");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(nom);
  await d.locator("#eam-plan-start").fill(jour(0));
  await d.locator("#eam-plan-interval").fill("1");
  await d.locator("#eam-plan-unit").selectOption("week");
  await d.getByRole("button", { name: "Ajouter un cycle" }).click();
  await d.locator("#eam-plan-interval-1").fill("4");
  await d.locator("#eam-plan-unit-1").selectOption("week");
  await d.locator("#eam-plan-lead").selectOption("own");
  await d.locator("#eam-plan-horizon").fill("21");
  await expect(d.getByTestId("eam-plan-lead-capped")).toBeVisible();
  // Deuxième échéance : l'ordre naît à la première, pas tout de suite ; la quatrième réunit les deux cycles.
  await expect(lignes(d).nth(0)).toContainText("7 jour(s) pour préparer");
  await expect(lignes(d).nth(1).locator("td").nth(1)).toContainText(affiche(7));
  await expect(lignes(d).nth(3).locator("td").nth(2)).toContainText("+");
  await d.getByRole("button", { name: "Enregistrer et programmer" }).click();
  await expect(d).toBeHidden();

  obs.etape("un seul ordre créé, même en relançant");
  const code = await codeAttribue(page, nom, /PM-\d+/);
  await page.getByRole("button", { name: `Ouvrir le plan ${code}` }).click();
  const fiche = page.getByTestId("eam-plan-panel");
  const ordres = fiche.getByTestId("eam-plan-history").getByRole("link", { name: /^OTM-/ });
  await expect(ordres).toHaveCount(1);
  await fiche.getByRole("button", { name: "Lancer maintenant" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Aucune échéance" })).toBeVisible();
  await expect(ordres).toHaveCount(1);

  obs.etape("avance en part du cycle, attente de l'ordre précédent");
  await fiche.getByRole("button", { name: "Modifier le plan" }).click();
  d = page.getByRole("dialog");
  await d.locator("#eam-plan-lead").selectOption("percent");
  await d.locator("#eam-plan-percent").fill("0");
  await d.getByLabel("Attendre que l'ordre précédent soit fait").click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(fiche).toContainText("0 % du cycle écoulé");
  await expect(fiche).toContainText("Le plan attend");
  await expect(lignes(fiche).nth(0)).toContainText("attend l'ordre précédent");

  await page.screenshot({ path: testInfo.outputPath("plan.png"), fullPage: false });
  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
