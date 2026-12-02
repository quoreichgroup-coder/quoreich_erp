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
  const pending = page.waitForEvent("download");
  await download.click();
  const file = await pending;
  await preview.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(trigger).toBeFocused();
  return file;
}
