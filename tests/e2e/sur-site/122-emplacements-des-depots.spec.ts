import { test, expect, type Page } from "@playwright/test";
import { RUN, surveiller } from "../parcours/outils";

/*
 * STK-EMP (V342) sur site, règles du propriétaire : un dépôt passe en « géré par emplacement » (R3 : stock existant
 * en zone de réception), une entrée va dans l'emplacement fixe de l'article (R1), un transfert entre emplacements est
 * numéroté TE-.
 */
async function ajuster(page: Page, depotLabel: string, quantite: string) {
  await page.goto("/inventory/transactions");
  await page.getByRole("button", { name: "Ajustement de stock" }).click();
  const d = page.getByRole("dialog");
  const article = d.getByLabel("Article");
  await expect(article.locator("option")).not.toHaveCount(1);
  await article.selectOption({ index: 1 });
  await d.getByLabel("Dépôt").selectOption({ label: depotLabel });
  await d.getByLabel("Quantité (±)").fill(quantite);
  await d.getByLabel("Coût unitaire (excédent)").fill("1000");
  await d.getByLabel("Motif (obligatoire)").fill(`Emplacements ${RUN}`);
  await d.getByRole("button", { name: "Enregistrer l'ajustement" }).click();
  await expect(d).toBeHidden();
  return (await article.locator("option").nth(1).innerText().catch(() => "")) || "";
}

test("emplacements : passage du dépôt, entrée en emplacement fixe, transfert entre emplacements", async ({ page }) => {
  test.setTimeout(300_000);
  const obs = surveiller(page);
  const code = `E${RUN.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-5)}`;
  const depotLabel = `${code} — Dépôt ${code}`;

  obs.etape("dépôt et stock initial");
  await page.goto("/inventory/master-data?tab=warehouses");
  await page.getByRole("button", { name: "Nouveau dépôt" }).click();
  const w = page.getByRole("dialog");
  await w.getByLabel("Code").fill(code);
  await w.getByLabel("Libellé").fill(`Dépôt ${code}`);
  await w.getByRole("button", { name: "Enregistrer" }).click();
  await expect(w).toBeHidden();
  await ajuster(page, depotLabel, "5");

  obs.etape("emplacements générés : réception R01, stockage A01-1 à A02-2");
  await page.goto("/inventory/master-data?tab=bins");
  await page.getByLabel("Dépôt", { exact: true }).selectOption({ label: depotLabel });
  const generer = async (prefixe: string, allees: [string, string], niveaux: [string, string], type: string) => {
    await page.getByLabel("Préfixe").fill(prefixe);
    await page.getByLabel("Allée de").fill(allees[0]);
    await page.getByLabel("Allée à").fill(allees[1]);
    await page.getByLabel("Niveau de").fill(niveaux[0]);
    await page.getByLabel("Niveau à").fill(niveaux[1]);
    await page.getByLabel("Type").selectOption({ label: type });
    await page.getByRole("button", { name: /^Créer \d+ emplacements$/ }).click();
  };
  await generer("R", ["1", "1"], ["0", "0"], "Réception");
  await expect(page.getByTestId("bin-chip").filter({ hasText: "R01" })).toBeVisible();
  await generer("A", ["1", "2"], ["1", "2"], "Stockage");
  await expect(page.getByTestId("bin-chip")).toHaveCount(5);

  obs.etape("passage en gestion par emplacement : le stock existant va en réception (R3)");
  await page.getByLabel("Zone de réception").selectOption({ label: "R01" });
  await page.getByLabel("Géré par emplacement").click();
  await expect(page.getByText("Ce dépôt est géré par emplacement.")).toBeVisible();
  await expect(page.getByTestId("bin-stock-row").filter({ hasText: /^\D*R01/ })).toContainText("5");

  obs.etape("emplacement fixe A01-1, puis entrée sans emplacement : dans l'emplacement fixe (R1)");
  const article = await page.getByTestId("bin-stock-row").first().locator("td").nth(1).innerText();
  await page.getByLabel("Article", { exact: true }).first().selectOption({ label: article });
  await page.getByLabel("Emplacement fixe", { exact: true }).selectOption({ label: "A01-1" });
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Emplacement fixe enregistré" })).toBeVisible();
  await ajuster(page, depotLabel, "3");
  await page.goto("/inventory/master-data?tab=bins");
  await page.getByLabel("Dépôt", { exact: true }).selectOption({ label: depotLabel });
  await expect(page.getByTestId("bin-stock-row").filter({ hasText: /^\D*A01-1/ })).toContainText("3");

  obs.etape("transfert R01 → A02-1, numéroté TE-");
  const zone = page.getByText("Transfert entre emplacements").locator("..");
  await zone.getByLabel("Article").selectOption({ label: article });
  await zone.getByLabel("De").selectOption({ index: 1 });
  await zone.getByLabel("Vers").selectOption({ label: "A02-1" });
  await zone.getByLabel("Quantité").fill("2");
  await zone.getByLabel("Motif").fill("Rangement");
  await zone.getByRole("button", { name: "Transférer" }).click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: /Transfert TE-\d{4}-\d{5} enregistré/ })).toBeVisible();
  await expect(page.getByTestId("bin-stock-row").filter({ hasText: /^\D*A02-1/ })).toContainText("2");

  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 1)).toEqual([]);
});
