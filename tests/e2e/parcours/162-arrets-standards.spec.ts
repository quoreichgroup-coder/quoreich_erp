import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { identifiants, surveiller } from "./outils";

/*
 * Arrêts, standards communs : chaque écran et chaque panneau en français puis en anglais, sans violation WCAG A / AA, à
 * 1 280 et à 390 px. Lecture seule : il s'appuie sur les arrêts et les quarts laissés par les parcours 160, 161 et 163.
 */
test.skip(!identifiants(), "identifiants du compte de test absents");
const REGLES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const ECRANS = ["/downtime", "/downtime/transactions", "/downtime/shifts", "/downtime/control?tab=points", "/downtime/control?tab=stops", "/downtime/control?tab=shifts",
  ...["lines", "points", "reasons", "shifts"].map((tab) => `/downtime/master-data?tab=${tab}`),
  ...["availability", "causes", "trend", "official"].map((tab) => `/downtime/reporting?tab=${tab}`), "/downtime/control?tab=oee", "/downtime/settings", "/downtime/settings?tab=entry", "/downtime/settings?tab=approval", "/downtime/settings?tab=alerts"];

async function verifier(page: Page, chemin: string, trouves: string[]) {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const panneau = page.getByRole("dialog");
    const ouvert = await panneau.count() > 0;
    const trop = ouvert ? await panneau.evaluate((zone) => zone.scrollWidth - zone.clientWidth) : await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (trop > 0) trouves.push(`${chemin} à ${width} px : ${trop} px de trop`);
    const { violations } = await new AxeBuilder({ page }).include(ouvert ? "[role=dialog]" : "main").withTags(REGLES).analyze();
    for (const v of violations) trouves.push(`${chemin} à ${width} px : ${v.id}, ${v.help} : ${v.nodes.slice(0, 2).map((n) => n.html.slice(0, 200)).join(" | ")}`);
  }
}
async function lu(page: Page, chemin: string) {
  await page.goto(chemin);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/^(Chargement|Loading)/)).toHaveCount(0);
}

test("arrêts : écrans et panneaux accessibles, sur téléphone et en anglais", async ({ page }, info) => {
  test.setTimeout(300_000);
  const obs = surveiller(page), trouves: string[] = [];
  const langue = async (code: "fr" | "en") => {
    const ecrit = page.waitForResponse((r) => r.url().includes("language") && r.request().method() !== "GET");
    await page.getByTestId(`language-${code}`).first().click();
    await ecrit;
    await expect(page.locator("html")).toHaveAttribute("lang", code);
  };
  for (const chemin of ECRANS) { obs.etape(chemin); await lu(page, chemin); await verifier(page, chemin, trouves); await page.setViewportSize({ width: 1280, height: 844 }); }

  obs.etape("un arrêt et un quart en panneau : le lien rouvre la pièce, Retour la ferme");
  for (const [chemin, liste] of [["/downtime/transactions", "Registre des arrêts"], ["/downtime/shifts", "Quarts"], ["/downtime/reporting?tab=official", "Rapports officiels"]]) {
    await lu(page, chemin);
    await page.getByRole("table", { name: liste }).locator("tbody tr").first().getByRole("button").click();
    const panneau = page.getByRole("dialog");
    await expect(panneau.getByRole("tab", { name: /Historique|^Quarts/ })).toBeVisible();
    await verifier(page, `${chemin} (panneau)`, trouves);
    await page.reload();
    await expect(panneau.getByRole("tab", { name: /Historique|^Quarts/ })).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goBack();
    await expect(panneau).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${chemin.replace("?", "\\?")}$`));
  }

  obs.etape("un rapport en préparation, avec ce qui le bloque");
  await lu(page, "/downtime/reporting?tab=official");
  await page.getByRole("button", { name: "Préparer un rapport" }).click();
  await page.getByRole("combobox", { name: "Site", exact: true }).selectOption({ index: 1 });
  await expect(page.getByRole("region", { name: "À régler avant de publier" })).toBeVisible();
  await verifier(page, "préparation d'un rapport", trouves);
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  obs.etape("anglais");
  await langue("en");
  try {
    for (const chemin of ECRANS) {
      await lu(page, chemin);
      await expect(page.getByTestId("untranslated-notice")).toHaveCount(0);
      // Les motifs sont des données de la société : ils restent dans sa langue.
      const texte = await page.locator("main").evaluate((zone, motifs) => { const copie = zone.cloneNode(true) as HTMLElement; if (motifs) copie.querySelectorAll("tbody").forEach((lignes) => lignes.remove()); return copie.innerText; }, chemin.endsWith("tab=reasons"));
      for (const reste of texte.match(/Arrêt|Quart |Motif|Aucun|À (qualifier|traiter|soumettre)|Enregistrer|maintenance:|[a-z]+\.[a-z]+_[a-z]+/g) ?? []) trouves.push(`${chemin} en anglais : « ${reste} »`);
      await page.screenshot({ path: info.outputPath(`en${chemin.replace(/\W/g, "_")}.png`), fullPage: true });
    }
  } finally {
    await page.goto("/downtime");
    await langue("fr");
  }
  expect(trouves, trouves.join("\n")).toEqual([]);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
