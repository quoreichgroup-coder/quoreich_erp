import { test, expect, type Locator, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { pageApprobateur } from "./actions";

/*
 * Temps et absences (V152–V153) par les écrans : type de congé à solde, solde ajusté, demande décomptée en jours
 * ouvrés, approuvée par une autre personne, solde diminué. Une semaine propre à chaque passage. S'appuie sur un
 * salarié du parcours 95. Le paiement des salaires (V154) termine le parcours 95, qui paie son propre cycle.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Les listes du temps sont paginées par 15 (HRP-UI-02) : on cherche la ligne au lieu de supposer la première page. */
const chercher = (page: Page, texte: string) => page.getByPlaceholder("Rechercher (matricule, nom, type)…").fill(texte);

/** Choisit la première option dont le libellé correspond, sinon la première option non vide. */
async function choisir(select: Locator, motif?: RegExp) {
  const options = await select.locator("option").evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? "" })));
  const o = options.find((x) => x.v && motif?.test(x.t)) ?? options.find((x) => x.v);
  expect(o, `aucune option pour ${await select.getAttribute("aria-label")}`).toBeTruthy();
  await select.selectOption(o!.v);
  return o!.t;
}

test("RH : congé à solde décompté en jours ouvrés, approuvé par un tiers, solde diminué", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(180_000);
  const obs = surveiller(page);
  const code = `cp-${RUN.toLowerCase()}`;
  const libelle = `Congé E2E ${RUN}`;
  // Une semaine propre à chaque exécution : deux demandes du même salarié ne peuvent pas se chevaucher.
  const lundi = new Date(); lundi.setUTCDate(lundi.getUTCDate() + ((8 - lundi.getUTCDay()) % 7 || 7) + 7 * (1 + Math.floor(Date.now() / 1000) % 2000));
  const mardi = new Date(lundi); mardi.setUTCDate(lundi.getUTCDate() + 1);
  if (mardi.getUTCMonth() !== lundi.getUTCMonth()) { lundi.setUTCDate(lundi.getUTCDate() + 7); mardi.setUTCDate(mardi.getUTCDate() + 7); }

  obs.etape("type de congé à solde, approuvé par une autre personne");
  await page.goto("/hr/time");
  await page.getByRole("tab", { name: "Types et paramétrage" }).click();
  await page.getByLabel("Code du type").fill(code);
  await page.getByLabel("Libellé du type").fill(libelle);
  await page.getByLabel("Nature").selectOption("leave");
  await page.getByLabel("Suivre un solde").check();
  await expect(page.getByLabel("Approbation par une autre personne")).toBeChecked();
  await page.getByRole("button", { name: "Ajouter le type" }).click();
  await chercher(page, libelle);
  await expect(page.getByRole("table", { name: "Types de temps et absences" }).getByRole("row").filter({ hasText: libelle })).toHaveCount(1);

  obs.etape("solde ajusté de 5 jours");
  // The adjustment list also shows employees who have left (a balance can still be corrected after an exit);
  // the request list shows active employees only. Pick an employee that is in both lists.
  await page.getByRole("tab", { name: "Demandes" }).click();
  const actifs = await page.getByLabel("Salarié", { exact: true }).locator("option")
    .evaluateAll((os) => os.map((o) => ((o as HTMLOptionElement).value ? o.textContent ?? "" : "")).filter(Boolean));
  const cible = actifs.find((t) => /Awa Paie/.test(t)) ?? actifs[0];
  expect(cible, "aucun salarié actif pour la demande de congé").toBeTruthy();
  await page.getByRole("tab", { name: "Soldes de congés" }).click();
  const salarie = await choisir(page.getByLabel("Salarié (ajustement)"), new RegExp(`^${cible!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  const nom = salarie.split(" · ")[1];
  await page.getByLabel("Type à solde").selectOption({ label: libelle });
  await page.getByLabel("Quantité (+ ou −)").fill("5");
  await page.getByLabel("Motif de l’ajustement").fill("Reprise du solde E2E");
  await page.getByRole("button", { name: "Ajuster le solde" }).click();
  const matricule = salarie.split(" · ")[0];
  await chercher(page, `${matricule} ${libelle}`);
  const solde = page.getByRole("table", { name: "Soldes de congés" }).getByRole("row").filter({ hasText: nom }).filter({ hasText: libelle });
  await expect(solde).toContainText("5");

  obs.etape("demande de deux jours ouvrés");
  await page.getByRole("tab", { name: "Demandes" }).click();
  await page.getByLabel("Salarié", { exact: true }).selectOption({ label: salarie });
  await page.getByLabel("Type", { exact: true }).selectOption({ label: `${libelle} (Congé)` });
  await page.getByLabel("Du", { exact: true }).fill(iso(lundi));
  await page.getByLabel("Au", { exact: true }).fill(iso(mardi));
  await page.getByLabel("Motif", { exact: true }).fill("Congé E2E");
  await page.getByRole("button", { name: "Enregistrer la demande" }).click();
  await chercher(page, libelle);
  const demande = page.getByRole("table", { name: "Demandes de temps et absences" }).getByRole("row").filter({ hasText: libelle });
  await expect(demande).toContainText("En attente");
  await expect(demande).toContainText("2");

  obs.etape("approbation par le second membre");
  {
    const { ctx, page: pa } = await pageApprobateur(browser, baseURL);
    await pa.goto("/hr/time");
    await chercher(pa, libelle);
    const d = pa.getByRole("table", { name: "Demandes de temps et absences" }).getByRole("row").filter({ hasText: libelle });
    await d.getByRole("button", { name: "Approuver" }).click();
    await expect(d).toContainText("Approuvée");
    await ctx.close();
  }
  await page.reload();
  await page.getByRole("tab", { name: "Soldes de congés" }).click();
  await chercher(page, `${matricule} ${libelle}`);
  await expect(solde, "5 acquis − 2 pris").toContainText("3");

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
