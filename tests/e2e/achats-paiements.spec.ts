import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 6 des achats : conditions de paiement, paiements groupés, fichier et réponse de la banque (V625 à V628). */
const proposal = (o: object = {}) => ({ id: "p1", proposal_number: "PP-2026-0001", status: "draft", due_until: "2026-12-31", execution_date: "2026-12-30", bank_account_id: "b1", currency: "XOF", include_discounts: true,
  total_amount: 1656000, created_by: "u2", created_at: "2026-12-30T08:00:00Z", edited_by: [], submitted_by: null, approved_by: null, sent_by: null, decision_reason: null, version: 3, ...o });
const line = (id: string, number: string, supplier: string, o: object = {}) => ({ id, proposal_id: "p1", invoice_id: `i-${id}`, supplier_id: supplier, included: true, exclusion_code: null, exclusion_note: null, due_date: "2026-12-15",
  outstanding: 1000000, proposed_amount: 1000000, amount: 1000000, base_amount: 1000000, discount_amount: 0, withholding_amount: 0, cash_amount: 1000000, transfer_id: null, payment_id: null,
  invoice: { invoice_number: number, invoice_date: "2026-11-15" }, supplier: { name: supplier === "s1" ? "SONABEL Matériel" : "Sahel Transport" }, ...o });
const lines = [line("l1", "FF-101", "s1", { discount_amount: 20000, cash_amount: 980000 }), line("l2", "FF-102", "s2", { outstanding: 676000, amount: 676000, cash_amount: 676000 }),
  line("l3", "FF-103", "s2", { included: false, exclusion_code: "account_unverified" }), line("l4", "FF-104", "s1", { included: false, exclusion_code: "manual", exclusion_note: "Litige en cours" })];
const transfers = [{ id: "t1", line_number: 1, supplier_id: "s2", reference: "PP-2026-0001-001", beneficiary_name: "Sahel Transport", bank_name: "BOA", bank_swift: null, account_mask: "•••• 4321", amount: 676000, status: "pending", result_date: null, rejection_reason: null },
  { id: "t2", line_number: 2, supplier_id: "s1", reference: "PP-2026-0001-002", beneficiary_name: "SONABEL Matériel", bank_name: "Coris", bank_swift: null, account_mask: "•••• 9876", amount: 980000, status: "pending", result_date: null, rejection_reason: null }];
const term = { id: "c1", code: "30-70", label: "30 % à réception, 70 % à 60 jours", is_active: true, discount_pct: null, discount_days: null, lines: [{ line_no: 1, percentage: 30, days: 0, end_of_month: false }, { line_no: 2, percentage: 70, days: 60, end_of_month: false }] };
const format = { id: "f1", code: "boa", label: "Virements BOA", encoding: "UTF-8", separator: ";", header_row: true, date_format: "DD/MM/YYYY", decimal_separator: ",", amount_decimals: 0, is_active: true,
  columns: [{ header: "Compte", field: "bank_account" }, { header: "Montant", field: "amount" }, { header: "Ref", field: "reference" }], accounts: [{ bank_account_id: "b1" }] };
const supplier = { id: "s1", name: "SONABEL Matériel", country: "BF", currency: "XOF", status: "active", payment_terms: 30, payment_term_id: "c1" };
const settings = { tenant_id: "t-1", discount_enabled: false, discount_vat_adjust: false, payment_rounding_step: 1, payment_separation: "author_and_editors", approval_separation: "author_and_editors" };

async function stub(page: Page, rows: Record<string, unknown>, permissions = [...ALL_PERMISSIONS, "ap.pay", "ap.pay_approve", "ap.invoice", "ap.settings", "suppliers.view_bank", "suppliers.manage"]) {
  const all: Record<string, unknown> = { ap_payment_proposals: [proposal()], ap_payment_proposal_lines: lines, ap_payment_transfers: transfers, ap_payment_terms: [term], ap_transfer_formats: [format], suppliers: [supplier],
    bank_accounts: [{ id: "b1", name: "BOA principal", currency: "XOF", account_type: "bank", is_active: true, is_default: true, balance: 5000000, opening_balance: 0 }], ...rows };
  for (const [table, json] of Object.entries(all)) await page.route(`**/rest/v1/${table}?*`, (r) => r.request().method() === "GET"
    ? r.fulfill({ json, headers: { "content-range": `0-${(json as unknown[]).length - 1}/${(json as unknown[]).length}`, "access-control-expose-headers": "content-range" } }) : r.fallback());
  await page.route("**/rest/v1/ap_general_settings?*", (r) => r.fulfill({ json: r.request().method() === "PATCH" ? [settings] : settings }));
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions } }));
}
/** Appels d'une fonction de la base, avec leur réponse simulée. */
async function calls(page: Page, name: string, json: unknown) {
  const sent: any[] = [];
  await page.route(`**/rest/v1/rpc/${name}`, (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json }); });
  return sent;
}
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page, where = '[role="dialog"]') => expect((await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
const PAGE = "/payables/transactions?tab=proposals";

for (const width of [390, 768, 1440]) test(`préparer à ${width}px : factures retenues, écartées avec leur raison, soumission`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await stub(page, {});
  const created = await calls(page, "create_ap_payment_proposal", "p1"), changed = await calls(page, "set_ap_payment_proposal_line", 4), acted = await calls(page, "ap_payment_proposal_action", 4);
  await page.goto(PAGE);
  await expect(page.getByTestId("ap-proposal-row")).toBeVisible();
  await accessible(page, "main");
  await page.getByRole("button", { name: "Préparer un paiement groupé" }).click();
  await expect(page.getByRole("dialog").getByLabel("Compte bancaire")).toHaveValue("b1");
  await accessible(page);
  await page.getByRole("button", { name: "Proposer les factures" }).click();
  await expect(page).toHaveURL(/proposal=p1/);
  expect(created[0]._data).toMatchObject({ bank_account_id: "b1", currency: null });
  expect(created[0]._data.request_id).toMatch(/^[0-9a-f-]{36}$/);
  const panel = page.getByTestId("ap-proposal");
  await expect(panel.getByTestId("ap-proposal-kept-row")).toHaveCount(2);
  await expect(panel.getByTestId("ap-proposal-excluded-row").filter({ hasText: "FF-103" })).toContainText("Compte bancaire à valider par une autre personne");
  await expect(panel.getByTestId("ap-proposal-excluded-row").filter({ hasText: "FF-104" })).toContainText("Litige en cours");
  await expect(panel.getByTestId("ap-proposal-total")).toContainText(/1[\s\u202f]656[\s\u202f]000 XOF/);
  await page.screenshot({ path: info.outputPath(`preparation-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await panel.getByRole("button", { name: "Écarter FF-102" }).click();
  await page.getByLabel("Motif (obligatoire)").fill("Marchandise contestée");
  await page.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => changed.length).toBe(1);
  expect(changed[0]).toEqual({ _line_id: "l2", _included: false, _amount: null, _note: "Marchandise contestée", _expected_version: 3 });
  await panel.getByRole("button", { name: "Changer le montant de FF-101" }).click();
  await page.getByLabel("Montant payé (XOF)").fill("2000000");
  await expect(page.getByRole("button", { name: "Confirmer" })).toBeDisabled();
  await page.getByLabel("Montant payé (XOF)").fill("400000,5");
  await page.getByRole("button", { name: "Confirmer" }).click();
  await expect.poll(() => changed.at(-1)._amount).toBe(400000.5);
  await panel.getByRole("button", { name: "Soumettre à l'approbation" }).click();
  await expect.poll(() => acted.at(-1)).toEqual({ _id: "p1", _action: "submit", _reason: null, _expected_version: 3 });
  await page.goBack();
  await expect(panel).toHaveCount(0);
});

test("approuver : le préparateur ne le peut pas, une autre personne oui ; sans droit, l'onglet n'existe pas", async ({ page }) => {
  await stub(page, { ap_payment_proposals: [proposal({ status: "submitted" })] });
  const acted = await calls(page, "ap_payment_proposal_action", 4);
  await page.goto(`${PAGE}&proposal=p1`);
  await page.getByTestId("ap-proposal").getByRole("button", { name: "Approuver" }).click();
  await expect.poll(() => acted.length).toBe(1);
  const me = await page.evaluate(() => { for (const v of Object.values(localStorage)) { try { const id = JSON.parse(v)?.user?.id; if (id) return id; } catch { /* autre clé */ } } return null; });
  await stub(page, { ap_payment_proposals: [proposal({ status: "submitted", created_by: me })] });
  await page.reload();
  await expect(page.getByTestId("ap-proposal-next")).toContainText("une autre personne doit l'approuver");
  await expect(page.getByTestId("ap-proposal").getByRole("button", { name: "Approuver" })).toHaveCount(0);
  await stub(page, {}, ["ap.invoice"]);
  await page.goto("/payables/transactions");
  await expect(page.getByRole("tab", { name: "Règlements" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Paiements groupés" })).toHaveCount(0);
});

test("transmettre : fichier de la banque quand elle a un modèle, ordre imprimé sinon", async ({ page }) => {
  await stub(page, { ap_payment_proposals: [proposal({ status: "approved", approved_by: "u3" })] });
  const file = await calls(page, "generate_ap_payment_file", { file_name: "PP-2026-0001.csv", encoding: "UTF-8", content: "Compte;Montant\r\nBF042;980000\r\n", sha256: "x" });
  await page.goto(`${PAGE}&proposal=p1`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Créer le fichier bancaire" }).click();
  const got = await download;
  expect(got.suggestedFilename()).toBe("PP-2026-0001.csv");
  expect(readFileSync(await got.path(), "utf8")).toContain("BF042;980000");
  expect(file).toEqual([{ _id: "p1", _expected_version: 3 }]);
  await stub(page, { ap_payment_proposals: [proposal({ status: "approved", approved_by: "u3" })], ap_transfer_formats: [] });
  await calls(page, "ap_transfer_order", [{ reference: "PP-2026-0001-001", beneficiary_name: "Sahel Transport", bank_name: "BOA", bank_swift: null, account: "BF042 01001 0123456789 77", amount: 676000 }]);
  await page.reload();
  const pdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Imprimer l'ordre de virement" }).click();
  expect(readFileSync(await (await pdf).path()).subarray(0, 4).toString()).toBe("%PDF");
  await expect(page.getByRole("button", { name: "Marquer transmis à la banque" })).toBeVisible();
  await stub(page, { ap_payment_proposals: [proposal({ status: "approved", approved_by: "u3" })] }, ["ap.pay"]);
  await page.reload();
  await expect(page.getByText("il faut aussi le droit de voir les comptes bancaires")).toBeVisible();
  await expect(page.getByRole("button", { name: /Créer le fichier|Marquer transmis/ })).toHaveCount(0);
});

for (const width of [390, 1440]) test(`réponse de la banque à ${width}px : fichier lu, rejet motivé, enregistrement`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await stub(page, { ap_payment_proposals: [proposal({ status: "sent", approved_by: "u3" })] });
  const results = await calls(page, "record_ap_transfer_results", { paid: 1, rejected: 1 });
  await page.goto(`${PAGE}&proposal=p1`);
  const panel = page.getByTestId("ap-proposal");
  await expect(panel.getByRole("button", { name: /Enregistrer 0/ })).toBeDisabled();
  await panel.locator('input[type="file"]').setInputFiles({ name: "retour.csv", mimeType: "text/csv", buffer: Buffer.from("Référence;Statut;Motif\nPP-2026-0001-001;REJETE;\nPP-2026-0001-002;Exécuté;\nAUTRE;Exécuté;\n") });
  await expect(panel.getByRole("status").filter({ hasText: "2 réponse(s) lue(s), 1 ligne(s)" })).toBeVisible();
  await panel.getByLabel("Motif du rejet de PP-2026-0001-001").fill("");
  await expect(panel.getByRole("button", { name: "Enregistrer 2 réponses" })).toBeDisabled();
  await panel.getByLabel("Motif du rejet de PP-2026-0001-001").fill("Compte clos");
  await page.screenshot({ path: info.outputPath(`reponse-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await panel.getByRole("button", { name: "Enregistrer 2 réponses" }).click();
  await expect.poll(() => results.length).toBe(1);
  expect(results[0]._results).toEqual([{ transfer_id: "t1", status: "rejected", reason: "Compte clos" }, { transfer_id: "t2", status: "paid" }]);
  await expect(page.locator("[data-sonner-toast]")).toContainText("1 virement(s) payé(s), 1 rejeté(s)");
});

for (const width of [390, 1440]) test(`réglages à ${width}px : condition en deux échéances, escompte, modèle de banque`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  await stub(page, {});
  const terms = await calls(page, "save_ap_payment_term", "c2"), formats = await calls(page, "save_ap_transfer_format", "f2");
  const saved: any[] = [];
  await page.route("**/rest/v1/ap_general_settings?*", (r) => { if (r.request().method() !== "PATCH") return r.fallback(); saved.push(r.request().postDataJSON()); return r.fulfill({ json: [settings] }); });
  await page.goto("/payables/settings?tab=payment");
  await expect(page.getByTestId("ap-term-row")).toContainText("30 % à 0 jour + 70 % à 60 jours");
  await accessible(page, "main");
  await page.getByRole("button", { name: "Nouvelle condition" }).click();
  const form = page.getByTestId("ap-term-form");
  await form.getByLabel("Code").fill("moitie");
  await form.getByLabel("Libellé").fill("Deux moitiés");
  await form.getByLabel("Part 1 (%)").fill("50");
  await expect(form.getByRole("button", { name: "Enregistrer la condition" })).toBeDisabled();
  await form.getByRole("button", { name: "Ajouter une échéance" }).click();
  await expect(form.getByLabel("Part 2 (%)")).toHaveValue("50");
  await form.getByLabel("Jours 2").fill("90");
  await page.screenshot({ path: info.outputPath(`condition-${width}.png`) });
  await accessible(page);
  await form.getByRole("button", { name: "Enregistrer la condition" }).click();
  await expect.poll(() => terms.length).toBe(1);
  expect(terms[0]._data).toEqual({ code: "MOITIE", label: "Deux moitiés", is_active: true, discount_pct: null, discount_days: null, lines: [{ percentage: 50, days: 30, end_of_month: false }, { percentage: 50, days: 90, end_of_month: false }] });
  await page.getByRole("switch", { name: "Prendre l'escompte pour paiement anticipé" }).click();
  await page.getByRole("button", { name: "Enregistrer l'escompte" }).click();
  await expect.poll(() => saved.length).toBe(1);
  expect(saved[0]).toMatchObject({ discount_enabled: true, discount_vat_adjust: false, payment_rounding_step: 1 });
  await page.getByRole("button", { name: "Nouveau modèle" }).click();
  const model = page.getByTestId("ap-format-form");
  await model.getByLabel("Nom du modèle").fill("Coris");
  await model.getByLabel("Code", { exact: true }).fill("Coris");
  await model.getByLabel("BOA principal").check();
  await model.getByRole("button", { name: "Retirer la colonne 4" }).click();
  await expect(model.getByRole("status")).toContainText("Référence");
  await model.getByRole("button", { name: "Ajouter une colonne" }).click();
  await model.getByLabel("Contenu 4").selectOption("reference");
  await expect(model.getByLabel("En-tête 4"), "l'en-tête suit le contenu").toHaveValue("Référence");
  await page.screenshot({ path: info.outputPath(`modele-${width}.png`) });
  await accessible(page);
  await sansDebordement(page);
  await model.getByRole("button", { name: "Enregistrer le modèle" }).click();
  await expect.poll(() => formats.length).toBe(1);
  expect(formats[0]._data).toMatchObject({ code: "coris", bank_account_ids: ["b1"] });
});

test("facture : la condition du fournisseur donne les échéances ; la planification les montre à leur date ; anglais", async ({ page }) => {
  await stub(page, { ap_installment_status: [{ invoice_id: "i1", installment_no: 1, invoice_number: "FF-1", supplier_id: "s1", due_date: "2031-01-10", amount: 300, settled: 0, outstanding: 300, currency: null, status: "open", approval_status: "approved" },
    { invoice_id: "i1", installment_no: 2, invoice_number: "FF-1", supplier_id: "s1", due_date: "2031-03-11", amount: 700, settled: 0, outstanding: 700, currency: null, status: "open", approval_status: "approved" }] });
  await page.goto("/payables/transactions");
  await page.getByRole("button", { name: "Nouvelle facture" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Fournisseur/).first().selectOption("s1");
  await dialog.locator("#ap-invoice-field-3").fill("2031-01-10");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2031-01-10");
  await expect(dialog.locator("#ap-payment-term")).toHaveValue("c1");
  await expect(dialog.getByTestId("ap-term-schedule")).toContainText("70 % le 11/03/2031");
  await dialog.locator("#ap-invoice-field-4").fill("2031-05-05");
  await expect(dialog.getByTestId("ap-term-schedule")).toHaveCount(0);
  await page.goto("/payables/payment-planning");
  await expect(page.getByRole("row").filter({ hasText: "FF-1" })).toHaveCount(2);
});

const values = (language: string) => { const all = JSON.parse(readFileSync(`src/i18n/locales/${language}/payables.json`, "utf8")); return Object.values({ ...all.proposals, ...all.payment_settings }) as string[]; };

test("paiements groupés et réglages en anglais", async ({ page }) => {
  const english = new Set(values("en"));
  const french = values("fr").filter((v) => !english.has(v) && !v.includes("{{"));
  await page.route(/\/rest\/v1\/rpc\/my_language_context/, (r) => r.fulfill({ json: { language: "en", locale: "en-GB", timezone: "Africa/Ouagadougou", source_language: "fr", user_language: "en", user_locale: "en-GB",
    tenant_language: "fr", tenant_locale: "fr-BF", allowed_languages: ["fr", "en"], tenant_languages: [] } }));
  const clean = async (where: string) => {
    const seen = await page.locator("body").innerText();
    expect.soft(french.filter((v) => seen.split("\n").includes(v)), where).toEqual([]);
    expect.soft(seen, where).not.toMatch(/(proposals|payment_settings)\.[a-z]/);
  };
  for (const status of ["draft", "submitted", "approved", "sent", "closed", "cancelled"]) {
    await stub(page, { ap_payment_proposals: [proposal({ status })] });
    await page.goto(`${PAGE}&proposal=p1`);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("ap-proposal-kept-row")).toHaveCount(2);
    await clean(status);
  }
  await page.goto("/payables/settings?tab=payment");
  await expect(page.getByTestId("ap-term-row")).toBeVisible();
  await clean("réglages");
  await page.getByRole("button", { name: "New payment terms" }).click();
  await clean("condition");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "New layout" }).click();
  await clean("modèle");
});

test("brouillon enregistré avant la condition du fournisseur : sa relecture n'ajoute pas de condition", async ({ page }) => {
  await stub(page, { ap_invoices: [{ id: "i9", invoice_number: "FF-ANCIENNE", supplier_id: "s1", supplier: { id: "s1", name: supplier.name }, invoice_date: "2026-12-01", due_date: "2026-12-31", subtotal: 1000, tax_amount: 0, total: 1000,
    amount_paid: 0, status: "draft", approval_status: "draft", currency: null, payment_term_id: null, created_at: "2026-12-01T08:00:00Z" }] });
  await page.goto("/payables/transactions");
  await page.getByRole("row").filter({ hasText: "FF-ANCIENNE" }).getByRole("button", { name: /Modifier/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("#ap-payment-term")).toHaveValue("");
  await expect(dialog.locator("#ap-invoice-field-4")).toHaveValue("2026-12-31");
});
