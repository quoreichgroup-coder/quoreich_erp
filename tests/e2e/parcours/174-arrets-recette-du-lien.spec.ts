import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { chercherEquipement } from "./maintenance-outils";
import { choisir, enregistrer, motifs, siteEtPoste } from "../sur-site/arrets-outils";

/*
 * Recette du lien Arrêts ↔ Maintenance, étapes que le parcours 173 ne joue pas : machine non classée (avis proposé), classe C
 * (aucun avis), reprise annulée, heures corrigées, panne qui dure après la reprise, puis MTTR et MTBF recalculés à la main.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const S = `R${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
const BANDE = `Convoyeur à bande ${S}`, POMPE = `Pompe de relevage ${S}`;
const DEPART = Date.now();
const ilYA = (minutes: number) => new Date(DEPART - minutes * 60_000).toISOString().slice(0, 16);

/** Lignes de la base, telles que les écrans les reçoivent. */
type Champs = Record<string, unknown>;

async function machine(page: Page, nom: string, classeC = false) {
  const d = page.getByRole("dialog");
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  await d.getByLabel("Désignation").fill(nom);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await enregistrer(page);
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, nom);
  const ligne = page.locator("tr").filter({ hasText: nom });
  await ligne.getByRole("button", { name: "Décrire" }).click();
  await enregistrer(page);
  if (!classeC) return;
  await ligne.getByRole("button", { name: "Fiche" }).click();
  await page.locator("#eam-sheet-criticality").getByRole("button", { name: "Évaluer la criticité" }).click();
  const evaluation = page.getByRole("dialog").last();
  for (const champ of await evaluation.locator("select[id^='eam-assess-']").all()) await champ.selectOption("low");
  await evaluation.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator("#eam-sheet-criticality")).toContainText("C · Faible");
}

async function point(page: Page, code: string, nom: string) {
  const d = page.getByRole("dialog");
  await page.getByRole("button", { name: "Ajouter un point d'arrêt" }).click();
  await d.getByLabel("Code", { exact: true }).fill(code);
  await d.getByLabel("Libellé").fill(nom);
  await choisir(page, "Ligne", `L${S}`);
  await choisir(page, "Poste de production", `W${S}`);
  await d.getByLabel("Valable du").fill("2026-01-01");
  const equipement = d.getByLabel("Équipement (facultatif)");
  await equipement.fill(nom);
  const proposition = page.locator("datalist option", { hasText: nom });
  await expect(proposition).toBeAttached();
  await equipement.fill(await proposition.getAttribute("value") ?? "");
  await enregistrer(page);
}

test("recette : machine non classée, classe C, reprise annulée, MTTR et MTBF", async ({ page }) => {
  test.setTimeout(480_000);
  const obs = surveiller(page);
  const d = page.getByRole("dialog");
  const registre = page.getByRole("table", { name: "Registre des arrêts" }).locator("tbody tr");
  const declarer = async (code: string, debut: number, fin?: number) => {
    await page.goto("/downtime/transactions");
    await page.getByRole("button", { name: "Déclarer un arrêt" }).click();
    await choisir(page, "Point d'arrêt", code);
    await d.getByLabel("Début de l'arrêt").fill(ilYA(debut));
    if (fin) await d.getByLabel("Reprise", { exact: true }).fill(ilYA(fin));
    await choisir(page, "Motif", "PANNE-MECA");
  };
  const reprendre = async (minutes: number) => {
    await d.getByLabel("Heure de reprise").fill(ilYA(minutes));
    await d.getByRole("button", { name: "Enregistrer la reprise" }).click();
    await expect(d.getByRole("button", { name: "Enregistrer la reprise" })).toBeHidden();
  };
  const avecMotif = async (bouton: string, motif: string) => {
    await d.getByRole("button", { name: bouton, exact: true }).click();
    const fenetre = page.getByRole("dialog").last();
    await fenetre.getByLabel("Motif", { exact: true }).fill(motif);
    await fenetre.getByRole("button", { name: bouton, exact: true }).click();
  };
  const ongletAvis = () => d.getByRole("tab", { name: /Avis/ }).click();

  obs.etape("deux machines : une non classée, une de classe C");
  await siteEtPoste(page, S);
  await machine(page, BANDE);
  await machine(page, POMPE, true);
  await page.goto("/downtime/master-data");
  await page.getByRole("button", { name: "Ajouter une ligne" }).click();
  await d.getByLabel("Code", { exact: true }).fill(`L${S}`);
  await d.getByLabel("Libellé").fill("Manutention du minerai");
  await choisir(page, "Site", `Site ${S}`);
  await enregistrer(page);
  await page.getByRole("tab", { name: "Points d'arrêt" }).click();
  await point(page, `B${S}`, BANDE);
  await point(page, `C${S}`, POMPE);
  await motifs(page);

  obs.etape("machine non classée : rien ne part seul, l'écran propose l'avis");
  await declarer(`B${S}`, 300);
  await expect(d.getByText(/non classée/)).toBeVisible();
  await expect(d.getByText(/un avis part seul/)).toHaveCount(0);
  await enregistrer(page);
  await choisir(page, "Filtrer par point", `B${S}`);
  await expect(registre).toHaveCount(1);
  await expect(registre.first()).not.toContainText("AVM-");
  await registre.first().getByRole("button").first().click();
  const proposition = d.getByRole("note").filter({ hasText: "Panne sans avis" });
  await proposition.getByRole("button", { name: "Prévenir la Maintenance" }).click();
  await expect(proposition).toHaveCount(0);
  await ongletAvis();
  await expect(d.getByRole("link", { name: /AVM-/ })).toBeVisible();
  await expect(d.getByRole("link", { name: /OT/ })).toHaveCount(0);
  await expect(d.getByText("panne toujours ouverte")).toBeVisible();

  obs.etape("reprise saisie par erreur : l'arrêt et la panne se rouvrent, puis la bonne heure");
  await reprendre(240);
  await ongletAvis();
  await expect(d.getByText(/panne terminée le/)).toBeVisible();
  await avecMotif("Annuler la reprise", "Le convoyeur s'est arrêté de nouveau aussitôt");
  await expect(d.getByLabel("Heure de reprise")).toBeVisible();
  await expect(d.getByText("panne toujours ouverte")).toBeVisible();
  await reprendre(60);

  obs.etape("heures corrigées : la panne suit, de 4 h à 3 h");
  await d.getByRole("button", { name: "Corriger les heures" }).click();
  const correction = page.getByRole("dialog").last();
  await correction.getByLabel("Reprise", { exact: true }).fill(ilYA(120));
  await correction.getByLabel(/Motif/).fill("Heure lue sur le relevé du poste");
  await correction.getByRole("button", { name: "Enregistrer la correction" }).click();
  await ongletAvis();
  await expect(d.getByText(/panne terminée le/)).toContainText(ilYA(120).slice(11));
  await page.screenshot({ path: test.info().outputPath("panne-corrigee.png") });

  obs.etape("seconde panne déjà finie, Maintenance prévenue dès la déclaration");
  await declarer(`B${S}`, 50, 20);
  await d.getByRole("checkbox", { name: "C'est une panne : prévenir la Maintenance maintenant" }).check();
  await enregistrer(page);
  await choisir(page, "Filtrer par point", `B${S}`);
  await expect(registre).toHaveCount(2);
  await expect(registre.filter({ hasText: "AVM-" })).toHaveCount(2);

  obs.etape("classe C : aucun avis, aucune relance");
  await declarer(`C${S}`, 40, 10);
  await expect(d.getByText(/classe C \(faible\)/)).toBeVisible();
  await enregistrer(page);
  await choisir(page, "Filtrer par point", `C${S}`);
  await expect(registre).toHaveCount(1);
  await expect(registre.first()).not.toContainText("AVM-");
  await registre.first().getByRole("button").first().click();
  await expect(d.getByRole("tab", { name: /Avis/ })).toBeVisible();
  await expect(d.getByRole("note")).toHaveCount(0);

  obs.etape("contrôle : la machine non classée est nommée, aucun autre écart");
  await page.goto("/downtime/control?tab=gaps");
  await expect(page.getByText("Ce que l'arrêt et son avis ne disent pas de la même façon", { exact: false })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: `C${S}` })).toHaveCount(0);

  obs.etape("rapports : MTTR de la machine, puis MTTR et MTBF de la société sur les totaux");
  const jour = (recul: number) => new Date(DEPART - recul * 86_400_000).toISOString().slice(0, 10);
  const lecture = (action: string) => page.waitForResponse(async (r) => r.url().includes("maintenance") && (r.request().postData() ?? r.url()).includes(action) && r.ok());
  const [indicateurs, fiabilite] = await Promise.all([lecture("read_kpis"), lecture("read_reliability\""),
    page.goto(`/maintenance/reporting?tab=reliability&from=${jour(2)}&to=${jour(0)}`)]);
  const corps = (x: unknown): Champs => { const o = x as Champs; return (o.data && typeof o.data === "object" ? o.data : o) as Champs; };
  const k = corps(await indicateurs.json()), machines = corps(await fiabilite.json()).equipment as Champs[];
  const bande = machines.find((m) => m.equipment_name === BANDE)!;
  expect([Number(bande.failures), Number(bande.repair_hours), Number(bande.mttr_hours)]).toEqual([2, 3.5, 1.75]);
  expect(Number(machines.find((m) => m.equipment_name === POMPE)!.failures)).toBe(0);
  const total = (champ: string, lignes = machines) => lignes.reduce((s, m) => s + Number(m[champ] ?? 0), 0);
  const mesurees = machines.filter((m) => m.mtbf_hours != null);
  expect(Number(k.mttr_hours)).toBeCloseTo(total("repair_hours") / total("repaired"), 1);
  expect(Number(k.mtbf_hours)).toBeCloseTo((total("operating_hours", mesurees) - total("operating_downtime_hours", mesurees)) / total("failures", mesurees), 1);
  const recherche = page.getByRole("tabpanel", { name: "Fiabilité" }).getByLabel("Rechercher dans le tableau");
  if (await recherche.isVisible()) await recherche.fill(BANDE);
  const ligne = page.getByRole("table", { name: "Fiabilité par équipement" }).getByRole("row").filter({ hasText: BANDE });
  await expect(ligne).toContainText(/1,75\s*h/);
  await ligne.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("mttr.png") });
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
