import { test, expect } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { codeAttribue } from "./maintenance-outils";

/*
 * Échéances proches (V521) : une vidange toutes les 4 semaines et un contrôle toutes les 30 jours tombent à deux jours d'écart.
 * Avec une tolérance de 3 jours, un seul ordre, à la première date ; chaque cycle garde sa propre échéance.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const decale = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const affiche = (d: Date) => iso(d).split("-").reverse().join("/");

test("maintenance : deux échéances proches font un seul ordre", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const nom = `Vidange et contrôle du groupe électrogène ${RUN}`;
  // Première échéance dans 5 jours (4 semaines), la seconde dans 7 (30 jours).
  const debut = decale(new Date(), -23), premiere = decale(debut, 28), seconde = decale(debut, 30);

  obs.etape("plan à deux cycles : deux ordres sans regroupement");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/transactions?tab=preventive&section=plans");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(nom);
  await d.locator("#eam-plan-start").fill(iso(debut));
  await d.locator("#eam-plan-interval").fill("4");
  await d.locator("#eam-plan-unit").selectOption("week");
  await d.getByRole("button", { name: "Ajouter un cycle" }).click();
  await d.locator("#eam-plan-interval-1").fill("30");
  await d.locator("#eam-plan-unit-1").selectOption("day");
  const lignes = d.getByTestId("eam-plan-forecast").locator("tbody tr");
  await expect(lignes.nth(0)).toContainText(affiche(premiere));
  await expect(lignes.nth(1)).toContainText(affiche(seconde));

  obs.etape("tolérance de 3 jours : un seul ordre, les cycles gardent leur rythme");
  await d.locator("#eam-plan-group").fill("3");
  await expect(lignes.nth(0)).toContainText(`échéance du ${affiche(seconde)}, avancée`);
  await expect(lignes.nth(0)).toContainText(affiche(premiere));
  // Deuxième tour : 56 et 60 jours, écart de 4 jours, donc deux ordres aux dates d'origine.
  await expect(lignes.nth(1)).toContainText(affiche(decale(debut, 56)));
  await expect(lignes.nth(2)).toContainText(affiche(decale(debut, 60)));
  await d.getByRole("button", { name: "Enregistrer et programmer" }).click();
  await expect(d).toBeHidden();

  obs.etape("un ordre créé pour les deux cycles, visible dans la fiche du plan");
  const code = await codeAttribue(page, nom, /PM-\d+/);
  await page.getByRole("button", { name: `Ouvrir le plan ${code}` }).click();
  const fiche = page.getByTestId("eam-plan-panel");
  await expect(fiche).toContainText("Regroupées sur 3 jour(s)");
  const appel = fiche.getByTestId("eam-plan-history").locator("tr").filter({ hasText: /OTM-/ });
  await expect(appel).toHaveCount(1);
  await expect(appel).toContainText(affiche(premiere));
  await expect(appel).toContainText(`échéance du ${affiche(seconde)}, avancée`);
  await appel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("plan.png") });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
