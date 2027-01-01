import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";

// CRM, lot 1 « Chaîne fiable » : l'écran suit les règles de la base (V620 à V622).
const LONG = "Renouvellement du contrat de fourniture de matériels agricoles et industriels du Sahel";
const base = { tenant_id: "t-1", opportunity_number: "AFF-2026-00012", lost_reason_code: null, contact_id: null, customer_id: "c1", converted_quotation_id: null, conversion_link_verified: false,
  probability: 60, expected_close_date: "2027-01-31", owner_id: E2E_USER_ID, status: "open", notes: null, currency: "XOF", company_currency: "XOF",
  amount_visible: true, rate_missing: false, lost_reason: null, closed_at: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
const opportunities = () => [
  { ...base, id: "o-usd", name: LONG, stage: "proposal", amount: 10000, currency: "USD", base_amount: 6_000_000 },
  { ...base, id: "o-masquee", name: "Affaire d'un collègue", stage: "proposal", amount: null, base_amount: null, amount_visible: false, owner_id: "autre" },
  { ...base, id: "o-archivee", name: "Affaire archivée", stage: "proposal", status: "archived", amount: 999, base_amount: 999 },
  { ...base, id: "o-perdue", name: "Affaire perdue", stage: "lost", status: "closed", probability: 0, amount: 500, base_amount: 500, lost_reason_code: "price", lost_reason: "Trop élevé", closed_at: "2026-12-10T09:00:00Z" },
];

async function seed(page: Page, calls: { name: string; args: any }[] = [], permissions = [...ALL_PERMISSIONS, "crm.settings", "sales.create"]) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/rpc/crm_opportunities_read", (r) => r.fulfill({ json: opportunities() }));
  await page.route("**/rest/v1/rpc/crm_settings_get", (r) => r.fulfill({ json: { win_on_order: true, won_requires_quote: true, lost_reason_required: true, colleagues_visible: true, unique_contact_email: true, quote_validity_days: 45, cards_enabled: true, card_fields: ["position", "phone", "email", "address", "website"], card_website: null, card_template: "classic", card_color: "#0062db" } }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: crmLists() }));
  await page.route("**/rest/v1/customers?*", (r) => r.fulfill({ json: [{ id: "c1", name: "Client Sahel" }] }));
  await page.route("**/rest/v1/tax_codes?*", (r) => r.fulfill({ json: [{ id: "tva", code: "TVA18", name: "TVA", rate: 18, gl_account_id: null, is_active: true, gl_accounts: null, exigibility: "debit", deferred_account_id: null, deferred: null }] }));
  for (const name of ["crm_opportunity_save", "crm_opportunities_bulk", "crm_opportunity_reopen", "convert_opportunity_to_quote", "crm_settings_save"]) {
    await page.route(`**/rest/v1/rpc/${name}`, async (r) => { calls.push({ name, args: r.request().postDataJSON() }); await new Promise((done) => setTimeout(done, 700)); return r.fulfill({ json: name === "crm_opportunities_bulk" ? 1 : "ok" }); });
  }
}
const open = async (page: Page, name: string) => {
  await page.getByRole("button", { name, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
};
const columnTotal = (page: Page) => page.getByText(/^6[\s\u202f\u00a0]000[\s\u202f\u00a0]000 XOF$/);

for (const width of [1440, 768, 390, 320]) {
  test(`pipeline, fiche, devis et paramètres tiennent à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 860 });
    await seed(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const fits = async (what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(width);
    await page.goto("/crm/opportunities?view=board");
    // Total converti, sans l'affaire archivée ; l'affaire masquée est annoncée, pas comptée pour zéro.
    await expect(columnTotal(page)).toBeVisible();
    await expect(page.getByText("1 montant masqué, non compté")).toBeVisible();
    await fits("pipeline");
    const dialog = await open(page, LONG);
    await dialog.getByRole("tab", { name: "Conversion" }).click();
    await expect(dialog.getByTestId("crm-quote-form")).toBeVisible();
    await expect(dialog.getByText("Devis établi en USD, la devise de l'affaire.")).toBeVisible();
    await expect.poll(async () => { const b = await dialog.boundingBox(); return b ? b.x >= 0 && b.x + b.width <= width : false; }).toBe(true);
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), "fiche sans défilement horizontal").toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`crm-devis-${width}.png`) });
    for (const path of ["/crm", "/crm/reporting", "/crm/settings"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 }), `${path} ${errors.join(" | ")}`).toBeVisible();
      if (path === "/crm/settings") await expect(page.getByTestId("crm-rules")).toBeVisible();
      await fits(path);
    }
    expect(errors).toEqual([]);
    await page.screenshot({ path: info.outputPath(`crm-parametres-${width}.png`), fullPage: true });
  });
}

test("devis créé depuis une affaire ouverte, avec sa ligne, sa TVA et la validité de la société", async ({ page }) => {
  const calls: { name: string; args: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities");
  const dialog = await open(page, LONG);
  await dialog.getByRole("tab", { name: "Conversion" }).click();
  await expect(dialog.getByRole("textbox", { name: /Libellé.*1/ })).toHaveValue(LONG);
  await dialog.getByRole("combobox", { name: /TVA.*1/ }).selectOption("tva");
  await expect(dialog.getByTestId("crm-quote-totals")).toContainText(/11[\s\u202f\u00a0]800/);
  await dialog.getByRole("button", { name: "Convertir en devis" }).click();
  await expect.poll(() => calls.length).toBe(1);
  const expected = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 45); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
  expect(calls[0].args).toMatchObject({ _opp_id: "o-usd", _customer_id: "c1", _valid_until: expected });
  expect(calls[0].args._lines).toHaveLength(1);
  expect(calls[0].args._lines[0]).toMatchObject({ description: LONG, tax_code_id: "tva" });
  expect(Number(calls[0].args._lines[0].unit_price)).toBe(10000);
});

test("perte avec motif, affaire close verrouillée puis rouverte avec motif", async ({ page }) => {
  const calls: { name: string; args: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities");
  let dialog = await open(page, LONG);
  await dialog.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Perdu" }).click();
  await expect(dialog.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await dialog.getByRole("combobox", { name: "Motif de perte" }).click();
  await page.getByRole("option", { name: "Prix" }).click();
  await dialog.getByLabel("Précision (facultative)").fill("10 % trop cher");
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => calls.at(-1)?.args).toEqual({ _data: { id: "o-usd", stage: "lost", probability: 0, lost_reason_code: "price", lost_reason: "10 % trop cher" } });
  // Enregistré : plus rien à perdre, la fiche se ferme sans question.
  await expect(dialog.getByRole("combobox", { name: "Motif de perte" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  dialog = await open(page, "Affaire perdue");
  await expect(dialog.getByTestId("crm-closed-notice")).toContainText("Motif : Prix — Trop élevé");
  await expect(dialog.getByLabel("Nom")).toBeDisabled();
  await dialog.getByRole("button", { name: "Rouvrir l'affaire" }).click();
  const ask = page.getByRole("dialog", { name: "Compléter l’action" });
  await ask.getByRole("textbox").fill("Client revenu");
  await ask.getByRole("button", { name: /Confirmer|Valider|OK/ }).click();
  await expect.poll(() => calls.at(-1)).toEqual({ name: "crm_opportunity_reopen", args: { _id: "o-perdue", _stage: "negotiation", _reason: "Client revenu" } });
});

test("affaire d'un collègue : montant masqué, ni montant ni responsable modifiables", async ({ page }) => {
  await seed(page, [], ["crm.view", "crm.create", "crm.edit"]);
  await page.goto("/crm/opportunities");
  const dialog = await open(page, "Affaire d'un collègue");
  await expect(dialog.getByLabel(/^Montant/)).toHaveValue("•••••");
  await expect(dialog.getByLabel(/^Montant/)).toBeDisabled();
  await dialog.getByRole("tab", { name: "Assignation" }).click();
  await expect(dialog.getByRole("combobox", { name: "Responsable" })).toBeDisabled();
});

test("règles de vente : seul le réglage changé part, avec la validité", async ({ page }) => {
  const calls: { name: string; args: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/settings");
  const card = page.getByTestId("crm-rules");
  await expect(card.getByRole("button", { name: "Enregistrer les règles" })).toBeDisabled();
  await card.getByRole("switch", { name: "Motif de perte obligatoire" }).click();
  await card.getByLabel("Validité d'un devis (jours)").fill("400");
  await expect(card.getByRole("button", { name: "Enregistrer les règles" })).toBeDisabled();
  await card.getByLabel("Validité d'un devis (jours)").fill("60");
  await card.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect.poll(() => calls[0]?.args).toEqual({ _data: { lost_reason_required: false, quote_validity_days: 60 } });
});

test("sans le droit crm.settings, la page garde son titre et cache les règles", async ({ page }) => {
  await seed(page, [], ["crm.view"]);
  await page.goto("/crm/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Paramètres CRM" })).toBeVisible();
  await expect(page.getByTestId("crm-rules")).toHaveCount(0);
});
