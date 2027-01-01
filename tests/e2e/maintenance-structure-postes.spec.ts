import { ALL_PERMISSIONS, test, expect, type Page } from "./fixtures/test";
import { seedMaintenance } from "./fixtures/maintenance";

/* V790 : structure normalisée des postes techniques, du modèle au poste, puis à la pose d'une machine. */
const debordement = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const envoi = (page: Page, action: string) => page.waitForRequest((r) => /rpc\/maintenance/.test(r.url()) && r.postDataJSON()._action === action)
  .then((r) => r.postDataJSON()._data as Record<string, unknown>);

const base = { object_kind: "functional_location", active: true, machine_place_rule: "warn", single_machine: false, machine_types: [{ code: "CR", label: "Concasseur" }, { code: "PU", label: "Pompe" }] };
// SITE, SITE-BRO… du jeu simulé : codes libres, dont quatre suivent cette forme.
const site = { ...base, id: "s1", code: "MINE", label: "Site minier", edit_mask: "XXXX-XXX-AANNN", level_ends: [4, 8, 14], level_names: ["Site", "Zone", "Position"], level_roles: ["site", "area", "position"], is_default: true };

async function structures(page: Page, rows: Record<string, unknown>[], usedBy: string[] = []) {
  await page.route(/\/rest\/v1\/rpc\/my_access/, (r) => r.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "numbering.settings", "maintenance.view", "maintenance.master_data", "maintenance.engineering"] } }));
  const ecrits: Record<string, unknown>[] = [];
  await page.route(/\/rest\/v1\/code_structures/, (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: rows });
    ecrits.push(r.request().postDataJSON());
    return r.fulfill({ json: [{ id: "nouveau" }] });
  });
  await page.route(/\/rest\/v1\/eam_functional_locations/, (r) => r.fulfill({ json: usedBy.map((structure_id) => ({ structure_id })) }));
  return ecrits;
}

for (const largeur of [1440, 390]) test(`trois modèles, niveaux réglables et aperçu à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  await seedMaintenance(page);
  const ecrits = await structures(page, []);
  await page.goto("/settings?tab=numbering");
  await page.getByRole("button", { name: "Nouvelle structure" }).click({ timeout: 30_000 });
  const d = page.getByTestId("structure-editor"), apercu = d.getByTestId("structure-preview");
  await expect(d.getByRole("radio", { name: /^Industrie/ })).toBeChecked();
  await expect(d.getByLabel("Masque")).toHaveValue("XXX-XXX-XXX-XXX-AANNN");
  await expect(apercu.getByRole("listitem")).toHaveCount(5);
  await expect(apercu).toContainText("SIT-USI-ZON-SYS-CR001");
  await expect(d.getByText(/^(structures|settings)[.:]/), "libellé sans traduction").toHaveCount(0);
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `test-results/structure-industrie-${largeur}.png` });

  await d.getByRole("radio", { name: /^Simple/ }).check();
  await expect(d.getByLabel("Masque")).toHaveValue("XXX-XXX-AANNN");
  const zone = d.getByRole("group", { name: "Niveau 2", exact: true });
  await zone.getByLabel("Nom").fill("Secteur");
  await zone.getByLabel("Longueur").fill("4");
  await zone.getByLabel("Séparateur avant").selectOption("/");
  await expect(d.getByLabel("Masque")).toHaveValue("XXX/XXXX-AANNN");
  await expect(apercu).toContainText("SIT/SECT-CR001");

  // Une position au milieu est refusée avant l'envoi, avec sa raison.
  await zone.getByLabel("Rôle").selectOption("position");
  await expect(d.getByRole("alert")).toContainText("La position est le dernier niveau");
  await expect(d.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await zone.getByLabel("Rôle").selectOption("area");
  await d.getByLabel("Machine posée ailleurs que sur une position").selectOption("block");
  await d.getByRole("button", { name: "Retirer le type TR" }).click();
  await page.screenshot({ path: `test-results/structure-regles-${largeur}.png` });
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  expect(ecrits[0]).toMatchObject({ code: "SIMPLE", edit_mask: "XXX/XXXX-AANNN", level_ends: [3, 8, 14], level_names: ["Site", "Secteur", "Position"],
    level_roles: ["site", "area", "position"], machine_place_rule: "block", single_machine: false, is_default: true });
  expect((ecrits[0].machine_types as unknown[]).length).toBe(9);
  expect(await debordement(page)).toBeLessThanOrEqual(0);
});

test("structure utilisée : la forme est figée, les noms et les règles restent modifiables", async ({ page }) => {
  await seedMaintenance(page);
  const ecrits = await structures(page, [{ ...site, edit_mask: "XXXX-XXX-AANNN" }], ["s1"]);
  await page.goto("/settings?tab=numbering");
  await page.getByTestId("code-structure-row").getByRole("button", { name: "Modifier" }).click({ timeout: 30_000 });
  const d = page.getByTestId("structure-editor");
  await expect(d.getByLabel("Masque")).toBeDisabled();
  const zone = d.getByRole("group", { name: "Niveau 2", exact: true });
  await expect(zone.getByLabel("Longueur")).toBeDisabled();
  await expect(d.getByRole("button", { name: "Ajouter un niveau" })).toHaveCount(0);
  await zone.getByLabel("Nom").fill("Atelier");
  await d.getByLabel("Une seule machine par position").check();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  expect(ecrits[0]).toMatchObject({ edit_mask: "XXXX-XXX-AANNN", level_ends: [4, 8, 14], level_names: ["Site", "Atelier", "Position"], single_machine: true });
});

for (const largeur of [1440, 390]) test(`rattacher d'anciens codes et créer une position à ${largeur}px`, async ({ page }) => {
  await page.setViewportSize({ width: largeur, height: 900 });
  const inconnues = await seedMaintenance(page);
  await structures(page, [site]);
  await page.goto("/maintenance/master-data?tab=locations");
  await page.getByRole("button", { name: "Rattacher à une structure" }).click({ timeout: 30_000 });
  const p = page.getByTestId("eam-attach-locations");
  await expect(p.getByRole("heading", { name: "Peuvent entrer dans la structure (5)" })).toBeVisible();
  await p.getByText("Ne conviennent pas (4)").click();
  await expect(p.getByText("SITE-BRO-L1 : le code ne suit pas la forme de la structure")).toBeVisible();
  await page.screenshot({ path: `test-results/rattachement-${largeur}.png` });
  await p.getByLabel(/SITE-MIN/).uncheck();
  const rattache = envoi(page, "attach_locations");
  await p.getByRole("button", { name: "Rattacher (4)" }).click();
  expect(await rattache).toMatchObject({ structure_id: "s1", ids: ["l0", "l1", "l4", "l6"] });
  await expect(p).toBeHidden();

  // Sous une zone, le type de machine propose la position suivante.
  await page.getByRole("button", { name: "Nouvel emplacement" }).click();
  const f = page.getByRole("dialog");
  await f.getByLabel("Emplacement parent").selectOption("l1");
  await f.getByLabel("Type de machine").selectOption("CR");
  await expect(f.getByLabel("Code *")).toHaveValue("SITE-BRO-CR001");
  await f.getByLabel("Nom *").fill("Concasseur primaire");
  const poste = envoi(page, "save_location");
  await f.getByRole("button", { name: "Enregistrer" }).click();
  expect(await poste).toMatchObject({ code: "SITE-BRO-CR001", parent_id: "l1", structure_id: "s1" });
  await expect(f).toBeHidden();
  expect(await debordement(page)).toBeLessThanOrEqual(0);

  // Une zone n'est pas une position : l'écran prévient, sans bloquer.
  await page.getByRole("link", { name: "SITE-BRO", exact: true }).click();
  await page.getByTestId("eam-location-sheet").getByRole("button", { name: "Installer un équipement" }).click();
  await expect(page.getByTestId("eam-place-notice")).toContainText("SITE-BRO est un niveau « Zone », pas une position");
  await page.screenshot({ path: `test-results/pose-avertissement-${largeur}.png` });
  expect(inconnues).toEqual([]);
});

test("anglais : éditeur et rattachement traduits", async ({ page }) => {
  await seedMaintenance(page);
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en",
    user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await structures(page, [site]);
  await page.goto("/settings?tab=numbering");
  await page.getByRole("button", { name: "New structure" }).click({ timeout: 30_000 });
  const d = page.getByTestId("structure-editor");
  await expect(d.getByRole("radio", { name: /^Industry/ })).toBeChecked();
  await expect(d.getByTestId("structure-preview")).toContainText("SIT-PLA-ARE-SYS-CR001");
  await expect(d.getByText("Machine installed elsewhere than on a position")).toBeVisible();
});
