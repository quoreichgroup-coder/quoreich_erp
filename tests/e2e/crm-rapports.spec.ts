import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";

// CRM, lot 5 : prévisions et résultats. Le total d'une ligne du rapport est celui de la liste qu'elle ouvre.
const OTHER = "11111111-1111-4111-8111-111111111111";
const deal = { tenant_id: "t-1", lost_reason_code: null, lost_reason: null, contact_id: null, customer_id: null, converted_quotation_id: null, conversion_link_verified: false, probability: 50,
  expected_close_date: "2027-01-15", owner_id: E2E_USER_ID, owner_name: "Issa Ouédraogo", customer_name: "Énergie du Faso", contact_name: null, status: "open", notes: null, currency: "XOF", stage: "proposal",
  company_currency: "XOF", amount_visible: true, rate_missing: false, closed_at: null, created_by: E2E_USER_ID, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
const make = (n: number, name: string, amount: number, patch: object = {}) => ({ ...deal, id: `o${n}`, opportunity_number: `AFF-2026-0000${n}`, name, amount, base_amount: amount, ...patch });
const deals = () => [
  make(1, "Forage de Kaya", 4000),
  make(2, "Pompes en dollars", 10, { base_amount: 6000, currency: "USD", expected_close_date: "2027-01-31", owner_id: OTHER, owner_name: "Mariam Traoré" }),
  make(3, "Relance oubliée", 700, { expected_close_date: "2026-11-02" }),
  make(4, "Sans échéance", 300, { expected_close_date: null, owner_id: null, owner_name: null }),
  make(5, "Affaire d'un collègue", 0, { amount: null, base_amount: null, amount_visible: false, expected_close_date: "2027-02-10", owner_id: OTHER, owner_name: "Mariam Traoré" }),
  make(6, "Marché gagné", 8000, { stage: "won", status: "closed", closed_at: "2026-12-11T10:00:00Z" }),
  make(7, "Trop chère", 500, { stage: "lost", status: "closed", closed_at: "2026-12-12T10:00:00Z", lost_reason_code: "price" }),
  make(8, "Partie ailleurs", 900, { stage: "lost", status: "closed", closed_at: "2025-06-12T10:00:00Z", lost_reason_code: "competitor", owner_id: OTHER, owner_name: "Mariam Traoré" }),
  make(9, "Vieille affaire", 99999, { status: "archived" }),
];
async function seed(page: Page, permissions: string[] = [...ALL_PERMISSIONS]) {
  await page.clock.setFixedTime(new Date("2026-12-30T09:00:00Z"));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/rpc/crm_opportunities_read", (r) => r.fulfill({ json: deals() }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: crmLists() }));
  await page.route("**/rest/v1/profiles?*", (r) => r.request().headers().accept?.includes("vnd.pgrst.object") ? r.fallback()
    : r.fulfill({ json: [{ id: E2E_USER_ID, tenant_id: "t-1", full_name: "Issa Ouédraogo" }, { id: OTHER, tenant_id: "t-1", full_name: "Mariam Traoré" }] }));
}
/** Espaces de milliers ramenés à une espace simple. */
const read = async (page: Page, id: string) => (await page.getByTestId(id).innerText()).replace(/\s+/g, " ");
const months = (page: Page) => page.getByTestId("crm-report-months");

for (const width of [1440, 768, 390, 320]) {
  test(`rapports sans débordement ni défaut d'accès à ${width} px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 860 });
    await seed(page);
    for (const [path, seen] of [["/crm/reporting", "Prévision par responsable"], ["/crm/reporting?tab=results&period=custom&from=2026-01-01", "Affaires perdues par motif"], ["/crm/reporting?tab=stages", "Portefeuille par étape"],
      ["/crm/opportunities?view=list&state=closed&stage=lost&reason=price&from=2026-01-01&to=2026-12-31", "Retirer ce filtre"]]) {
      await page.goto(path);
      await expect(page.locator("main"), path).toContainText(seen);
      await page.waitForLoadState("networkidle");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(1);
      const { violations } = await new AxeBuilder({ page }).include("main").withTags(["wcag2a", "wcag2aa"]).analyze();
      expect(violations.map((v) => `${v.id} ${v.nodes[0].target}`), path).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${path.replace(/\W+/g, "-").slice(0, 45)}-${width}.png`), fullPage: true });
    }
  });
}

test("prévision : par mois et par responsable, même total que la liste ouverte", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/reporting");
  await expect(months(page)).toHaveCount(4);
  await expect(months(page).nth(0)).toContainText("Date dépassée");
  await expect(months(page).nth(1)).toContainText(/janvier 2027/i);
  await expect(months(page).nth(3)).toContainText("Sans date");
  await expect(months(page).filter({ hasText: /février 2027/i })).toContainText("1 montant masqué, non compté");
  await expect(page.getByRole("status").filter({ hasText: "date de clôture dépassée" })).toContainText("1 affaire");
  expect(await read(page, "crm-report-months-total")).toContain("11 000 XOF"); // 4 000 + 6 000 + 700 + 300, ni closes ni archivées
  expect(await read(page, "crm-report-months-total")).toContain("5 500 XOF");
  expect(await read(page, "crm-report-owners-total")).toContain("11 000 XOF");

  await months(page).nth(1).getByRole("link").click();
  await expect(page).toHaveURL(/close=2027-01/);
  await expect(page.getByTestId("crm-opportunity-row")).toHaveCount(2);
  expect(await read(page, "crm-list-total")).toContain("10 000 XOF");
  await expect(page.getByTestId("crm-report-scope")).toContainText(/Clôture : janvier 2027/i);
  await page.getByRole("button", { name: "Retirer ce filtre" }).click();
  await expect(page.getByTestId("crm-opportunity-row")).toHaveCount(5);
  expect(await read(page, "crm-list-total")).toContain("11 000 XOF");
});

test("prévision : un responsable, puis les affaires sans responsable", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/reporting");
  await page.getByRole("combobox", { name: "Filtrer par responsable" }).click();
  await page.getByRole("option", { name: "Mariam Traoré" }).click();
  await expect(page).toHaveURL(new RegExp(`owner=${OTHER}`));
  await expect(months(page)).toHaveCount(2);
  expect(await read(page, "crm-report-months-total")).toContain("6 000 XOF");
  await page.goto("/crm/reporting");
  await page.getByTestId("crm-report-owners").getByRole("link", { name: "Sans responsable" }).click();
  await expect(page.getByTestId("crm-report-scope")).toContainText("Sans responsable");
  await expect(page.getByTestId("crm-opportunity-row")).toHaveCount(1);
});

test("gagné et perdu : période, motif, taux et export", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/reporting?tab=results");
  const kpis = page.getByTestId("crm-results");
  await expect(kpis).toContainText("50 %");
  await expect(kpis).toContainText("10 jours");
  await expect(page.getByTestId("crm-report-reasons")).toHaveCount(1);
  await page.getByRole("combobox", { name: "Période" }).click();
  await page.getByRole("option", { name: "Depuis le début" }).click();
  await expect(kpis).toContainText("33 %");
  await expect(page.getByTestId("crm-report-reasons")).toHaveCount(2);

  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).first().click();
  const csv = await readFile((await (await file).path())!, "utf8");
  expect(csv).toContain("Prix");
  expect(csv).toMatch(/Total;2;1400;XOF;0/);

  await page.getByTestId("crm-report-reasons").getByRole("link", { name: "Concurrent choisi" }).click();
  await expect(page.getByTestId("crm-opportunity-row")).toHaveCount(1);
  await expect(page.getByTestId("crm-opportunity-row")).toContainText("Partie ailleurs");
});

test("en anglais, et sans droit d'export", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_language_context", (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr",
    user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.route("**/rest/v1/languages?*", (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  await seed(page, ALL_PERMISSIONS.filter((p) => p !== "crm.export"));
  await page.goto("/crm/reporting");
  await expect(months(page).nth(0)).toContainText("Past date");
  await expect(months(page).nth(1)).toContainText("January 2027");
  await expect(page.getByRole("button", { name: "CSV", exact: true }).first()).toBeDisabled();
});
