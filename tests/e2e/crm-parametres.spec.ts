import { readFile } from "node:fs/promises";
import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";

// CRM, lot 2 « Paramètres » : étapes, sources, motifs et types d'activité de la société (V710), numéro d'affaire (V711).
const deal = { id: "o1", tenant_id: "t-1", opportunity_number: "AFF-2026-00007", name: "Forage de Kaya", contact_id: null, customer_id: null, converted_quotation_id: null,
  conversion_link_verified: false, stage: "visite", probability: 45, expected_close_date: null, owner_id: E2E_USER_ID, status: "open", notes: null, currency: "XOF", company_currency: "XOF",
  amount: 1000, base_amount: 1000, amount_visible: true, rate_missing: false, lost_reason_code: null, lost_reason: null, closed_at: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
const lists = () => {
  const l = crmLists();
  l.stage.rows.splice(1, 0, { code: "visite", label: "Visite sur site", standard: false, is_active: false, probability: 45 });
  l.activity_type.rows.push({ code: "demo", label: "Démonstration", standard: false, is_active: true, probability: null });
  return l;
};
type Call = { name: string; args: any };

async function seed(page: Page, calls: Call[] = [], refusal?: string) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions: [...ALL_PERMISSIONS, "crm.settings"] } }));
  await page.route("**/rest/v1/rpc/crm_opportunities_read", (r) => r.fulfill({ json: [deal] }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: lists() }));
  await page.route("**/rest/v1/rpc/crm_settings_get", (r) => r.fulfill({ json: { win_on_order: true, won_requires_quote: true, lost_reason_required: true, colleagues_visible: true, unique_contact_email: true, quote_validity_days: 30, cards_enabled: true, card_fields: ["position", "phone", "email", "address", "website"], card_website: null, card_template: "classic", card_color: "#0062db" } }));
  for (const name of ["crm_opportunity_save", "crm_opportunities_bulk", "crm_list_save"]) {
    await page.route(`**/rest/v1/rpc/${name}`, (r) => {
      calls.push({ name, args: r.request().postDataJSON() });
      return refusal ? r.fulfill({ status: 400, json: { code: "QG100", message: refusal } }) : r.fulfill({ json: name === "crm_list_save" ? lists() : "o1" });
    });
  }
}

for (const width of [1440, 768, 390, 320]) {
  test(`les listes se règlent à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 860 });
    await seed(page);
    await page.goto("/crm/settings");
    const card = page.getByTestId("crm-lists");
    await expect(card.getByRole("textbox", { name: "Libellé 2" })).toHaveValue("Visite sur site");
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`crm-listes-${width}.png`) });
    for (const tab of ["Étapes", "Sources", "Motifs de perte", "Types d'activité"]) {
      await card.getByRole("tab", { name: tab }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(width);
      expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth), tab).toBeLessThanOrEqual(1);
      const cut = await card.getByRole("textbox").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length);
      expect(cut, `${tab} : libellés coupés`).toBe(0);
    }
  });
}

test("ajouter, ordonner, désactiver et supprimer : la liste entière part avec son empreinte", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, calls);
  await page.goto("/crm/settings");
  const card = page.getByTestId("crm-lists");
  const save = card.getByRole("button", { name: "Enregistrer la liste" });
  await expect(save).toBeDisabled();
  await expect(card.getByRole("switch", { name: "Gagné : active" })).toBeDisabled();
  await expect(card.getByRole("spinbutton", { name: "Probabilité de Perdu" })).toBeDisabled();
  await card.getByRole("button", { name: "Ajouter" }).click();
  await expect(card.getByRole("alert")).toHaveText("Chaque valeur doit avoir un libellé.");
  await expect(save).toBeDisabled();
  await card.getByRole("textbox", { name: "Libellé 6" }).fill("Accord oral");
  await card.getByRole("spinbutton", { name: "Probabilité de Accord oral" }).fill("90");
  await card.getByRole("button", { name: "Descendre Prospect" }).click();
  await card.getByRole("switch", { name: "Qualifié : active" }).click();
  await card.getByRole("button", { name: "Supprimer Proposition" }).click();
  await save.click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toEqual({ name: "crm_list_save", args: { _kind: "stage", _seen: "s-stage", _rows: [
    { code: "visite", label: "Visite sur site", is_active: false, probability: 45 }, { code: "lead", label: "", is_active: true, probability: 10 },
    { code: "qualified", label: "", is_active: false, probability: 30 }, { code: "negotiation", label: "", is_active: true, probability: 80 },
    { label: "Accord oral", is_active: true, probability: 90 }, { code: "won", label: "", is_active: true, probability: 100 }, { code: "lost", label: "", is_active: true, probability: 0 }] } });
  await expect(page.getByText("Liste enregistrée")).toBeVisible();
  await expect(save).toBeDisabled();
});

test("un refus de la base se lit et la saisie reste", async ({ page }) => {
  await seed(page, [], "« Prix » est déjà utilisé : désactivez cette valeur au lieu de la supprimer");
  await page.goto("/crm/settings");
  const card = page.getByTestId("crm-lists");
  await card.getByRole("tab", { name: "Motifs de perte" }).click();
  await card.getByRole("button", { name: "Supprimer Prix" }).click();
  await card.getByRole("button", { name: "Enregistrer la liste" }).click();
  await expect(page.getByText(/est déjà utilisé : désactivez/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Supprimer Prix" })).toHaveCount(0);
  await card.getByRole("button", { name: "Annuler" }).click();
  await expect(card.getByRole("button", { name: "Supprimer Prix" })).toBeVisible();
});

test("pipeline : étape désactivée encore occupée, numéro, motif choisi, export", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities");
  await expect(page.getByText("Visite sur site")).toBeVisible();
  await expect(page.getByText("AFF-2026-00007")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csv = await readFile((await (await download).path())!, "utf8");
  expect(csv).toMatch(/AFF-2026-00007"?;"?Forage de Kaya"?;"?Visite sur site/);

  await page.getByRole("checkbox", { name: /Forage de Kaya/ }).check();
  await page.getByRole("combobox", { name: "Changer l’étape de la sélection" }).click();
  await expect(page.getByRole("option", { name: "Visite sur site" })).toHaveCount(0);
  await page.getByRole("option", { name: "Perdu" }).click();
  const ask = page.getByRole("dialog", { name: "Motif de perte" });
  await expect(ask.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  await ask.getByRole("combobox").click();
  await page.getByRole("option", { name: "Concurrent choisi" }).click();
  await ask.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => calls[0]).toEqual({ name: "crm_opportunities_bulk", args: { _ids: ["o1"], _patch: { stage: "lost", lost_reason_code: "competitor" } } });
});

test("nouvelle affaire et activité : valeurs de la société proposées", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities");
  await page.getByRole("button", { name: "Nouvelle", exact: true }).click();
  const create = page.getByRole("dialog");
  await expect(create.locator("#crm-opportunity-stage")).toHaveText("Prospect");
  await expect(create.locator("#crm-opportunity-probability")).toHaveValue("10");
  await create.locator("#crm-opportunity-stage").click();
  await expect(page.getByRole("option")).toHaveText(["Prospect", "Qualifié", "Proposition", "Négociation"]);
  await page.getByRole("option", { name: "Négociation" }).click();
  await expect(create.locator("#crm-opportunity-probability")).toHaveValue("80");
  await create.locator("#crm-opportunity-name").fill("Pompe");
  await create.getByRole("button", { name: "Créer l’opportunité" }).click();
  await expect.poll(() => calls[0]?.args._data).toMatchObject({ name: "Pompe", stage: "negotiation", probability: 80 });
  await expect(create).toBeHidden();

  await page.getByRole("button", { name: "Forage de Kaya", exact: true }).click();
  const detail = page.getByRole("dialog");
  await detail.getByRole("tab", { name: /Activités/ }).click();
  await detail.getByRole("combobox", { name: "Type de la nouvelle activité" }).click();
  await expect(page.getByRole("option")).toHaveText(["Tâche", "Appel", "Réunion", "Démonstration"]);
});

test("en anglais : valeurs de départ traduites, valeurs de la société inchangées", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_language_context", (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr",
    user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.route("**/rest/v1/languages?*", (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  await seed(page);
  await page.goto("/crm/settings");
  const card = page.getByTestId("crm-lists");
  await expect(card.getByText("Company lists")).toBeVisible();
  await expect(card.getByRole("textbox", { name: "Label 3" })).toHaveValue("Qualified");
  await expect(card.getByRole("textbox", { name: "Label 2" })).toHaveValue("Visite sur site");
  await card.getByRole("tab", { name: "Loss reasons" }).click();
  await expect(card.getByRole("textbox", { name: "Label 1" })).toHaveValue("Price");
});
