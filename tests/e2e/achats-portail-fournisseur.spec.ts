import AxeBuilder from "@axe-core/playwright";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

/* Lot 10 des achats : portail fournisseur (V660), côté fournisseur puis côté acheteur. */
const TOKEN = "a".repeat(64), SESSION = "b".repeat(64);
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const order = (o: object = {}) => ({ id: "o1", number: "PO-2026-00012", date: "2026-12-20", expected_date: "2099-01-20", confirmed_date: null, confirmed: false, supplier_reference: null, incoterm: "FOB", currency: "XOF", total: 35000, import: true, status: "open", ...o });
const HOME = { company: { name: "Sahel Négoce SARL", address: null, phone: null, currency: "XOF" }, supplier: { name: "Brasserie du Faso", currency: "XOF" },
  features: { allow_confirmations: true, allow_quotes: true, allow_shipments: true, allow_invoices: true, show_payments: true },
  orders: [order(), order({ id: "o2", number: "PO-2026-00009", confirmed: true, confirmed_date: "2026-12-28", status: "delivered" })],
  rfqs: [{ id: "r1", number: "DP-2026-0003", title: "Eau minérale", due: "2099-01-05", answer: "invited", responded_at: null, open: true }],
  invoices: [{ number: "FA-7", date: "2026-12-01", due: "2026-12-31", currency: "XOF", total: 11800, status: "paid", paid_on: "2026-12-22" }], submissions: [] as object[] };
const DETAIL = { ...order(), has_pdf: true, lines: [{ item: "EAU", description: "Eau minérale", unit: "Carton", quantity: 5, unit_price: 7000, total: 35000, remaining: 5 }] };
const RFQ = { ...HOME.rfqs[0], currency: null, valid_until: null, payment_terms: null, incoterm: null, reference: null, currencies: ["EUR", "XOF"],
  lines: [{ id: "l1", item: "EAU", description: "Eau minérale", quantity: 10, unit: "Carton", needed_by: "2099-01-20", unit_price: null, lead_time_days: null, min_quantity: null, notes: null }, { id: "l2", item: null, description: "Verres", quantity: 4, unit: null, needed_by: null, unit_price: null, lead_time_days: null, min_quantity: null, notes: null }] };

async function portail(page: Page, answers: Record<string, unknown> = {}) {
  const calls: [string, any, Record<string, string>][] = [];
  const home = structuredClone(HOME);
  await page.route("**/functions/v1/supplier-portal/*", (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ headers: cors });
    const action = r.request().url().split("/").pop()!;
    const body = action === "invoice" ? r.request().postDataBuffer()!.toString() : r.request().postDataJSON();
    calls.push([action, body, r.request().headers()]);
    const known = answers[action];
    if (known && typeof known === "object" && "status" in known && typeof known.status === "number") return r.fulfill({ status: known.status, json: { error: (known as { error?: string }).error }, headers: cors });
    if (action === "confirm") home.submissions = [{ id: "s1", kind: "confirmation", status: "pending", comment: null, created_at: "2026-12-30T10:00:00Z", po_id: "o1", rfq_id: null, number: "PO-2026-00012", date: body.expected_date }];
    if (action === "document") return r.fulfill({ body: "%PDF-1.7", contentType: "application/pdf", headers: cors });
    return r.fulfill({ headers: cors, json: known ?? { code: { state: "sent", hint: "v***@fournisseur.test" }, open: { state: body.code === "123456" ? "open" : "wrong_code", session: SESSION, language: "fr" }, home, order: DETAIL, rfq: RFQ,
      confirm: { status: "pending" }, ship: { status: "pending" }, quote: { status: "accepted" }, invoice: { status: "pending" }, logout: {} }[action] });
  });
  return { calls, last: (name: string) => calls.filter(([n]) => n === name).at(-1) };
}
const entrer = async (page: Page) => {
  await page.goto(`/portail#${TOKEN}`);
  await page.getByRole("button", { name: "Recevoir mon code" }).click();
  await page.getByLabel("Code à 6 chiffres").fill("123456");
  await page.getByRole("button", { name: "Entrer" }).click();
  await expect(page.getByRole("heading", { name: "Sahel Négoce SARL" })).toBeVisible();
};
const sansDebordement = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
const accessible = async (page: Page, where = "body") => expect((await new AxeBuilder({ page }).include(where).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map((v) => `${v.id} ${v.nodes[0].html}`)).toEqual([]);

for (const width of [390, 1440]) test(`le fournisseur entre, confirme et chiffre, à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const { calls, last } = await portail(page);
  await page.goto(`/portail#${TOKEN}`);
  await accessible(page);
  await page.getByRole("button", { name: "Recevoir mon code" }).click();
  await expect(page.getByText("Un code vient de partir à v***@fournisseur.test.")).toBeVisible();
  await page.getByLabel("Code à 6 chiffres").fill("999999");
  await page.getByRole("button", { name: "Entrer" }).click();
  await expect(page.getByText("Ce code n’est pas le bon.")).toBeVisible();
  await page.getByLabel("Code à 6 chiffres").fill("123456");
  await page.getByRole("button", { name: "Entrer" }).click();
  await expect(page.getByRole("tab", { name: "Commandes (1)" })).toBeVisible();
  expect(calls.every(([, , h]) => !h.authorization)).toBe(true);
  await accessible(page); await sansDebordement(page);

  await page.getByRole("button", { name: /PO-2026-00012/ }).click();
  const bon = page.getByTestId("portal-order");
  await expect(bon.getByLabel("Date de livraison promise")).toHaveValue("2099-01-20");
  await accessible(page); await sansDebordement(page);
  const [pdf] = await Promise.all([page.waitForEvent("download"), bon.getByRole("button", { name: "Télécharger le bon" }).click()]);
  expect(pdf.suggestedFilename()).toBe("PO-2026-00012.pdf");
  await bon.getByLabel("Date de livraison promise").fill("2099-01-25");
  await bon.getByLabel("Message pour l’acheteur (facultatif)").first().fill("Rupture en usine");
  await bon.getByRole("button", { name: "Confirmer la commande" }).click();
  await expect(page.getByTestId("portal-answer-confirmation")).toContainText("En attente");
  expect(last("confirm")![1]).toMatchObject({ po_id: "o1", expected_date: "2099-01-25", comment: "Rupture en usine" });
  await bon.getByText("Annoncer une expédition").click();
  await bon.getByLabel("N° de connaissement").fill("MAEU123");
  await sansDebordement(page);
  await bon.getByRole("button", { name: "Envoyer l’expédition" }).click();
  await expect(bon.getByTestId("portal-shipment").getByRole("status")).toBeVisible();

  // Retour du navigateur : la liste, sans perdre le lien ni la session.
  await page.goBack();
  await expect(page.getByTestId("portal-order-row").first()).toContainText("En attente de l’acheteur");
  await page.reload();
  await page.getByRole("tab", { name: /Demandes de prix/ }).click();
  await page.getByRole("button", { name: /DP-2026-0003/ }).click();
  const offre = page.getByTestId("portal-rfq");
  await expect(offre.getByRole("button", { name: "Remettre mon offre" })).toBeDisabled();
  await offre.getByLabel("Prix unitaire de Eau minérale").fill("abc");
  await expect(offre.getByText("Un prix doit être un nombre supérieur à zéro.")).toBeVisible();
  await offre.getByLabel("Prix unitaire de Eau minérale").fill("6 500,5");
  await expect(offre.getByText(/Total : 65\s005/)).toBeVisible();
  await accessible(page); await sansDebordement(page);
  await offre.getByRole("button", { name: "Remettre mon offre" }).click();
  await expect(offre.getByText("Offre remise. Vous pouvez la modifier")).toBeVisible();
  expect(last("quote")![1]).toMatchObject({ decline: false, currency: "XOF", quotes: [{ line_id: "l1", unit_price: "6500.5" }] });
});

test("facture : montants et fichier exigés, total annoncé, dépôt envoyé", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const { last } = await portail(page);
  await entrer(page);
  await page.getByRole("button", { name: /PO-2026-00012/ }).click();
  await page.getByRole("button", { name: "Déposer la facture" }).click();
  const f = page.getByTestId("portal-invoice");
  await expect(f.getByLabel("Commande concernée")).toHaveValue("o1");
  await f.getByLabel("N° de facture").fill("FA-2026/9");
  await f.getByLabel("Montant hors taxe (XOF)").fill("30 000");
  await f.getByLabel("TVA (XOF)").fill("5 400");
  await expect(f.getByText(/Total : 35\s400/)).toBeVisible();
  await expect(f.getByRole("button", { name: "Déposer la facture" })).toBeDisabled();
  await f.getByLabel("Fichier (PDF, PNG ou JPEG)").setInputFiles({ name: "facture.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 essai") });
  await accessible(page); await sansDebordement(page);
  await f.getByRole("button", { name: "Déposer la facture" }).click();
  await expect(f.getByText("Facture déposée.")).toBeVisible();
  expect(last("invoice")![1]).toContain('"subtotal":"30000.00","tax_amount":"5400.00"');
  await expect(page.getByTestId("portal-invoice-row")).toContainText("Payée le 22/12/2026");
});

test("lien faux, session finie et anglais", async ({ page }) => {
  await portail(page, { code: { state: "invalid_link" } });
  await page.goto("/portail");
  await expect(page.getByRole("alert")).toHaveText("Ce lien n’est plus valable.");
  await page.goto(`/portail#${TOKEN}`);
  await page.getByRole("button", { name: "Recevoir mon code" }).click();
  await expect(page.getByRole("alert")).toHaveText("Ce lien n’est plus valable.");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await portail(page, { order: { status: 401, error: "session_expired" } });
  await page.reload();
  await entrer(page);
  await page.getByRole("button", { name: /PO-2026-00012/ }).click();
  await expect(page.getByText("Votre session est terminée. Demandez un nouveau code.")).toBeVisible();
  await page.getByTestId("language-en").click();
  await expect(page.getByRole("button", { name: "Get my code" })).toBeVisible();
  await expect(page.getByText("This page will never ask you for your bank details.")).toBeVisible();
});

const RIGHTS = [...ALL_PERMISSIONS, "procurement.portal", "procurement.settings", "procurement.followup", "procurement.import", "procurement.order", "ap.invoice", "suppliers.manage"];
const SETTINGS = { enabled: false, portal_url: null, link_days: 180, session_minutes: 60, allow_confirmations: true, allow_quotes: true, allow_shipments: true, allow_invoices: true, show_payments: true, auto_confirm: true };
const reponse = (o: object) => ({ id: "s1", kind: "confirmation", po_id: "o1", rfq_id: null, supplier_id: "s", data: { expected_date: "2099-01-25", previous_date: "2099-01-20", comment: "Rupture en usine" }, file_name: null, storage_path: null, status: "pending", automatic: false, comment: null,
  decided_at: null, ap_invoice_id: null, created_at: "2026-12-30T10:00:00Z", suppliers: { name: "Brasserie du Faso" }, purchase_orders: { po_number: "PO-2026-00012", supply_type: "local" }, rfqs: null, ...o });

async function acheteur(page: Page, rows: object[], settings: object = { ...SETTINGS, enabled: true, portal_url: "https://achats.test" }, permissions = RIGHTS) {
  const calls: [string, any][] = [];
  await page.route("**/rest/v1/rpc/my_access", (r) => r.fulfill({ json: { roles: ["admin"], permissions } }));
  await page.route("**/rest/v1/purchase_portal_submissions?*", (r) => r.fulfill({ json: rows }));
  await page.route("**/functions/v1/supplier-portal/status", (r) => r.fulfill({ json: { mail_configured: true }, headers: cors }));
  await page.route("**/rest/v1/rpc/purchase_portal_*", (r) => {
    const name = r.request().url().split("/").pop()!, body = r.request().postDataJSON();
    calls.push([name, body]);
    if (name.endsWith("settings_save")) settings = { ...settings, ...body._data };
    if (name.endsWith("decide")) rows.splice(0, rows.length, { ...rows[0], status: body._accept ? "accepted" : "rejected", comment: body._comment || null });
    return r.fulfill({ json: name.endsWith("decide") ? { status: "accepted" } : settings });
  });
  return calls;
}

test("réglages : adresse exigée pour ouvrir, enregistrement", async ({ page }) => {
  const calls = await acheteur(page, [], SETTINGS);
  await page.goto("/procurement/settings?tab=portal");
  const card = page.getByTestId("portal-settings");
  await card.getByRole("switch", { name: "Ouvrir le portail" }).click();
  await card.getByLabel("Adresse Internet du portail").fill("http://achats.test");
  await expect(card.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  await card.getByLabel("Adresse Internet du portail").fill("https://achats.test");
  await accessible(page, '[data-testid="portal-settings"]');
  await card.getByRole("button", { name: "Enregistrer" }).click();
  await expect.poll(() => calls.find(([n]) => n.endsWith("settings_save"))?.[1]._data).toMatchObject({ enabled: true, portal_url: "https://achats.test", link_days: 180 });
});

for (const width of [390, 1440]) test(`réponses : accepter, refuser avec un motif, à ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const calls = await acheteur(page, [reponse({})]);
  await page.goto("/procurement/transactions?tab=portal");
  await expect(page.getByRole("tab", { name: "Réponses des fournisseurs (1)" })).toBeVisible();
  await expect(page.getByTestId("portal-submission-row")).toContainText("Brasserie du Faso");
  await sansDebordement(page);
  await page.getByRole("button", { name: "PO-2026-00012" }).click();
  const panneau = page.getByTestId("portal-decision");
  await expect(panneau).toContainText("Rupture en usine");
  await accessible(page, '[data-testid="portal-decision"]');
  await panneau.getByRole("button", { name: "Refuser" }).click();
  await expect(panneau.getByRole("button", { name: "Confirmer le refus" })).toBeDisabled();
  await panneau.getByLabel("Motif, lu par le fournisseur").fill("Trop tard");
  await panneau.getByRole("button", { name: "Confirmer le refus" }).click();
  await expect(panneau).toContainText("Motif donné : Trop tard");
  expect(calls.find(([n]) => n.endsWith("decide"))![1]).toEqual({ _id: "s1", _accept: false, _comment: "Trop tard" });
});

test("sans droit, la réponse se lit mais ne se décide pas ; portail fermé, aucun onglet", async ({ page }) => {
  await acheteur(page, [reponse({})], undefined, RIGHTS.filter((r) => r !== "procurement.followup"));
  await page.goto("/procurement/transactions?tab=portal");
  await page.getByRole("button", { name: "PO-2026-00012" }).click();
  await expect(page.getByTestId("portal-decision")).toContainText("Une personne habilitée doit traiter cette réponse.");
  await expect(page.getByRole("button", { name: "Accepter" })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await acheteur(page, [], SETTINGS);
  await page.goto("/procurement/transactions");
  await expect(page.getByRole("tab", { name: /Demandes d.achat/ })).toBeVisible();
  await expect(page.getByRole("tab", { name: /Réponses des fournisseurs/ })).toHaveCount(0);
});

test("facture déposée : le comptable crée le brouillon", async ({ page }) => {
  const calls = await acheteur(page, [reponse({ kind: "invoice", data: { invoice_number: "FA-2026/9", invoice_date: "2026-12-29", subtotal: 30000, tax_amount: 5400, total: 35400, currency: "XOF" }, storage_path: "t/x", file_name: "f.pdf" })]);
  await page.goto("/payables/transactions?tab=portal");
  await page.getByRole("button", { name: "FA-2026/9" }).click();
  const panneau = page.getByTestId("portal-decision");
  await expect(panneau).toContainText("Créer le brouillon ne comptabilise rien.");
  await panneau.getByRole("button", { name: "Créer le brouillon de facture" }).click();
  await expect.poll(() => calls.some(([n, b]) => n.endsWith("decide") && b._accept)).toBe(true);
});
