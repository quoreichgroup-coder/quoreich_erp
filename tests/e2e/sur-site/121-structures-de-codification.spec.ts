import { test, expect } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * CODIF-2 (V341) sur site : une structure de codification (masque N/A/X + niveaux, comme un indicateur de structure
 * SAP) est créée dans Paramètres ; les postes techniques créés avec elle suivent le masque, leur poste supérieur est
 * déduit du code, un code hors masque est refusé à l'écran ; un équipement créé sans code reçoit un numéro EQ-.
 */
test("structures de codification : postes techniques guidés et équipement numéroté", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  // Code de structure et site propres à l'exécution (le masque est figé une fois utilisé).
  const suffixe = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-4).padStart(4, "0");
  const structure = `S${suffixe}`;
  const site = `${suffixe}`;

  obs.etape("structure : modèle personnalisé, masque saisi, niveaux déduits");
  await page.goto("/settings?tab=numbering");
  await page.getByRole("button", { name: "Nouvelle structure" }).click();
  const d = page.getByRole("dialog");
  await d.getByRole("radio", { name: /^Personnalisé/ }).check();
  await d.getByLabel("Code", { exact: true }).fill(structure);
  await d.getByLabel("Libellé", { exact: true }).fill(`Sites ${RUN}`);
  await d.getByLabel("Masque").fill("XXXX-XXX-NN");
  await expect(d.getByTestId("structure-level")).toHaveCount(3);
  for (const [n, nom, role] of [["1", "Site", "site"], ["2", "Zone", "area"], ["3", "Poste", "position"]]) {
    const niveau = d.getByRole("group", { name: `Niveau ${n}`, exact: true });
    await niveau.getByLabel("Nom").fill(nom);
    await niveau.getByLabel("Rôle").selectOption(role);
  }
  // Les autres parcours créent des codes libres dans cette société : pas de structure par défaut ici.
  await d.getByLabel("Structure par défaut").uncheck();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  await expect(page.getByTestId("code-structure-row").filter({ hasText: structure })).toContainText("Site (4) › Zone (8) › Poste (11)");

  obs.etape("postes techniques : supérieur déduit du code, code hors masque refusé");
  await page.goto("/maintenance/master-data?tab=locations");
  const creer = async (code: string, nom: string) => {
    await page.getByRole("button", { name: "Nouvel emplacement" }).click();
    const f = page.getByRole("dialog");
    await f.getByLabel("Structure de codification").selectOption({ label: await f.getByLabel("Structure de codification")
      .locator("option", { hasText: structure }).innerText() });
    await f.getByLabel("Code *").fill(code);
    await f.getByLabel("Nom *").fill(nom);
    return f;
  };
  let f = await creer(site, `Site ${RUN}`);
  await f.getByRole("button", { name: "Enregistrer" }).click();
  await expect(f).toBeHidden();

  f = await creer(`${site}-US`, "Hors masque");
  await expect(f.getByRole("alert")).toContainText("masque XXXX-XXX-NN");
  await expect(f.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await f.getByLabel("Code *").fill(`${site}-USN`);
  await expect(f.getByLabel("Emplacement parent")).toHaveValue(/.+/);
  // Le parent reste modifiable à la création : en choisir un autre propose le code suivant sous lui.
  await expect(f.getByLabel("Emplacement parent").locator("option:checked")).toContainText(site);
  await f.getByLabel("Nom *").fill(`Usine ${RUN}`);
  await f.getByRole("button", { name: "Enregistrer" }).click();
  await expect(f).toBeHidden();
  const zone = page.getByRole("row").filter({ hasText: `${site}-USN` });
  await expect(zone).toContainText(site);
  await expect(zone.getByTestId("location-structure")).toContainText(structure);

  obs.etape("équipement créé sans code : numéro du registre");
  const equipement = `Pompe ${RUN}`;
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  const e = page.getByRole("dialog");
  await e.getByLabel("Désignation").fill(equipement);
  await e.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await e.getByRole("button", { name: "Enregistrer" }).click();
  await expect(e).toBeHidden();
  await page.getByRole("searchbox", { name: "Rechercher un équipement" }).fill(equipement);
  await expect(page.getByRole("row").filter({ hasText: equipement }).first()).toContainText(/EQ-\d{6}/);

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
