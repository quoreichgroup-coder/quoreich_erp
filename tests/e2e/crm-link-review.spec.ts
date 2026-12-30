import { expect, test } from "./fixtures/test";

test("un administrateur vérifie un lien CRM historique avant toute lecture du devis", async ({ page }, info) => {
  const opportunity = { id: "opp-reprise", name: "Opportunité de reprise", customer_id: "client-reprise",
    stage: "won", status: "closed", amount: 1234, amount_visible: true, base_amount: 1234, rate_missing: false, probability: 100, currency: "XOF",
    converted_quotation_id: "devis-reprise", conversion_link_verified: false };
  const reviews: unknown[] = [];
  let quoteReads = 0;
  await page.route("**/rest/v1/rpc/crm_opportunities_read", (route) => route.fulfill({ json: [opportunity] }));
  await page.route("**/rest/v1/rpc/review_crm_conversion_link", async (route) => {
    reviews.push(route.request().postDataJSON());
    opportunity.conversion_link_verified = true;
    await route.fulfill({ status: 204 });
  });
  await page.route("**/rest/v1/rpc/crm_opportunity_quote", (route) => {
    quoteReads += 1;
    return route.fulfill({ json: { quote: { id: opportunity.converted_quotation_id, quote_number: "DV-HIST-04",
      quote_date: "2026-11-01", status: "draft", total: 1234 }, lines: [], salesOrder: null } });
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/crm/opportunities");
  const opener = page.getByRole("button", { name: opportunity.name, exact: true });
  await opener.focus();
  await page.keyboard.press("Enter");
  const detail = page.getByRole("dialog");
  await detail.getByRole("tab", { name: "Conversion" }).click();
  const review = detail.getByRole("button", { name: "Confirmer le lien vérifié" });
  await expect(review).toBeVisible();
  expect(quoteReads).toBe(0);
  await page.screenshot({ path: info.outputPath("crm-lien-en-attente.png") });

  await review.click();
  const decision = page.getByRole("alertdialog");
  await expect(decision).toContainText("Avez-vous vérifié dans les pièces commerciales");
  await decision.getByRole("button", { name: "Annuler" }).click();
  await expect(review).toBeFocused();
  expect(reviews).toEqual([]);
  await review.press("Enter");
  await decision.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(detail.getByText("DV-HIST-04", { exact: false }).first()).toBeVisible();
  expect(reviews).toEqual([{ _opportunity_id: opportunity.id, _expected_quote_id: opportunity.converted_quotation_id, _confirm: true }]);
  expect(quoteReads).toBeGreaterThan(0);
  await page.screenshot({ path: info.outputPath("crm-lien-verifie.png") });
});
