import { test, expect, type Locator, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller } from "./outils";
import { pageApprobateur } from "./actions";

/*
 * HRP-UI-06 : « Mon espace RH » de bout en bout. Le second membre est rattaché à un salarié (compte libre-service),
 * l'administrateur ouvre un type de congé au libre-service et crédite le solde ; le salarié voit son solde, envoie
 * sa demande depuis son espace ; l'administrateur l'approuve ; le salarié voit la demande approuvée et le solde
 * diminué. Les deux comptes de test portent le même nom : on les choisit par identifiant, lu dans la session.
 * Le bulletin n'est pas dans « Mon espace RH » au MVP (gel HRP-FREEZE-001) : ce parcours ne le cherche pas.
 */
test.skip(!identifiants() || !identifiants("approbateur"), "identifiants des comptes de test absents");

const iso = (d: Date) => d.toISOString().slice(0, 10);
const chercher = (page: Page, texte: string) => page.getByPlaceholder("Rechercher (matricule, nom, type)…").fill(texte);

/** Identifiant de l'utilisateur connecté, lu dans la session supabase-js (nuage et sur site). */
async function utilisateur(page: Page): Promise<string> {
  const id = await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (/-auth-token$/.test(k)) return (JSON.parse(localStorage.getItem(k) ?? "{}") as { user?: { id?: string } }).user?.id ?? null;
    }
    return null;
  });
  expect(id, "session sans utilisateur").toBeTruthy();
  return id!;
}

/** Ligne de rattachement du salarié lié au compte, sinon première ligne ; parcourt les pages de la liste. */
async function ligneDeRattachement(page: Page, compte: string): Promise<Locator> {
  const table = page.getByRole("table", { name: "Liaisons des comptes salariés" });
  await expect(table.getByRole("row").nth(1)).toBeVisible();
  const premiere = table.getByRole("row").nth(1);
  const premiereTexte = await premiere.locator("td").first().innerText();
  for (;;) {
    const lignes = table.getByRole("row");
    for (let i = 1; i < await lignes.count(); i++) {
      const choix = lignes.nth(i).getByRole("combobox").first();
      if ((await choix.inputValue()) === compte) return lignes.nth(i);
    }
    const suivante = page.getByRole("button", { name: "Page suivante" });
    if (!(await suivante.isVisible()) || await suivante.isDisabled()) break;
    await suivante.click();
  }
  // Aucun salarié lié : on revient au premier (un compte n'est lié qu'à un salarié par société).
  await chercher(page, premiereTexte.split(" · ")[0]);
  return table.getByRole("row").nth(1);
}

test("RH : Mon espace RH — solde, demande du salarié, approbation, solde diminué", async ({ page, browser, baseURL }, testInfo) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const code = `ls-${RUN.toLowerCase()}`;
  const libelle = `Libre-service E2E ${RUN}`;
  const lundi = new Date(); lundi.setUTCDate(lundi.getUTCDate() + ((8 - lundi.getUTCDay()) % 7 || 7) + 7 * (2001 + Math.floor(Date.now() / 1000) % 2000));
  const mardi = new Date(lundi); mardi.setUTCDate(lundi.getUTCDate() + 1);
  if (mardi.getUTCMonth() !== lundi.getUTCMonth()) { lundi.setUTCDate(lundi.getUTCDate() + 7); mardi.setUTCDate(mardi.getUTCDate() + 7); }

  const { ctx, page: salarie } = await pageApprobateur(browser, baseURL);
  try {
    await page.goto("/hr/time");
    const admin = await utilisateur(page);
    await salarie.goto("/hr/me");
    const compte = await utilisateur(salarie);

    obs.etape("rattachement du second membre à un salarié");
    await page.getByRole("tab", { name: "Comptes libre-service" }).click();
    const ligne = await ligneDeRattachement(page, compte);
    const matricule = (await ligne.locator("td").first().innerText()).split(" · ")[0].trim();
    await ligne.getByRole("combobox").nth(0).selectOption(compte);
    await ligne.getByRole("combobox").nth(1).selectOption(admin);
    await ligne.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.locator("[data-sonner-toast]").last()).toBeVisible();

    obs.etape("type de congé ouvert au libre-service, solde crédité");
    await page.getByRole("tab", { name: "Types et paramétrage" }).click();
    await page.getByLabel("Code du type").fill(code);
    await page.getByLabel("Libellé du type").fill(libelle);
    await page.getByLabel("Nature").selectOption("leave");
    await page.getByLabel("Suivre un solde").check();
    await page.getByLabel("Ouvert au libre-service (le salarié le demande)").check();
    await page.getByRole("button", { name: "Ajouter le type" }).click();
    await chercher(page, libelle);
    await expect(page.getByRole("table", { name: "Types de temps et absences" }).getByRole("row").filter({ hasText: libelle })).toHaveCount(1);
    await page.getByRole("tab", { name: "Soldes de congés" }).click();
    const options = await page.getByLabel("Salarié (ajustement)").locator("option")
      .evaluateAll((os) => os.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? "" })));
    const cible = options.find((o) => o.v && o.t.startsWith(`${matricule} · `));
    expect(cible, `salarié ${matricule} absent de l'ajustement`).toBeTruthy();
    await page.getByLabel("Salarié (ajustement)").selectOption(cible!.v);
    await page.getByLabel("Type à solde").selectOption({ label: libelle });
    await page.getByLabel("Quantité (+ ou −)").fill("5");
    await page.getByLabel("Motif de l’ajustement").fill("Solde libre-service E2E");
    await page.getByRole("button", { name: "Ajuster le solde" }).click();
    await chercher(page, `${matricule} ${libelle}`);
    await expect(page.getByRole("table", { name: "Soldes de congés" }).getByRole("row").filter({ hasText: libelle })).toContainText("5");

    obs.etape("le salarié voit son solde et envoie sa demande");
    await salarie.reload();
    await expect(salarie.getByRole("heading", { name: new RegExp(matricule) })).toBeVisible();
    const pastille = salarie.locator("div.rounded.border").filter({ hasText: libelle });
    await expect(pastille).toContainText("5");
    await salarie.getByLabel("Type", { exact: true }).selectOption({ label: libelle });
    await salarie.getByLabel("Du", { exact: true }).fill(iso(lundi));
    await salarie.getByLabel("Au", { exact: true }).fill(iso(mardi));
    await salarie.getByLabel("Motif", { exact: true }).fill("Congé libre-service E2E");
    await salarie.getByRole("button", { name: "Envoyer la demande" }).click();
    const mienne = salarie.getByRole("table", { name: "Mes demandes de temps et absences" }).getByRole("row").filter({ hasText: libelle });
    await expect(mienne).toContainText("En attente");

    obs.etape("approbation par le gestionnaire");
    await page.getByRole("tab", { name: "Demandes" }).click();
    await chercher(page, libelle);
    const demande = page.getByRole("table", { name: "Demandes de temps et absences" }).getByRole("row").filter({ hasText: libelle });
    await demande.getByRole("button", { name: "Approuver" }).click();
    await expect(demande).toContainText("Approuvée");

    obs.etape("le salarié voit la demande approuvée et son solde diminué");
    await salarie.reload();
    await expect(mienne).toContainText("Approuvée");
    await expect(pastille, "5 acquis − 2 jours ouvrés").toContainText("3");
  } finally {
    await ctx.close();
  }

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
