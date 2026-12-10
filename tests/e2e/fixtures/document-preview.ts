import { expect, type Locator, type Page } from "@playwright/test";

/** Exercise the actual preview, then download its very same Blob URL. */
export async function downloadDocumentPreview(page: Page, trigger: Locator) {
  await trigger.click();
  const preview = page.getByRole("dialog").filter({ has: page.getByRole("link", { name: "Télécharger le PDF", exact: true }) });
  const download = preview.getByRole("link", { name: "Télécharger le PDF", exact: true });
  await expect(download).toBeVisible();
  const url = await download.getAttribute("href");
  await expect(preview.getByTitle(/^Aperçu PDF/)).toHaveAttribute("src", url!);
  await expect(preview.getByRole("link", { name: "Ouvrir pour imprimer" })).toHaveAttribute("href", url!);
  // Sans lecteur PDF intégré (Chromium sans interface, Chrome Android), le cadre d'aperçu télécharge aussi le PDF,
  // sous le nom anonyme de son URL Blob (<uuid>.pdf) : seul le fichier du lien, nommé, est retenu.
  const pending = page.waitForEvent("download", { predicate: (d) => !/^[0-9a-f-]{36}\.pdf$/i.test(d.suggestedFilename()) });
  await download.click();
  const file = await pending;
  await preview.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(trigger).toBeFocused();
  return file;
}
