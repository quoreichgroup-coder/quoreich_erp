import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";

// CRM, lot 4 : listes, panneaux, adresses et liens au standard commun.
const LONG = "Renouvellement du contrat de fourniture de matériels agricoles et industriels du Sahel";
const OTHER = "11111111-1111-4111-8111-111111111111";
const deal = { tenant_id: "t-1", lost_reason_code: null, lost_reason: null, contact_id: "k1", customer_id: "c1", converted_quotation_id: null, conversion_link_verified: false, probability: 60,
  expected_close_date: "2027-01-31", owner_id: E2E_USER_ID, owner_name: "Issa Ouédraogo", customer_name: "Énergie du Faso", contact_name: "Awa Diop", status: "open", notes: null, currency: "XOF",
  company_currency: "XOF", amount_visible: true, rate_missing: false, closed_at: null, created_by: E2E_USER_ID, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
const deals = () => [
  { ...deal, id: "o1", opportunity_number: "AFF-2026-00001", name: LONG, stage: "proposal", amount: 9000, base_amount: 9000 },
  { ...deal, id: "o2", opportunity_number: "AFF-2026-00002", name: "Forage de Kaya", stage: "qualified", amount: 1000, base_amount: 1000, owner_id: OTHER, owner_name: "Mariam Traoré", customer_name: null },
  { ...deal, id: "o3", opportunity_number: "AFF-2026-00003", name: "Pompe perdue", stage: "lost", status: "closed", amount: 500, base_amount: 500, closed_at: "2026-12-10T09:00:00Z" },
  { ...deal, id: "o4", opportunity_number: "AFF-2026-00004", name: "Vieille affaire", stage: "proposal", status: "archived", amount: 700, base_amount: 700 },
];
const contacts = () => Array.from({ length: 17 }, (_, i) => ({ id: `k${i + 1}`, tenant_id: "t-1", full_name: i ? `Contact ${String(i + 1).padStart(2, "0")}` : "Awa Diop", email: `k${i + 1}@example.test`, phone: "+22670000000",
  company: "Énergie du Faso", position: null, owner_id: E2E_USER_ID, customer_id: null, status: "active", source: null, tags: [], notes: null, anonymized_at: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" }));
const activity = { tenant_id: "t-1", contact_id: null, notes: null, completed_at: null, assigned_to: E2E_USER_ID, created_by: E2E_USER_ID, created_at: "2026-12-01T10:00:00Z", type: "call" };
const reminders = () => [
  { ...activity, id: "a1", opportunity_id: "o1", subject: "Rappeler pour le devis", due_at: "2020-01-05T09:00:00Z" },
  { ...activity, id: "a2", opportunity_id: null, contact_id: "k1", subject: "Souhaiter la bonne année", due_at: "2099-01-05T09:00:00Z" },
];
const stageChanges = () => [
  { ...activity, id: "s1", type: "stage_change", opportunity_id: "o1", subject: "Étape : Qualifié → Proposition", due_at: null },
  { ...activity, id: "s2", type: "stage_change", opportunity_id: "disparue", subject: "Étape : Prospect → Qualifié", due_at: null },
];

async function seed(page: Page, calls: { url: string; body: any }[] = [], permissions = [...ALL_PERMISSIONS, "crm.settings", "sales.create"]) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/rpc/crm_opportunities_read", (r) => r.fulfill({ json: deals() }));
  await page.route("**/rest/v1/rpc/crm_settings_get", (r) => r.fulfill({ json: { win_on_order: true, won_requires_quote: true, lost_reason_required: true, colleagues_visible: true, unique_contact_email: true, quote_validity_days: 45, cards_enabled: true, card_fields: ["position", "phone", "email", "address", "website"], card_website: null, card_template: "classic", card_color: "#0062db" } }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: crmLists() }));
  await page.route("**/rest/v1/rpc/crm_opportunit*_save", async (r) => { calls.push({ url: "save", body: r.request().postDataJSON() }); await new Promise((done) => setTimeout(done, 700)); return r.fulfill({ json: "ok" }); });
  await page.route("**/rest/v1/rpc/crm_opportunities_bulk", (r) => { calls.push({ url: "bulk", body: r.request().postDataJSON() }); return r.fulfill({ json: 1 }); });
  await page.route("**/rest/v1/crm_contacts?*", (r) => r.fulfill({ json: contacts() }));
  await page.route("**/rest/v1/rpc/crm_customer_proposals_read", (r) => r.fulfill({ json: { defaults: { credit_limit: 0, payment_terms: 30, currency: "XOF" }, proposals: [] } }));
  await page.route("**/rest/v1/customers?*", (r) => r.fulfill({ json: [{ id: "c1", name: "Énergie du Faso" }] }));
  await page.route("**/rest/v1/crm_activities?*", (r) => {
    if (r.request().method() === "PATCH") { calls.push({ url: r.request().url(), body: r.request().postDataJSON() }); return r.fulfill({ json: [{ id: "a1" }] }); }
    const url = decodeURIComponent(r.request().url());
    return r.fulfill({ json: url.includes("type=in.") ? stageChanges() : url.includes("due_at=not") ? reminders() : [] });
  });
  await page.route("**/rest/v1/crm_role_audit?*", (r) => r.fulfill({ json: [{ id: "r1", tenant_id: "t-1", created_at: "2026-12-02T10:00:00Z", target_user_id: OTHER, role: "crm_manager", action: "grant", performed_by: E2E_USER_ID, reason: "Promotion" }] }));
  await page.route("**/rest/v1/profiles?*", (r) => r.request().headers().accept?.includes("vnd.pgrst.object") ? r.fallback()
    : r.fulfill({ json: [{ id: E2E_USER_ID, tenant_id: "t-1", full_name: "Issa Ouédraogo" }, { id: OTHER, tenant_id: "t-1", full_name: "Mariam Traoré" }] }));
}
const deals$ = (page: Page) => page.getByTestId("crm-opportunity-row");

for (const width of [1440, 768, 390, 320]) {
  test(`écrans CRM sans débordement ni défaut d'accès à ${width} px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 860 });
    await seed(page);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const screens: [string, string][] = [
      ["/crm", "Pipeline complet"], ["/crm/opportunities?view=board", "Pompe perdue"], ["/crm/opportunities?view=list", "Pompe perdue"], ["/crm/contacts", "Awa Diop"],
      ["/crm/reminders?tab=overdue", "Rappeler pour le devis"], ["/crm/control", "Mariam Traoré"], ["/crm/control?tab=stages", "Affaire supprimée"],
      ["/crm/opportunities?opp=o1", "Assignation"], ["/crm/contacts?contact=k1", "Nom complet *"],
    ];
    for (const [path, seen] of screens) {
      await page.goto(path);
      const scope = /opp=|contact=/.test(path) ? "[role=dialog]" : "main";
      await expect(page.locator(scope), `${path} ${errors.join(" | ")}`).toContainText(seen);
      if (/opp=|contact=/.test(path)) {
        const panel = page.getByRole("dialog");
        await expect.poll(async () => { const b = await panel.boundingBox(); return b ? b.x >= -1 && b.x + b.width <= width + 1 : false; }).toBe(true);
        expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth), path).toBeLessThanOrEqual(1);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
      const axe = await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect.soft(axe.violations.map((v) => `${path} ${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} ${n.any.concat(n.all, n.none).map((c) => c.message).join(" ")}`).slice(0, 3).join(" ; ")}`)).toEqual([]);
      await page.screenshot({ path: info.outputPath(`${path.replace(/\W+/g, "-")}-${width}.png`), fullPage: !/opp=|contact=/.test(path) });
    }
    expect(errors).toEqual([]);
  });
}

test("liste des affaires : recherche sans accent, état, étape, total et export des lignes affichées", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/opportunities");
  await expect(page.getByRole("button", { name: "Pipeline", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  await expect(page).toHaveURL(/view=list/);
  await expect(deals$(page)).toHaveCount(4);
  // L'affaire archivée est montrée mais ne compte pas.
  await expect(page.getByTestId("crm-list-total")).toContainText(/10[\s\u202f\u00a0]500/);
  await page.getByRole("combobox", { name: "Filtrer par état" }).click();
  await page.getByRole("option", { name: "En cours" }).click();
  await expect(deals$(page)).toHaveCount(2);
  await page.getByRole("searchbox", { name: /^Rechercher nom, numéro/ }).fill("energie renouvellement");
  await expect(deals$(page)).toHaveCount(1);
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csv = await readFile((await (await file).path())!, "utf8");
  expect(csv).toContain("AFF-2026-00001");
  expect(csv).toContain("Ouverte");
  expect(csv).not.toContain("AFF-2026-00002");
  await page.getByRole("searchbox", { name: /^Rechercher nom, numéro/ }).fill("introuvable");
  await expect(page.getByText("Aucune opportunité ne correspond à la recherche ou aux filtres.")).toBeVisible();
});

test("sélection : une ligne masquée par la recherche ne part pas avec l'action groupée", async ({ page }) => {
  const calls: { url: string; body: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities?view=list");
  await page.getByRole("checkbox", { name: "Sélectionner Forage de Kaya" }).check();
  await page.getByRole("checkbox", { name: `Sélectionner ${LONG}` }).check();
  await page.getByRole("searchbox", { name: /^Rechercher nom, numéro/ }).fill("kaya");
  await expect(page.getByTestId("crm-bulk")).toContainText("1 sélectionnée(s)");
  await page.getByRole("combobox", { name: "Changer l’étape de la sélection" }).click();
  await page.getByRole("option", { name: "Négociation" }).click();
  await expect.poll(() => calls).toEqual([{ url: "bulk", body: { _ids: ["o2"], _patch: { stage: "negotiation" } } }]);
  await expect(page.getByTestId("crm-bulk")).toHaveCount(0);
});

test("fiche d'affaire : adresse, saisie protégée, pièce introuvable, lien vers le contact", async ({ page }) => {
  const calls: { url: string; body: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/opportunities?view=list&opp=o2");
  const panel = page.getByRole("dialog").filter({ hasText: "AFF-2026-00002" });
  await expect(panel).toBeVisible();
  const ask = page.getByRole("alertdialog");
  await panel.getByLabel("Nom").fill("Forage de Kaya, tranche 2");
  await panel.getByRole("button", { name: "Fermer", exact: true }).click();
  await expect(ask).toContainText("ne sont pas enregistrées");
  await ask.getByRole("button", { name: "Annuler" }).click();
  await expect(panel.getByLabel("Nom")).toHaveValue("Forage de Kaya, tranche 2");
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => calls[0]?.body).toEqual({ _data: { id: "o2", name: "Forage de Kaya, tranche 2" } });
  // Enregistrée, la valeur n'est plus à perdre : la fermeture ne demande rien et rend le focus à la ligne.
  // La simulation relit l'ancien nom : il revient quand la saisie est vidée, donc enregistrée.
  await expect(panel.getByLabel("Nom")).toHaveValue("Forage de Kaya");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/opp=/);
  await expect(page.getByRole("button", { name: "Forage de Kaya", exact: true })).toBeFocused();

  await page.getByRole("button", { name: LONG }).click();
  await page.getByRole("tab", { name: "Assignation" }).click();
  await page.getByRole("button", { name: "Ouvrir la fiche du contact" }).click();
  await expect(page.getByRole("dialog", { name: "Modifier le contact" }).getByLabel("Nom complet *")).toHaveValue("Awa Diop");

  await page.goto("/crm/opportunities?opp=inconnue");
  await expect(page.getByText("Pièce associée indisponible dans la société active.")).toBeVisible();
});

test("contacts : quinze par page, recherche sur le client, fiche dans l'adresse", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/contacts");
  await expect(page.getByTestId("crm-contact-row")).toHaveCount(15);
  await page.getByRole("searchbox").fill("contact 17");
  await expect(page.getByTestId("crm-contact-row")).toHaveCount(1);
  // Un filtre de colonne compte aussi : l'export ne contient que ce qui reste affiché.
  await page.getByRole("searchbox").fill("");
  await page.getByTestId("grid-head-crm-contacts-email").click();
  await page.getByTestId("grid-menu-crm-contacts-email").getByRole("searchbox").first().fill("k17@");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("crm-contact-row")).toHaveCount(1);
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csv = await readFile((await (await file).path())!, "utf8");
  expect(csv).toContain("Contact 17");
  expect(csv).not.toContain("Contact 16");
  await page.getByRole("button", { name: "Contact 17", exact: true }).click();
  await expect(page).toHaveURL(/contact=k17/);
  await page.getByRole("dialog").getByRole("button", { name: "Annuler" }).click();
  await expect(page).not.toHaveURL(/contact=/);
});

test("rappels : retard, lien vers l'affaire, et marquage terminé", async ({ page }) => {
  const calls: { url: string; body: any }[] = [];
  await seed(page, calls);
  await page.goto("/crm/reminders");
  await expect(page.getByTestId("crm-reminder-row")).toContainText("Awa Diop");
  await page.getByRole("tab", { name: "En retard (1)" }).click();
  await expect(page).toHaveURL(/tab=overdue/);
  await page.getByRole("button", { name: "Marquer terminé : Rappeler pour le devis" }).click();
  await expect.poll(() => calls[0]?.body?.completed_at).toBeTruthy();
  await page.getByRole("link", { name: /AFF-2026-00001/ }).click();
  await expect(page.getByRole("dialog")).toContainText(LONG);
});

test("contrôle : noms et numéros, jamais d'identifiant technique ; masqués sans le droit", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/control");
  await expect(page.getByTestId("crm-audit-row")).toContainText("Mariam Traoré");
  await page.getByRole("tab", { name: /^Étapes/ }).click();
  await expect(page.getByRole("link", { name: `AFF-2026-00001 · ${LONG}` })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("disparue");
  await page.getByRole("button", { name: "Aperçu export" }).click();
  const file = page.waitForEvent("download");
  await page.getByRole("dialog").getByRole("button", { name: /CSV/ }).click();
  const csv = await readFile((await (await file).path())!, "utf8");
  expect(csv).toContain("Affaire supprimée");
  expect(csv).not.toContain("disparue");
});

test("tableau de bord : une étape ouvre la liste filtrée, avec le même nombre", async ({ page }) => {
  await seed(page);
  await page.goto("/crm");
  const stage = page.getByRole("link", { name: /^Proposition ?1$/ });
  await expect(stage).toHaveAttribute("href", /stage=proposal&state=open/);
  await stage.click();
  await page.getByRole("button", { name: "Liste", exact: true }).click();
  await expect(deals$(page)).toHaveCount(1);
  await expect(deals$(page)).toContainText(LONG);
});

test("en anglais : listes, filtres et rappels traduits", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_language_context", (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr",
    user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.route("**/rest/v1/languages?*", (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  await seed(page);
  await page.goto("/crm/opportunities?view=list");
  await expect(page.getByRole("combobox", { name: "Filter by state" })).toHaveText("State: all");
  await expect(deals$(page).first()).toContainText("Proposal");
  await page.goto("/crm/reminders?tab=overdue");
  await expect(page.getByRole("button", { name: "Mark as done: Rappeler pour le devis" })).toBeVisible();
});
