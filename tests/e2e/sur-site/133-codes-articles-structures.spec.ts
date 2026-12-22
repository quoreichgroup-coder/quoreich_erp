import { test, expect, type Locator } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * ST-32 (V374) sur site : une série d'articles au format « {CAT}-{SEQ4} » est créée dans Paramètres → Stock →
 * Catalogue, rattachée à une catégorie ; un article créé sans code dans cette catégorie reçoit CAT-0001, le suivant
 * CAT-0002 (un compteur par catégorie). Un format invalide est refusé à l'écran.
 */
const choisir = async (select: Locator, texte: string) =>
  select.selectOption({ label: await select.locator("option", { hasText: texte }).first().innerText() });

test("codes articles structurés : série à segments et compteur par catégorie", async ({ page }) => {
  test.setTimeout(240_000);
  const obs = surveiller(page);
  const suffixe = RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5);
  const serie = `FAM${suffixe}`;
  const categorie = `C${suffixe}`;

  obs.etape("série à segments");
  await page.goto("/inventory/settings?tab=catalogue");
  await page.getByRole("button", { name: /^Ajouter.*Série/ }).click();
  const s = page.getByRole("dialog");
  await s.locator("#catalogue-ref-code").fill(serie);
  await s.locator("#catalogue-ref-name").fill(`Par famille ${RUN}`);
  await s.locator("#catalogue-ref-prefix").fill("F");
  await s.locator("#catalogue-ref-format").fill("{FAMILLE}-{SEQ4}");
  await expect(s.getByRole("alert")).toContainText("Format invalide");
  await expect(s.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await s.locator("#catalogue-ref-format").fill("{cat}-{SEQ4}");
  await expect(s.getByTestId("series-format-example")).toContainText("QUI-0001");
  await s.getByRole("button", { name: "Enregistrer" }).click();
  await expect(s).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: serie })).toContainText("{CAT}-{SEQ4}");

  obs.etape("catégorie rattachée à la série");
  await page.getByRole("button", { name: /^Ajouter.*Catégorie/ }).click();
  const c = page.getByRole("dialog");
  await c.locator("#catalogue-ref-code").fill(categorie);
  await c.locator("#catalogue-ref-name").fill(`Famille ${RUN}`);
  await choisir(c.locator("#catalogue-ref-series_id"), serie);
  await c.getByRole("button", { name: "Enregistrer" }).click();
  await expect(c).toBeHidden();

  obs.etape("articles numérotés par catégorie");
  await page.goto("/inventory/master-data");
  for (const [nom, attendu] of [[`Vis codifiée ${RUN}`, `${categorie}-0001`], [`Écrou codifié ${RUN}`, `${categorie}-0002`]]) {
    await page.getByRole("button", { name: "Nouvel article" }).click();
    const f = page.getByRole("dialog");
    await f.locator("#catalogue-item-name").fill(nom);
    await choisir(f.locator("#catalogue-item-category_id"), categorie);
    const unite = f.locator("#catalogue-item-unit_id");
    if (!(await unite.inputValue())) await unite.selectOption({ index: 1 });
    if (attendu.endsWith("0001")) await expect(f.getByText(`par exemple ${categorie}-0001`)).toBeVisible();
    await f.getByRole("button", { name: "Enregistrer" }).click();
    await expect(f).toBeHidden();
    await page.getByPlaceholder("Code, libellé, catégorie…").fill(nom);
    await expect(page.getByRole("row").filter({ hasText: nom })).toContainText(attendu);
    await page.getByPlaceholder("Code, libellé, catégorie…").fill("");
  }

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
