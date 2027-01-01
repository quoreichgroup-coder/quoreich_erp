import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";

// CRM, lot 3 « Contacts et clients » (V712, V713) : commercial par nom, client du contact, proposition, fusion, anonymisation, import.
const OTHER = "00000000-0000-4000-8000-0000000000aa";
const contact = (id: string, over: Record<string, unknown> = {}) => ({ id, tenant_id: "t-1", full_name: `Contact ${id}`, email: null, phone: null, company: null, position: null,
  owner_id: null, customer_id: null, status: "active", source: null, tags: [], notes: null, anonymized_at: null, created_at: `2026-12-0${id.slice(1)}T10:00:00Z`, updated_at: "2026-12-01T10:00:00Z", ...over });
const contacts = [
  contact("c1", { full_name: "Awa Diop", email: "awa@exemple.invalid", company: "Forages du Sahel", phone: "+226 70 00 00 00", owner_id: OTHER }),
  contact("c2", { full_name: "Awa D.", email: "AWA@exemple.invalid", customer_id: "k1", owner_id: E2E_USER_ID, status: "inactive" }),
  contact("c3", { full_name: "Contact anonymisé", status: "archived", anonymized_at: "2026-12-05T10:00:00Z" }),
];
const proposal = { id: "p1", contact_id: "c1", contact_name: "Awa Diop", name: "Forages du Sahel", email: "awa@exemple.invalid", phone: null, address: "Kaya", tax_id: null, note: "Vu au salon",
  proposed_by_name: "Issa Ouédraogo", proposed_at: "2026-12-02T10:00:00Z", matches: [] as { id: string; name: string }[] };
type Call = { name: string; args: any };

async function seed(page: Page, { calls = [], matches = [], permissions = [...ALL_PERMISSIONS, "crm.settings", "customers.manage"], proposals = true }:
  { calls?: Call[]; matches?: { id: string; name: string }[]; permissions?: string[]; proposals?: boolean } = {}) {
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: crmLists() }));
  await page.route("**/rest/v1/rpc/crm_settings_get", (r) => r.fulfill({ json: { win_on_order: true, won_requires_quote: true, lost_reason_required: true, colleagues_visible: true, unique_contact_email: true, quote_validity_days: 30, cards_enabled: true, card_fields: ["position", "phone", "email", "address", "website"], card_website: null, card_template: "classic", card_color: "#0062db" } }));
  await page.route("**/rest/v1/rpc/crm_customer_proposals_read", (r) => r.fulfill({ json: { defaults: { credit_limit: 500000, payment_terms: 45, currency: null }, proposals: proposals ? [{ ...proposal, matches }] : [] } }));
  await page.route("**/rest/v1/customers?*", (r) => r.fulfill({ json: [{ id: "k1", name: "Énergie du Faso" }, { id: "k2", name: "Mines de Kaya" }] }));
  await page.route("**/rest/v1/profiles?*", (r) => new URL(r.request().url()).searchParams.has("id") ? r.fallback()
    : r.fulfill({ json: [{ id: OTHER, full_name: "Issa Ouédraogo", tenant_id: "t-1" }, { id: E2E_USER_ID, full_name: "Mariam Traoré", tenant_id: "t-1" }] }));
  await page.route("**/rest/v1/crm_contacts?*", (r) => {
    const method = r.request().method();
    if (method === "GET") return r.fulfill({ json: contacts });
    calls.push({ name: method, args: r.request().postDataJSON() });
    return r.fulfill({ json: [{ id: "c1" }, { id: "c2" }] });
  });
  for (const name of ["crm_customer_propose", "crm_customer_decide", "crm_contacts_merge", "crm_contact_anonymize"]) {
    await page.route(`**/rest/v1/rpc/${name}`, (r) => { calls.push({ name, args: r.request().postDataJSON() }); return r.fulfill({ json: "k1" }); });
  }
}
const fits = async (page: Page, width: number, what: string) => expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(width);

for (const width of [1440, 768, 390, 320]) {
  test(`contacts, fiche et clients à valider à ${width} px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 860 });
    await seed(page);
    await page.goto("/crm/contacts");
    await expect(page.getByRole("button", { name: "Awa Diop", exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`contacts-${width}.png`), fullPage: true });
    await fits(page, width, "liste");
    for (const name of ["Awa Diop", "Awa D."]) await page.getByRole("checkbox", { name: `Sélectionner ${name}`, exact: true }).check();
    await fits(page, width, "sélection");
    await page.getByRole("button", { name: "Awa Diop", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("combobox", { name: "Client" })).toHaveText("Prospect");
    await page.waitForTimeout(300); // fin de l'animation d'ouverture
    await page.screenshot({ path: info.outputPath(`fiche-${width}.png`) });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), "fiche").toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "Annuler" }).click();
    await page.getByRole("tab", { name: "Clients à valider (1)" }).click();
    await fits(page, width, "clients à valider");
    await page.getByRole("button", { name: "Traiter Forages du Sahel" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`validation-${width}.png`) });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), "validation").toBeLessThanOrEqual(1);
  });
}

test("liste : noms, client, filtre par commercial, doublons et affectation groupée", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls });
  await page.goto("/crm/contacts");
  const row = (name: string) => page.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
  await expect(row("Awa Diop")).toContainText("Issa Ouédraogo");
  await expect(row("Awa Diop")).toContainText("Prospect");
  await expect(row("Awa D.")).toContainText("Énergie du Faso");
  await expect(row("Awa D.")).toContainText("Inactif");
  await expect(page.getByText("1 e-mail sert à plusieurs contacts.")).toBeVisible();
  await page.getByRole("button", { name: "Voir les doublons" }).click();
  await expect(row("Contact anonymisé")).toHaveCount(0);
  await expect(row("Awa D.")).toBeVisible();
  await page.getByRole("button", { name: "Voir tous les contacts" }).click();
  await page.getByRole("combobox", { name: "Filtrer par commercial" }).click();
  await page.getByRole("option", { name: "Issa Ouédraogo" }).click();
  await expect(row("Awa D.")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Sélectionner Awa Diop" }).check();
  await page.getByRole("combobox", { name: "Affecter à…" }).click();
  await page.getByRole("option", { name: "Mariam Traoré" }).click();
  await expect.poll(() => calls).toEqual([{ name: "PATCH", args: { owner_id: E2E_USER_ID } }]);
});

test("fiche : le client se cherche sans accent, seule la saisie part", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls, proposals: false });
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Awa Diop", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Modifier le contact" });
  await dialog.getByRole("combobox", { name: "Client" }).click();
  await page.getByRole("combobox", { name: "Rechercher un client" }).fill("energie");
  await expect(page.getByRole("option")).toHaveText(["Énergie du Faso"]);
  await page.getByRole("option").click();
  await dialog.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => calls).toEqual([{ name: "PATCH", args: { customer_id: "k1" } }]);
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Contact anonymisé", exact: true }).click();
  await expect(dialog).toContainText("sa fiche ne se modifie plus");
  await expect(dialog.getByLabel("Nom complet *")).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
});

test("proposer un client : la fiche est préremplie depuis le contact", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls, proposals: false });
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Awa Diop", exact: true }).click();
  await page.getByRole("button", { name: "Proposer comme client" }).click();
  const dialog = page.getByRole("dialog", { name: "Proposer un nouveau client" });
  await expect(dialog.getByLabel("Nom du client *")).toHaveValue("Forages du Sahel");
  await dialog.getByLabel("N° fiscal (IFU, NIF)").fill("IFU 1");
  await dialog.getByRole("button", { name: "Envoyer à la validation" }).click();
  await expect.poll(() => calls).toEqual([{ name: "crm_customer_propose", args: { _contact_id: "c1",
    _data: { name: "Forages du Sahel", email: "awa@exemple.invalid", phone: "+226 70 00 00 00", address: "", tax_id: "IFU 1", note: "" } } }]);
  await expect(dialog).toBeHidden();
});

test("valider : fiche créée avec les valeurs de la société, ou client ressemblant proposé d'abord, ou refus motivé", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls });
  await page.goto("/crm/contacts?tab=proposals");
  await page.getByRole("button", { name: "Traiter Forages du Sahel" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "Créer la fiche client" })).toBeChecked();
  await expect(dialog.getByLabel("Délai de paiement (jours)")).toHaveValue("45");
  await dialog.getByLabel("Délai de paiement (jours)").fill("400");
  await expect(dialog.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  await dialog.getByLabel("Délai de paiement (jours)").fill("30");
  await dialog.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => calls[0]?.args).toMatchObject({ _id: "p1", _decision: "create", _customer_id: null, _data: { name: "Forages du Sahel", address: "Kaya", credit_limit: 500000, payment_terms: 30, currency: null } });

  await page.getByRole("button", { name: "Traiter Forages du Sahel" }).click();
  await dialog.getByRole("radio", { name: "Refuser" }).click();
  await expect(dialog.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  await dialog.getByLabel("Motif du refus *").fill("Déjà connu");
  await dialog.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => calls[1]?.args).toMatchObject({ _decision: "reject", _reason: "Déjà connu" });

  await seed(page, { calls, matches: [{ id: "k1", name: "Énergie du Faso" }] });
  await page.reload();
  await expect(page.getByText("Ressemble à : Énergie du Faso")).toBeVisible();
  await page.getByRole("button", { name: "Traiter Forages du Sahel" }).click();
  await expect(dialog.getByRole("radio", { name: "Rattacher à un client existant" })).toBeChecked();
  await dialog.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => calls[2]?.args).toMatchObject({ _decision: "link", _customer_id: "k1" });
});

test("sans le droit de gérer les clients, la validation est fermée et expliquée", async ({ page }) => {
  await seed(page, { permissions: ["crm.view", "crm.create", "crm.edit"] });
  await page.goto("/crm/contacts?tab=proposals");
  await expect(page.getByText("La validation demande le droit de gérer les fiches clients.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Traiter Forages du Sahel" })).toBeDisabled();
});

test("fusionner garde la fiche rattachée au client ; anonymiser demande un motif", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls });
  await page.goto("/crm/contacts");
  for (const name of ["Awa Diop", "Awa D."]) await page.getByRole("checkbox", { name: `Sélectionner ${name}`, exact: true }).check();
  await page.getByRole("button", { name: "Fusionner" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: /Awa D\./ })).toBeChecked();
  await dialog.getByRole("button", { name: "Fusionner" }).click();
  await expect.poll(() => calls).toEqual([{ name: "crm_contacts_merge", args: { _keep: "c2", _others: ["c1"] } }]);
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Awa Diop", exact: true }).click();
  await page.getByRole("button", { name: "Anonymiser" }).click();
  const ask = page.getByRole("dialog").filter({ hasText: "sans retour possible" });
  await ask.getByRole("textbox").fill("Demande de la personne");
  await ask.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => calls[1]).toEqual({ name: "crm_contact_anonymize", args: { _id: "c1", _reason: "Demande de la personne" } });
});

test("import : les e-mails déjà pris sont signalés avant l'envoi", async ({ page }) => {
  await seed(page);
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[type="file"]').setInputFiles({ name: "c.csv", mimeType: "text/csv", buffer: Buffer.from("nom,email\nNouvelle,awa@exemple.invalid\nLibre,libre@exemple.invalid", "utf8") });
  await expect(dialog.getByText(/Email déjà utilisé par Awa/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Importer 1 contact(s)" })).toBeEnabled();
});

test("en anglais : rien ne reste en français", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_language_context", (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr",
    user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.route("**/rest/v1/languages?*", (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  await seed(page);
  await page.goto("/crm/contacts?tab=proposals");
  await page.getByRole("button", { name: "Process Forages du Sahel" }).click();
  await expect(page.getByRole("radio", { name: "Create the customer record" })).toBeChecked();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("tab", { name: "Contacts", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Filter by sales rep" })).toHaveText("All sales reps");
  await page.getByRole("button", { name: "Awa Diop", exact: true }).click();
  await expect(page.getByRole("button", { name: /Change the customer proposal/ })).toBeVisible();
});
