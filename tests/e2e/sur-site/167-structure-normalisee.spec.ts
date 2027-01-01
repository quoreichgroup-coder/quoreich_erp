import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * V750 sur site : un site fictif complet dans chacun des trois modèles (Industrie, Simple, Personnalisé), le numéro proposé
 * d'après le type de machine, puis un ancien code libre rattaché sans changer. Les structures créées ne sont pas par défaut :
 * les autres parcours gardent leurs codes libres.
 */
const S = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-3).padStart(3, "0");

async function modele(page: Page, nom: RegExp, code: string, avant?: () => Promise<void>) {
  await page.goto("/settings?tab=numbering");
  await page.getByRole("button", { name: "Nouvelle structure" }).click();
  const d = page.getByTestId("structure-editor");
  await d.getByRole("radio", { name: nom }).check();
  await d.getByLabel("Code", { exact: true }).fill(code);
  await avant?.();
  const parDefaut = d.getByLabel("Structure par défaut");
  if (await parDefaut.isChecked()) await parDefaut.uncheck();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.getByTestId("code-structure-row").filter({ hasText: code })).toBeVisible();
}

async function poste(page: Page, structure: string | null, code: string, nom: string, parent?: string, type?: string) {
  await page.getByRole("button", { name: "Nouvel emplacement" }).click();
  const f = page.getByRole("dialog"), choix = f.getByLabel("Structure de codification");
  if (structure) await choix.selectOption({ label: await choix.locator("option", { hasText: structure }).innerText() });
  if (parent) {
    const p = f.getByLabel("Emplacement parent");
    await p.selectOption({ label: await p.locator("option", { hasText: `${parent} —` }).innerText() });
  }
  if (type) { await f.getByLabel("Type de machine").selectOption(type); await expect(f.getByLabel("Code *")).toHaveValue(code); }
  else await f.getByLabel("Code *").fill(code);
  await f.getByLabel("Nom *").fill(nom);
  await f.getByRole("button", { name: "Enregistrer" }).click();
  await expect(f).toBeHidden();
}

test("trois modèles de structure, un site complet dans chacun, et un ancien code rattaché", async ({ page }) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const ind = `I${S}`, sim = `P${S}`, per = `L${S}`, k = `K${S.slice(1)}`, b = `B${S.slice(1)}`, libre = `Z${S.slice(1)}`;

  obs.etape("un ancien emplacement à code libre");
  await page.goto("/maintenance/master-data?tab=locations");
  await poste(page, null, libre, `Atelier ${RUN}`);

  obs.etape("modèle Industrie : cinq niveaux");
  await modele(page, /^Industrie/, ind);
  await page.goto("/maintenance/master-data?tab=locations");
  await poste(page, ind, k, "Site de Kossodo");
  await poste(page, ind, `${k}-USN`, "Usine");
  await poste(page, ind, `${k}-USN-BRO`, "Broyage");
  await poste(page, ind, `${k}-USN-BRO-PRI`, "Concassage primaire");
  await poste(page, ind, `${k}-USN-BRO-PRI-CR001`, "Concasseur à mâchoires", `${k}-USN-BRO-PRI`, "CR");
  await poste(page, ind, `${k}-USN-BRO-PRI-CR002`, "Concasseur de secours", `${k}-USN-BRO-PRI`, "CR");
  const position = page.getByRole("row").filter({ hasText: `${k}-USN-BRO-PRI-CR002` });
  await expect(position.getByTestId("location-structure")).toContainText(`${ind} · Position`);

  obs.etape("pose hors d'une position : l'écran prévient");
  await page.getByRole("link", { name: `${k}-USN-BRO`, exact: true }).click();
  await page.getByTestId("eam-location-sheet").getByRole("button", { name: "Installer un équipement" }).click();
  await expect(page.getByTestId("eam-place-notice")).toContainText("niveau « Zone », pas une position");

  obs.etape("modèle Simple : trois niveaux");
  await modele(page, /^Simple/, sim);
  await page.goto("/maintenance/master-data?tab=locations");
  await poste(page, sim, b, "Atelier de Bobo");
  await poste(page, sim, `${b}-MEC`, "Mécanique");
  await poste(page, sim, `${b}-MEC-PU001`, "Pompe de lavage", `${b}-MEC`, "PU");

  obs.etape("modèle Personnalisé : niveaux sans séparateur, comme un indicateur SAP");
  await modele(page, /^Personnalisé/, per, async () => {
    const d = page.getByTestId("structure-editor");
    await d.getByRole("button", { name: "Ajouter un niveau" }).click();
    const n2 = d.getByRole("group", { name: "Niveau 2", exact: true });
    await n2.getByLabel("Nom").fill("Poste");
    await n2.getByLabel("Rôle").selectOption("position");
    await n2.getByLabel("Contenu").selectOption("N");
    await n2.getByLabel("Longueur").fill("2");
    await n2.getByLabel("Séparateur avant").selectOption("");
    await expect(d.getByLabel("Masque")).toHaveValue("XXXNN");
    // Le masque saisi déduit un seul bloc : la saisie niveau par niveau garde les deux.
    await expect(d.getByTestId("structure-level")).toHaveCount(2);
  });

  obs.etape("l'ancien code rejoint la structure sans changer");
  await page.goto("/maintenance/master-data?tab=locations");
  await page.getByRole("button", { name: "Rattacher à une structure" }).click();
  const p = page.getByTestId("eam-attach-locations"), choix = p.getByLabel("Structure de codification");
  await choix.selectOption({ label: await choix.locator("option", { hasText: per }).innerText() });
  for (const c of await p.getByRole("checkbox").all()) if (!(await c.locator("xpath=ancestor::label").innerText()).startsWith(libre)) await c.uncheck();
  await p.getByRole("button", { name: "Rattacher (1)" }).click();
  await expect(p).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: `Atelier ${RUN}` }).getByTestId("location-structure")).toContainText(`${per} · Site`);
  await poste(page, per, `${libre}01`, "Établi 1", libre);

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
