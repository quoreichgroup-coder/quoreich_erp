import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement, vuePlanning, voirPeriode, chercherOrdreOuvert } from "./maintenance-outils";

/*
 * Maintenance V268 (module « en développement ») : référence de planning figée, ordre replanifié avec un motif, puis
 * comparaison (écart de +3 jours sur l'ordre, ordre ajouté après la référence).
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]").filter({ hasText: text });
const jour = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

/** Trimestre des ordres du parcours (J+60 à J+65) et le suivant : un ordre à cheval sur deux trimestres reste visible. */
const voirTrimestre = (page: Page) => voirPeriode(page, jour(60), "Trimestre", true);
const joursAffiches = async (page: Page) => {
  const [du, au] = (await page.getByTestId("eam-planning-window").innerText()).split(" → ").map((d) => Date.parse(d.split("/").reverse().join("-")));
  return Math.round((au - du) / 864e5) + 1;
};

test("maintenance : référence de planning et écarts", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const equipement = `Compresseur à vis ${RUN}`, objet = `Révision compresseur ${RUN}`, ajout = `Fuite d'air ${RUN}`;
  const motif = `Atelier occupé ${RUN}`, reference = `Planning du mois ${RUN}`;

  obs.etape("équipement et motif de report");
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
  await page.goto("/maintenance/settings");
  await page.getByLabel("Type", { exact: true }).selectOption("postponement_reason");
  await page.getByLabel("Code", { exact: true }).fill(`RR${RUN}`.slice(0, 30));
  await page.getByLabel("Libellé", { exact: true }).fill(motif);
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await expect(toast(page, "Référence ajoutée")).toHaveCount(1);

  const creerOrdre = async (titre: string) => {
    await page.goto("/maintenance/transactions");
    await page.getByRole("button", { name: "Déclarer une anomalie" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Équipement *").selectOption({ label: await f.getByLabel("Équipement *").locator("option", { hasText: equipement }).innerText() });
    await f.getByLabel("Objet *").fill(titre);
    await f.getByRole("button", { name: "Déclarer" }).click();
    await expect(f).toBeHidden();
    await page.locator("tr").filter({ hasText: titre }).getByRole("button", { name: "Créer l'ordre" }).click();
    await expect(page.locator("tr").filter({ hasText: titre })).toContainText(/OTM-\d{4}-\d{4}/);
    return (await page.locator("tr").filter({ hasText: titre }).innerText()).match(/OTM-\d{4}-\d{4}/)![0];
  };
  const planifier = async (titre: string, debut: string, avecMotif: boolean) => {
    await page.goto("/maintenance/transactions?tab=planning&view=orders");
    await voirPeriode(page, jour(60), "Trimestre");
    await chercherOrdreOuvert(page, titre);
    await page.getByRole("tabpanel", { name: "Planification" }).locator("tr").filter({ hasText: titre }).getByRole("button", { name: "Planifier" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Début").fill(debut);
    await f.getByLabel("Fin").fill(debut);
    if (avecMotif) await f.getByLabel("Motif de report *").selectOption({ label: motif });
    await f.getByRole("button", { name: "Enregistrer" }).click();
    await expect(f).toBeHidden();
    await expect(toast(page, "Ordre planifié").last()).toBeVisible();
  };

  obs.etape("ordre planifié puis planning figé");
  const numero = await creerOrdre(objet);
  await planifier(objet, jour(60), false);
  const panneau = page.getByRole("tabpanel", { name: "Planification" });
  await vuePlanning(page, "Références de planning");
  await panneau.getByRole("button", { name: "Figer le planning" }).click();
  d = page.getByRole("dialog");
  await d.getByLabel("Nom *").fill(reference);
  await d.getByLabel("Du *").fill(jour(59));
  await d.getByLabel("Au *").fill(jour(66));
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Planning figé")).toBeVisible();

  obs.etape("replanification motivée en glissant la barre du Gantt de 3 jours");
  await page.goto("/maintenance/transactions?tab=planning");
  await voirTrimestre(page);
  // Les lignes changent de place à l'arrivée de la nouvelle période : on glisse la barre une fois la lecture finie.
  await expect(page.getByRole("button", { name: "Actualiser" })).toBeEnabled();
  const barre = page.getByTestId("eam-gantt").getByRole("button", { name: new RegExp(`^${numero} `) });
  // Au centre de la partie visible de la frise, à droite du tableau figé.
  await barre.evaluate((e) => e.scrollIntoView({ block: "center", inline: "center" }));
  await expect(barre).toBeVisible();
  const piste = (await barre.locator("..").boundingBox())!, b = (await barre.boundingBox())!;
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (piste.width * 3) / (await joursAffiches(page)), y, { steps: 6 });
  await page.mouse.up();
  d = page.getByRole("dialog", { name: `Planifier ${numero}` });
  await expect(d.getByLabel("Début")).toHaveValue(jour(63));
  await expect(d.getByLabel("Fin")).toHaveValue(jour(63));
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await d.getByLabel("Motif de report *").selectOption({ label: motif });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(toast(page, "Ordre planifié").last()).toBeVisible();
  await expect(barre).toHaveAccessibleName(new RegExp(`${jour(63).split("-").reverse().join("/")} → `));

  obs.etape("Gantt au clavier : flèche gauche propose la veille, abandon");
  await barre.focus();
  await page.keyboard.press("ArrowLeft");
  d = page.getByRole("dialog", { name: `Planifier ${numero}` });
  await expect(d.getByLabel("Début")).toHaveValue(jour(62));
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();

  obs.etape("ordre ajouté");
  const numeroAjout = await creerOrdre(ajout);
  await planifier(ajout, jour(65), false);

  obs.etape("comparaison à la référence");
  await vuePlanning(page, "Références de planning");
  await panneau.locator("tr").filter({ hasText: reference }).getByRole("button", { name: "Comparer" }).click();
  d = page.getByRole("dialog");
  await expect(d.getByTestId("eam-baseline-items").locator("tr").filter({ hasText: numero })).toContainText("+3 j");
  await expect(d.getByRole("columnheader", { name: "Heures réelles" })).toBeVisible();
  await expect(d.getByTestId("eam-baseline-added")).toContainText(numeroAjout);

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
