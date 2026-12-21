import { promises as fs } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { identifiants, RUN, surveiller, verifierSocieteE2E } from "./outils";
import { chercherEquipement } from "./maintenance-outils";

/*
 * Maintenance V266 (module « en développement ») : identification d'un équipement par son code, comme le ferait une
 * douchette ou le lien d'une étiquette QR. Code inconnu et équipement non décrit sont expliqués ; le code saisi
 * (casse indifférente) et le lien ?code=… ouvrent la fiche ; la planche d'étiquettes QR se télécharge.
 * Joué dans le nuage et sur site (V265–V270 déployées le 11/12/2026).
 */
test.skip(!identifiants(), "identifiants du compte de test absents");

async function nouvelEquipement(page: Page, nom: string) {
  await page.goto("/inventory/transactions?tab=equipment");
  await page.getByRole("tab", { name: "Équipements" }).click();
  await page.getByRole("button", { name: "Nouvel équipement" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Désignation").fill(nom);
  await d.getByLabel("Origine").click();
  await page.getByRole("option", { name: "Parc administratif" }).click();
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
}

test("maintenance : identification d'un équipement par son code", async ({ page }, testInfo) => {
  const obs = surveiller(page);
  const decrit = `Chariot élévateur ${RUN}`, brut = `Perceuse à colonne ${RUN}`;

  obs.etape("deux équipements, un seul décrit en maintenance");
  await page.goto("/");
  await verifierSocieteE2E(page);
  await nouvelEquipement(page, decrit);
  await nouvelEquipement(page, brut);
  await page.goto("/maintenance/master-data");
  await chercherEquipement(page, RUN);
  const ligne = page.locator("tr").filter({ hasText: decrit });
  await ligne.getByRole("button", { name: "Décrire" }).click();
  let d = page.getByRole("dialog");
  await d.getByRole("button", { name: "Enregistrer" }).click();
  await expect(d).toBeHidden();
  const code = (await ligne.locator("td").nth(1).innerText()).trim();
  const codeBrut = (await page.locator("tr").filter({ hasText: brut }).locator("td").nth(1).innerText()).trim();

  obs.etape("code inconnu, puis équipement non décrit");
  obs.refusAttendu(/introuvable dans la société active/);
  await page.getByRole("button", { name: "Identifier" }).click();
  d = page.getByRole("dialog", { name: "Identifier un équipement" });
  await d.getByLabel("Code de l'équipement").fill(`INCONNU-${RUN}`);
  await d.getByLabel("Code de l'équipement").press("Enter");
  await expect(d.getByRole("alert")).toContainText(`Code INCONNU-${RUN} : Équipement introuvable dans la société active`);
  await d.getByLabel("Code de l'équipement").fill(codeBrut);
  await d.getByRole("button", { name: "Ouvrir la fiche" }).click();
  await expect(d.getByRole("alert")).toContainText("n'est pas encore décrit en maintenance");

  obs.etape("code saisi en minuscules : la fiche s'ouvre");
  await d.getByLabel("Code de l'équipement").fill(code.toLowerCase());
  await d.getByLabel("Code de l'équipement").press("Enter");
  await expect(d).toBeHidden();
  const fiche = page.getByRole("dialog", { name: `Fiche équipement ${code} — ${decrit}` });
  await expect(fiche.getByTestId("eam-equipment-sheet")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fiche).toBeHidden();

  obs.etape("lien d'étiquette : la fiche s'ouvre d'elle-même");
  await page.goto(`/maintenance/master-data?code=${encodeURIComponent(code)}`);
  await expect(page.getByRole("dialog", { name: `Fiche équipement ${code} — ${decrit}` }).getByTestId("eam-equipment-sheet")).toBeVisible();
  await expect(page).not.toHaveURL(/code=/);

  obs.etape("notice du constructeur jointe à la fiche (document technique)");
  const pj = page.getByRole("dialog").getByTestId("attachments");
  await pj.getByTestId("attachment-file").setInputFiles({ name: `notice-${RUN}.pdf`, mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% notice constructeur E2E\n") });
  await pj.getByTestId("attachment-category").selectOption({ label: "Autre document" });
  await pj.getByTestId("attachment-upload").click();
  await expect(pj.getByTestId("attachment-row").filter({ hasText: `notice-${RUN}.pdf` })).toBeVisible();

  obs.etape("étiquettes QR des deux équipements : planche PDF");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await chercherEquipement(page, RUN);
  await page.locator("tr").filter({ hasText: decrit }).getByRole("checkbox").check();
  await page.locator("tr").filter({ hasText: brut }).getByRole("checkbox").check();
  const telechargement = page.waitForEvent("download");
  await page.getByTestId("eam-equipment-bulk").getByRole("button", { name: "Étiquettes QR (2)" }).click();
  const fichier = await telechargement;
  expect(fichier.suggestedFilename()).toBe("etiquettes-equipements.pdf");
  const contenu = await fs.readFile((await fichier.path())!);
  expect(contenu.subarray(0, 4).toString()).toBe("%PDF");
  // Gardée dans le dossier de sortie du test pour juger la mise en page.
  await fs.writeFile(testInfo.outputPath("etiquettes-equipements.pdf"), contenu);
  await testInfo.attach("etiquettes-equipements.pdf", { body: contenu, contentType: "application/pdf" });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "2 étiquette(s) générée(s)" })).toBeVisible();

  await obs.joindre(testInfo);
  expect(obs.inattendus(), JSON.stringify(obs.inattendus(), null, 2)).toEqual([]);
});
