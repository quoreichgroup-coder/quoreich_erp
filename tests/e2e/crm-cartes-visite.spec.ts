import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
import { expect, test, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { E2E_USER_ID } from "./fixtures/session";
import { crmLists } from "../../src/test/crm-lists";
import { readCards } from "../../src/lib/vcard";

// CRM, lot 6 « Cartes de visite » (V714) : ma carte et son QR, carte d'un contact, lecture d'une carte reçue, réglages de la société.
const FIELDS = ["position", "phone", "email", "address", "website"];
const settings = { win_on_order: true, won_requires_quote: true, lost_reason_required: true, colleagues_visible: true, unique_contact_email: true, quote_validity_days: 30, cards_enabled: true, card_fields: FIELDS, card_website: "https://www.exemple.invalid", card_template: "classic", card_color: "#0062db" };
const mine = { full_name: "Mariam Traoré", company: "Société exemple SARL", position: "Responsable commerciale", phone: "+226 70 11 22 33", email: "mariam@exemple.invalid", address: "Avenue de la Paix, Ouagadougou", website: "https://www.exemple.invalid", fields: FIELDS, saved: false, template: "classic", color: "#0062db", logo: null as string | null };
const awa = { id: "c1", tenant_id: "t-1", full_name: "Awa Diop", email: "awa@exemple.invalid", phone: "+226 70 00 00 00", company: "Forages du Sahel", position: null, owner_id: E2E_USER_ID, customer_id: null, status: "active",
  source: null, tags: [], notes: "Note interne", anonymized_at: null, created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
type Call = { name: string; args: any };

async function seed(page: Page, { calls = [], card = mine, set = {}, permissions = [...ALL_PERMISSIONS, "crm.settings"] }: { calls?: Call[]; card?: object; set?: object; permissions?: string[] } = {}) {
  let current: object = card, rules: object = { ...settings, ...set };
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: [], permissions } }));
  await page.route("**/rest/v1/rpc/crm_lists_get", (r) => r.fulfill({ json: crmLists() }));
  await page.route("**/rest/v1/rpc/crm_customer_proposals_read", (r) => r.fulfill({ json: { defaults: {}, proposals: [] } }));
  await page.route("**/rest/v1/rpc/crm_settings_get", (r) => r.fulfill({ json: rules }));
  await page.route("**/rest/v1/rpc/crm_card_read", (r) => r.fulfill({ json: current }));
  await page.route("**/rest/v1/rpc/crm_settings_save", (r) => { const args = r.request().postDataJSON(); calls.push({ name: "settings", args }); rules = { ...rules, ...args._data }; return r.fulfill({ json: rules }); });
  await page.route("**/rest/v1/rpc/crm_card_save", (r) => { const args = r.request().postDataJSON(); calls.push({ name: "card", args }); current = { ...current, ...args._data, saved: true }; return r.fulfill({ json: current }); });
  await page.route("**/rest/v1/crm_contacts?*", (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: [awa] });
    calls.push({ name: r.request().method(), args: r.request().postDataJSON() });
    return r.fulfill({ status: 201, json: [{ id: "c9" }] });
  });
}
/** Lecteur de QR simulé : Chromium sur poste n'en a pas. `null` = navigateur sans lecteur. */
const reader = (page: Page, value: string | null) => page.addInitScript((text) => {
  const w = window as unknown as Record<string, unknown>;
  w.BarcodeDetector = text === null ? undefined : class { async detect() { return text ? [{ rawValue: text }] : []; } };
}, value);
const vcf = (name: string, body: string) => ({ name, mimeType: "text/vcard", buffer: Buffer.from(body) });
const received = "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Élodie Kaboré\r\nORG:Mines de Kaya\r\nTITLE:Acheteuse\r\nTEL;TYPE=CELL:+226 71 00 00 00\r\nEMAIL:elodie@exemple.invalid\r\nURL:https://mines.invalid\r\nEND:VCARD\r\n";
const fits = async (page: Page, width: number, what: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), what).toBeLessThanOrEqual(width);
  const dialog = page.getByRole("dialog").last();
  if (await dialog.count()) expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), what).toBeLessThanOrEqual(1);
};
const accessible = async (page: Page, scope: string) => expect((await new AxeBuilder({ page }).include(scope).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].target}`)).toEqual([]);

for (const width of [1440, 768, 390, 320]) {
  test(`cartes sans débordement ni défaut d'accès à ${width} px`, async ({ page }, info) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 860 });
    await reader(page, "");
    await seed(page);
    await page.goto("/crm/contacts");
    await page.getByRole("button", { name: "Ma carte" }).click();
    await expect(page.getByRole("img", { name: "QR code de la carte de Mariam Traoré" })).toBeVisible();
    await page.waitForTimeout(300); // fin de l'animation d'ouverture
    await page.screenshot({ path: info.outputPath(`ma-carte-${width}.png`) });
    await fits(page, width, "ma carte");
    await accessible(page, "[role=dialog]");
    await page.keyboard.press("Escape");
    await fits(page, width, "liste");
    await page.screenshot({ path: info.outputPath(`liste-${width}.png`) });
    await page.getByRole("button", { name: "Scanner une carte" }).click();
    await page.getByLabel("Choisir un fichier", { exact: true }).last().setInputFiles(vcf("deux.vcf", received + received.replace("Élodie Kaboré", "Awa D.").replace("elodie@", "AWA@")));
    await expect(page.getByText("2 cartes trouvées.")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: info.outputPath(`scanner-${width}.png`) });
    await fits(page, width, "scanner");
    await accessible(page, "[role=dialog]");
    await page.goto("/crm/settings");
    const card = page.getByTestId("crm-cards-settings");
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: info.outputPath(`reglages-${width}.png`) });
    await fits(page, width, "réglages");
    await accessible(page, "[data-testid=crm-cards-settings]");
  });
}

test("ma carte : rien à saisir, puis correction, fichier et image", async ({ page }, info) => {
  const calls: Call[] = [];
  await seed(page, { calls });
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Ma carte" }).click();
  const dialog = page.getByRole("dialog", { name: "Ma carte" });
  await expect(dialog).toContainText("Vérifiez ces informations");
  await expect(dialog.getByLabel("Fonction")).toHaveValue("Responsable commerciale");
  await dialog.getByLabel("Téléphone").fill("+226 76 00 00 00");
  await dialog.getByRole("button", { name: "Enregistrer ma carte" }).click();
  await expect.poll(() => calls).toEqual([{ name: "card", args: { _data: { position: "Responsable commerciale", phone: "+226 76 00 00 00", email: "mariam@exemple.invalid" } } }]);
  await expect(page.getByTestId("crm-card")).toContainText("+226 76 00 00 00");
  await expect(dialog).not.toContainText("Vérifiez ces informations");

  const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Fichier contact (.vcf)" }).click()]);
  expect(file.suggestedFilename()).toBe("mariam-traore.vcf");
  expect(readCards(await readFile(await file.path(), "utf8"))).toEqual([{ full_name: "Mariam Traoré", company: "Société exemple SARL", position: "Responsable commerciale", phone: "+226 76 00 00 00",
    email: "mariam@exemple.invalid", address: "Avenue de la Paix, Ouagadougou", website: "https://www.exemple.invalid" }]);
  const [image] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Image (recto et verso)" }).click()]);
  expect(image.suggestedFilename()).toBe("mariam-traore.png");
  await image.saveAs(info.outputPath("carte.png"));
  expect((await readFile(info.outputPath("carte.png"))).subarray(1, 4).toString()).toBe("PNG");
});

test("carte d'un contact : sans ses notes ; télécharger demande le droit d'exporter", async ({ page }) => {
  await seed(page, { permissions: ["crm.view", "crm.create", "crm.edit"] });
  await page.goto("/crm/contacts?contact=c1");
  await page.getByRole("button", { name: "QR code" }).click();
  const dialog = page.getByRole("dialog", { name: "Carte de Awa Diop" });
  await expect(dialog.getByRole("img", { name: "QR code de la carte de Awa Diop" })).toBeVisible();
  await expect(dialog).not.toContainText("Note interne");
  await expect(dialog.getByRole("button", { name: "Fichier contact (.vcf)" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Image (recto et verso)" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /PDF/ })).toHaveCount(0); // ni logo ni modèle de la société sur la carte d'une autre personne
});

/** Logo d'essai large, dessiné par le navigateur. */
const logoOf = (page: Page) => page.evaluate(() => {
  const c = Object.assign(document.createElement("canvas"), { width: 600, height: 200 }), g = c.getContext("2d")!;
  g.fillStyle = "#c8102e"; g.beginPath(); g.arc(100, 100, 90, 0, 7); g.fill();
  g.fillStyle = "#111827"; g.font = "bold 110px sans-serif"; g.fillText("SAHEL", 215, 140);
  return c.toDataURL("image/png");
});
for (const [template, color] of [["classic", "#0062db"], ["modern", "#c8102e"], ["elegant", "#d4a72c"]]) {
  test(`à imprimer, modèle ${template} : aperçu, PDF de l'imprimeur et planche A4`, async ({ page }, info) => {
    await seed(page, { card: { ...mine, template, color, logo: await logoOf(page) } });
    await page.goto("/crm/contacts");
    await page.getByRole("button", { name: "Ma carte" }).click();
    const dialog = page.getByRole("dialog", { name: "Ma carte" });
    const save = async (name: string, file: string) => {
      const [download] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name }).click()]);
      expect(download.suggestedFilename()).toBe(file);
      const path = info.outputPath(`${template}-${file}`);
      await download.saveAs(path);
      return readFile(path, "latin1");
    };
    const print = await save("PDF pour l'imprimeur", "mariam-traore-imprimeur.pdf");
    // 91 × 61 mm, coupe à 3 mm du bord, deux faces, polices jointes.
    expect(print.match(/\/Type \/Page\b/g)).toHaveLength(2);
    expect(print).toMatch(/\/MediaBox \[0 0 257\.9\d* 172\.9\d*\]/);
    expect(print.match(/\/TrimBox \[8\.5\d* 8\.5\d* 249\.4\d* 164\.4\d*\]/g)).toHaveLength(2);
    expect(print).toContain("CIDFontType2");
    const sheet = await save("PDF A4, 10 cartes", "mariam-traore-a4.pdf");
    expect(sheet.match(/\/Type \/Page\b/g)).toHaveLength(2);
    expect(sheet.length).toBeLessThan(1_500_000);
    await save("Image (recto et verso)", "mariam-traore.png");
    await page.getByTestId("crm-card-preview").screenshot({ path: info.outputPath(`${template}-apercu.png`) });
  });
}

test("à imprimer : nom hors de l'alphabet latin, logo illisible", async ({ page }, info) => {
  await seed(page, { card: { ...mine, full_name: "مريم تراوري", logo: "data:image/png;base64,iVBORw0KGgo=" } });
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Ma carte" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "PDF pour l'imprimeur" }).click()]);
  await download.saveAs(info.outputPath("arabe.pdf"));
  expect(await readFile(info.outputPath("arabe.pdf"), "latin1")).toContain("/Subtype /Image");
});

test("scanner : la fiche s'ouvre préremplie et ne s'enregistre qu'après vérification", async ({ page }) => {
  const calls: Call[] = [];
  await reader(page, received);
  await seed(page, { calls });
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Scanner une carte" }).click();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.locator("input[type=file]").setInputFiles({ name: "qr.png", mimeType: "image/png", buffer: png });
  const form = page.getByRole("dialog", { name: "Nouveau contact" });
  await expect(form.getByLabel("Nom complet *")).toHaveValue("Élodie Kaboré");
  await expect(form.getByLabel("Fonction")).toHaveValue("Acheteuse");
  expect(calls).toEqual([]);
  await form.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => calls.length).toBe(1);
  expect([calls[0].args].flat()[0]).toMatchObject({ full_name: "Élodie Kaboré", company: "Mines de Kaya", position: "Acheteuse", phone: "+226 71 00 00 00", email: "elodie@exemple.invalid", notes: "https://mines.invalid", owner_id: E2E_USER_ID });
});

test("scanner : e-mail déjà connu, code étranger, navigateur sans lecteur", async ({ page }) => {
  await reader(page, null);
  await seed(page);
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Scanner une carte" }).click();
  const dialog = page.getByRole("dialog", { name: "Scanner une carte" });
  await expect(dialog).toContainText("Ce navigateur ne lit pas les QR codes");
  await expect(dialog.getByRole("button", { name: "Ouvrir la caméra" })).toHaveCount(0);
  const input = page.locator("input[type=file]");
  await input.setInputFiles(vcf("x.vcf", "https://exemple.invalid"));
  await expect(dialog.getByRole("alert")).toContainText("ne contient pas de carte de visite");
  await input.setInputFiles(vcf("awa.vcf", "BEGIN:VCARD\nFN:A. Diop\nEMAIL:AWA@exemple.invalid\nEND:VCARD"));
  await expect(dialog).toContainText("AWA@exemple.invalid est déjà l'e-mail de Awa Diop.");
  await dialog.getByRole("button", { name: "Ouvrir sa fiche" }).click();
  await expect(page.getByRole("dialog", { name: "Modifier le contact" }).getByLabel("Nom complet *")).toHaveValue("Awa Diop");
  await expect(page).toHaveURL(/contact=c1/);
});

test("caméra : le code lu ouvre la fiche et la caméra s'éteint", async ({ page }) => {
  await reader(page, received);
  await page.addInitScript(() => {
    const w = window as unknown as { stopped: number };
    w.stopped = 0;
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => {
      const stream = document.createElement("canvas").captureStream();
      stream.getTracks().forEach((t) => { const stop = t.stop.bind(t); t.stop = () => { w.stopped++; stop(); }; });
      return stream;
    } } });
    HTMLMediaElement.prototype.play = async () => {};
  });
  await seed(page);
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "Scanner une carte" }).click();
  await page.getByRole("button", { name: "Ouvrir la caméra" }).click();
  await expect(page.getByRole("dialog", { name: "Nouveau contact" }).getByLabel("Nom complet *")).toHaveValue("Élodie Kaboré");
  expect(await page.evaluate(() => (window as unknown as { stopped: number }).stopped)).toBeGreaterThan(0);
});

test("réglages : informations montrées, site, puis cartes désactivées", async ({ page }) => {
  const calls: Call[] = [];
  await seed(page, { calls });
  await page.goto("/crm/settings");
  const card = page.getByTestId("crm-cards-settings");
  await card.getByLabel("Adresse").uncheck();
  await card.getByLabel("Site de la société").fill("www.autre.invalid");
  await card.getByLabel("Modèle").click();
  await page.getByRole("option", { name: "Élégant" }).click();
  await card.getByLabel("Couleur").fill("#c8102e");
  await expect(card.getByRole("img", { name: "Recto de la carte de Mariam Traoré" })).toBeVisible();
  await card.getByRole("button", { name: "Enregistrer les cartes" }).click();
  await expect.poll(() => calls[0]?.args).toEqual({ _data: { card_fields: ["position", "phone", "email", "website"], card_website: "www.autre.invalid", card_template: "elegant", card_color: "#c8102e" } });
  await expect(card.getByRole("button", { name: "Enregistrer les cartes" })).toBeDisabled();
  await card.getByLabel("Proposer les cartes de visite").click();
  await card.getByRole("button", { name: "Enregistrer les cartes" }).click();
  await expect.poll(() => calls[1]?.args).toEqual({ _data: { cards_enabled: false } });
  await page.goto("/crm/contacts?contact=c1");
  await expect(page.getByRole("dialog", { name: "Modifier le contact" })).toBeVisible();
  await expect(page.getByRole("button", { name: "QR code" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ma carte", includeHidden: true })).toHaveCount(0);
});

test("en anglais", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_language_context", (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr",
    user_language: "en", user_locale: "en-GB", tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  await page.route("**/rest/v1/languages?*", (r) => r.fulfill({ json: [{ code: "fr", label: "Français", direction: "ltr", default_locale: "fr-FR", is_source: true },
    { code: "en", label: "English", direction: "ltr", default_locale: "en-GB", is_source: false }] }));
  await seed(page);
  await page.goto("/crm/contacts");
  await page.getByRole("button", { name: "My card" }).click();
  await expect(page.getByRole("dialog", { name: "My card" })).toContainText("Check this information");
});
