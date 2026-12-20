import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { test, expect, type Page, type Locator } from "./fixtures/test";
import { seedGl } from "./fixtures/gl";
import { downloadDocumentPreview } from "./fixtures/document-preview";

// Impressions du module Grand livre : chaque PDF est téléchargé, vérifié par sa signature,
// puis conservé dans output/gl-impressions pour relecture humaine de sa mise en page.

const OUT = "output/gl-impressions";

async function download(page: Page, trigger: Locator, name: string) {
  const file = await downloadDocumentPreview(page, trigger);
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  expect(readFileSync(path).subarray(0, 4).toString()).toBe("%PDF");
}

test("pièce comptable d'un livre auxiliaire (Transactions)", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/transactions", { waitUntil: "networkidle" });
  await page.getByText("AC-2026-000123", { exact: true }).first().click();
  const detail = page.getByTestId("document-detail");
  await expect(detail).toBeVisible();
  await expect(detail.getByText("Facture fournisseur", { exact: true })).toBeVisible();
  await expect(detail.getByText("AC — Journal des achats", { exact: true })).toBeVisible();
  await download(page, page.getByTestId("btn-document-pdf").first(), "ecriture-facture-fournisseur");
});

test("brouillon imprimé comme tel (Transactions, écritures manuelles)", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/transactions", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /Écritures manuelles/ }).click();
  await page.getByText("OD-2026-000045", { exact: true }).first().click();
  await expect(page.getByTestId("document-detail")).toBeVisible();
  await download(page, page.getByTestId("btn-document-pdf").first(), "ecriture-brouillon");
});

test("brouillard des écritures sélectionnées", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/transactions", { waitUntil: "networkidle" });
  await page.getByRole("checkbox", { name: "Sélectionner toutes les écritures" }).click();
  await download(page, page.getByTestId("gl-bulk-print").getByRole("button", { name: "Aperçu et impression" }), "brouillard");
});

test("pièce imprimée depuis le détail de la page Écritures", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /AC-2026-000123/ }).first().click();
  await expect(page.getByText("Détail de l'écriture")).toBeVisible();
  await expect(page.getByText("09/11/2026").first()).toBeVisible();
  await download(page, page.getByTestId("je-print").getByRole("button", { name: "Aperçu et impression" }), "ecriture-detail");
});

test("balance générale à six colonnes", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/reporting", { waitUntil: "networkidle" });
  await expect(page.getByTestId("gl-balance-row")).toHaveCount(3);
  await download(page, page.getByTestId("gl-balance-print").getByRole("button", { name: "Aperçu et impression" }), "balance-generale");
});

test("grand livre par compte", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/reporting", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Grand livre" }).click();
  await expect(page.getByTestId("gl-ledger-account")).toHaveCount(2);
  await download(page, page.getByTestId("gl-ledger-print").getByRole("button", { name: "Aperçu et impression" }), "grand-livre");
});

test("livre-journal filtré", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/transactions", { waitUntil: "networkidle" });
  await page.getByLabel("Journal", { exact: true }).selectOption("AC");
  await download(page, page.getByTestId("gl-journal-print").getByRole("button", { name: "Aperçu et impression" }), "journal-achats");
});

test("état SYSCOHADA par rubriques", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/reporting", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /États SYSCOHADA/ }).click();
  await expect(page.getByText("Chiffre d'affaires (A + B + C + D)")).toBeVisible();
  await download(page, page.getByRole("button", { name: "Aperçu et impression" }).first(), "compte-de-resultat");
});

test("note annexe", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/reporting", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Notes annexes" }).click();
  await expect(page.getByTestId("annex-detail-3A")).toBeVisible();
  await download(page, page.getByTestId("annex-print-3A").getByRole("button", { name: "Aperçu et impression" }), "note-annexe-3a");
});

test("état des à-nouveaux", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/settings?tab=fiscal", { waitUntil: "networkidle" });
  await page.getByTestId("fiscal-opening-2026").click();
  await download(page, page.getByTestId("fiscal-opening-print-2026").getByRole("button", { name: "Aperçu et impression" }), "a-nouveaux-2026");
});


test("déclaration de TVA : montants, écart à justifier et gel conditionné à une justification", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/reporting?tab=vat", { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Déclaration de TVA" }).click();
  await expect(page.getByTestId("vat-tva_due")).toHaveText(/90\s?000/);
  await expect(page.getByTestId("vat-concordance")).toContainText("1");
  await expect(page.getByTestId("vat-unexplained").getByText("OD-2026-000099")).toBeVisible();
  await expect(page.getByTestId("btn-freeze-vat")).toBeDisabled();
  await page.getByLabel(/Justification de l'écart/).fill("Régularisation justifiée par pièce");
  await expect(page.getByTestId("btn-freeze-vat")).toBeEnabled();
});

test("reprise des soldes : concordance avec les dettes fournisseurs reprises (V369)", async ({ page }) => {
  await seedGl(page);
  await page.goto("/journal/settings?tab=opening", { waitUntil: "networkidle" });
  const card = page.getByTestId("opening-ap-concordance");
  await expect(card.getByTestId("opening-ap-concordance-status")).toContainText(/100\s?000/);
  await expect(card.getByRole("cell", { name: /401100/ })).toBeVisible();
  await expect(card.getByTestId("opening-ap-other-dates")).toContainText("RDF-2025-0002");
  await expect(card.getByLabel("Contrôle à la validation")).toHaveValue("warn");
  // Avertissement : la validation passe et signale l'écart.
  await page.getByTestId("opening-validate").click();
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "ne concorde pas" })).toBeVisible();
});

test("reprise des soldes : validation bloquée tant que la concordance échoue (V369, mode blocage)", async ({ page }) => {
  await seedGl(page);
  await page.route("**/rest/v1/rpc/gl_opening_ap_concordance*", route => route.fulfill({ json: {
    balance_date: "2025-12-31", mode: "block", tolerance: 0, gl_total: 600_000, ap_total: 500_000, gap: 100_000, concordant: false,
    accounts: [{ account_id: "a401", code: "401100", name: "Fournisseurs", gl: 600_000, ap: 500_000, invoices: 4, gap: 100_000 }], other_dates: [] } }));
  await page.goto("/journal/settings?tab=opening", { waitUntil: "networkidle" });
  await expect(page.getByTestId("opening-ap-concordance-status")).toBeVisible();
  await expect(page.getByTestId("opening-validate")).toBeDisabled();
});
