import { test, expect, type Locator } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { codeAttribue } from "./maintenance-outils";

/*
 * Échéance un dimanche (V520) : atelier ouvert du lundi au samedi. Le plan garde la date, l'avance au samedi ou la recule
 * au lundi ; l'ordre part au jour travaillé et les échéances suivantes restent des dimanches.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const decale = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const affiche = (d: Date) => iso(d).split("-").reverse().join("/");
const lignes = (zone: Locator) => zone.getByTestId("eam-plan-forecast").locator("tbody tr");

test("maintenance : une échéance un dimanche se fait le jour travaillé voisin", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const s = RUN.replace(/[^A-Za-z0-9]/g, "").slice(-8);
  const calendrier = `CD${s}`, poste = `PD${s}`, nom = `Graissage du concasseur ${RUN}`;
  const dimanche = decale(new Date(), 7 - new Date().getDay());

  obs.etape("atelier fermé le dimanche");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await page.goto("/maintenance/master-data?tab=calendars");
  await page.getByRole("button", { name: "Nouveau calendrier" }).click();
  let d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(calendrier);
  await d.getByLabel("Nom *").fill(`Lundi à samedi ${s}`);
  await d.getByLabel("Samedi").check();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await page.goto("/maintenance/master-data?tab=work-centers");
  await page.getByRole("button", { name: "Nouveau poste" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Code (automatique si vide)").fill(poste);
  await d.getByLabel("Nom *").fill(`Atelier graissage ${s}`);
  await d.getByLabel("Calendrier").selectOption({ label: `${calendrier} — Lundi à samedi ${s}` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();

  obs.etape("plan hebdomadaire dont l'échéance tombe un dimanche, gamme créée depuis le plan");
  await page.goto("/maintenance/transactions?tab=preventive&section=plans");
  await page.getByRole("button", { name: "Nouveau plan" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(nom);
  await d.locator("#eam-plan-start").fill(iso(decale(dimanche, -7)));
  await d.locator("#eam-plan-interval").fill("1");
  await d.locator("#eam-plan-unit").selectOption("week");
  await d.locator("#eam-plan-non-working").selectOption("after");
  await expect(d.getByTestId("eam-plan-no-center")).toBeVisible();
  await d.getByRole("button", { name: "Créer une gamme" }).click();
  const gamme = page.getByRole("dialog").filter({ has: page.locator("#eam-tl-op-0") });
  await gamme.locator("#eam-tl-name").fill(`Graissage ${s}`);
  await gamme.locator("#eam-tl-op-0").fill("Graisser les paliers");
  await gamme.locator("#eam-tl-op-hours-0").fill("2");
  await gamme.locator("#eam-tl-op-center-0").selectOption({ label: `${poste} — Atelier graissage ${s}` });
  await gamme.getByRole("button", { name: "Créer, libérer et utiliser" }).click();
  await expect(gamme).toBeHidden();
  d = page.getByRole("dialog");
  await expect(d.getByTestId("eam-plan-no-center")).toHaveCount(0);

  obs.etape("lundi, samedi ou dimanche selon le choix ; l'échéance suivante reste un dimanche");
  await expect(lignes(d).nth(0)).toContainText(`travaux prévus le ${affiche(decale(dimanche, 1))}`);
  await d.locator("#eam-plan-non-working").selectOption("before");
  await expect(lignes(d).nth(0)).not.toContainText(`travaux prévus le ${affiche(decale(dimanche, 1))}`);
  await expect(lignes(d).nth(1)).toContainText(affiche(decale(dimanche, 7)));
  await expect(lignes(d).nth(1)).toContainText(`travaux prévus le ${affiche(decale(dimanche, 6))}`);
  await d.locator("#eam-plan-non-working").selectOption("after");
  await expect(lignes(d).nth(1)).toContainText(`travaux prévus le ${affiche(decale(dimanche, 8))}`);
  await d.getByRole("button", { name: "Enregistrer et programmer" }).click();
  await expect(d).toBeHidden();

  obs.etape("ordre créé pour le lundi");
  const code = await codeAttribue(page, nom, /PM-\d+/);
  await page.getByRole("button", { name: `Ouvrir le plan ${code}` }).click();
  const fiche = page.getByTestId("eam-plan-panel");
  await expect(fiche).toContainText("Reculer au jour travaillé suivant");
  const appel = fiche.getByTestId("eam-plan-history").locator("tr").filter({ hasText: /OTM-/ });
  await expect(appel).toHaveCount(1);
  await expect(appel).toContainText(affiche(dimanche));
  await expect(appel).toContainText(`travaux prévus le ${affiche(decale(dimanche, 1))}`);
  await page.screenshot({ path: testInfo.outputPath("plan.png"), fullPage: false });

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
