import { expect, test, type Page } from "@playwright/test";
import { identifiants, surveiller } from "../parcours/outils";

/*
 * Clients vers Grand livre, de la facture aux rapports (audit 67, V497 à V499), dans une vraie base et par l'API Java :
 * facture, encaissement partiel, acompte imputé, avoir, encaissement annulé cinq jours plus tard, puis transfert.
 * À chaque étape et à deux dates, trois lectures indépendantes doivent donner le même montant : les pièces du client,
 * la balance âgée et les comptes 411 et 4191. Les écrans affichent ensuite ces montants.
 * Les données restent dans la société d'essai ; le mode de transfert est remis comme il a été trouvé.
 */
const ids = identifiants();
const API = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
const jour = (n: number) => { const d = new Date(Date.now() - n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const montant = (n: number) => new RegExp(Math.round(n).toLocaleString("fr-FR").split(/\s/).join("\\s"));
const NOMS = ["Clinique Sainte-Anne", "Hôtel Le Baobab", "Collège Wend-Panga", "Imprimerie du Kadiogo", "Boulangerie Yennenga"];

async function client(page: Page) {
  const login = await page.request.post(`${API}/auth/v1/token?grant_type=password`, { data: { email: ids!.email, password: ids!.password } });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  const headers = { Authorization: `Bearer ${(await login.json()).access_token}` };
  return async <T,>(methode: "get" | "post" | "put", chemin: string, data?: unknown) => {
    const r = await page.request[methode](`${API}${chemin}`, { headers, data });
    expect(r.ok(), `${methode} ${chemin} : ${r.ok() ? "" : await r.text()}`).toBeTruthy();
    return (r.status() === 204 ? null : await r.json()) as T;
  };
}

type Doc = { customer_id: string; outstanding: number };
type Comptes = { receivable: number; receivable_pending: number; advances: number; advances_pending: number };

const REGLAGES = "/api/v1/gl/transfers/AR/settings";
type Api = Awaited<ReturnType<typeof client>>;
/** Envoie au grand livre tout ce qui attend, jusqu'à aujourd'hui. */
async function transferer(api: Api) {
  const s = await api<{ token: string }>("get", `/api/v1/gl/transfers/AR/preview?to=${jour(0)}`);
  return api<{ posted: number }>("post", "/api/v1/gl/transfers/AR/post", { to: jour(0), token: s.token });
}

// Même après un échec, la société revient au transfert à la validation : les autres parcours en dépendent.
test.afterEach(async ({ page }) => {
  if (!ids) return;
  const api = await client(page);
  const s = await api<Record<string, unknown>>("get", REGLAGES);
  if (s.timing !== "on_request") return;
  await transferer(api);
  await api("put", REGLAGES, { timing: "on_post", batch_mode: s.batch_mode, consolidation: s.consolidation });
});

for (const mode of ["on_post", "on_request"] as const) {
  test(`du brouillon aux rapports, transfert ${mode}`, async ({ page }, info) => {
    test.skip(!ids, "identifiants du compte de test absents");
    const obs = surveiller(page);
    const api = await client(page);
    const avant = await api<Record<string, unknown>>("get", "/api/v1/gl/transfers/AR/settings");
    if (avant.timing === "on_request") await transferer(api);
    await api("put", REGLAGES, { timing: mode, batch_mode: avant.batch_mode, consolidation: avant.consolidation });

    const nom = `${NOMS[new Date().getMinutes() % NOMS.length]} ${new Date().toISOString().slice(5, 19).replace(/\D/g, "")}`;
    const c = (await api<{ id: string }>("post", "/api/v1/customers", { name: nom, creditLimit: 5_000_000, paymentTerms: 30 })).id;
    const position = async (d: string) => (await api<Doc[]>("get", `/api/v1/ar/aging/at?asOf=${d}`)).filter((x) => x.customer_id === c).reduce((s, x) => s + Number(x.outstanding), 0);
    const livres = async (d: string) => {
      const [l] = await api<Comptes[]>("get", `/api/v1/ar/aging/ledger?asOf=${d}`);
      return Number(l.receivable) + Number(l.receivable_pending) - Number(l.advances) - Number(l.advances_pending);
    };
    const depart = { hier: await livres(jour(7)), jour: await livres(jour(0)) };
    const verifier = async (etape: string, attendu: number, auJour7: number) => {
      expect(await position(jour(0)), `${etape} : balance âgée`).toBeCloseTo(attendu, 2);
      expect(await livres(jour(0)) - depart.jour, `${etape} : comptes 411 et 4191`).toBeCloseTo(attendu, 2);
      expect(await position(jour(7)), `${etape} : balance âgée sept jours plus tôt`).toBeCloseTo(auJour7, 2);
      expect(await livres(jour(7)) - depart.hier, `${etape} : comptes sept jours plus tôt`).toBeCloseTo(auJour7, 2);
    };

    const facture = await api<{ id: string; invoiceNumber: string }>("post", "/api/v1/ar/invoices", {
      customerId: c, invoiceDate: jour(20), dueDate: jour(10), analytics: [],
      lines: [{ description: "Tables de consultation", quantity: 2, unitPrice: 400_000, discountPct: 0 }, { description: "Installation", quantity: 1, unitPrice: 200_000, discountPct: 0 }],
    });
    await verifier("facture émise", 1_000_000, 1_000_000);
    await api("post", `/api/v1/ar/invoices/${facture.id}/payments`, { amount: 300_000, paymentDate: jour(15), paymentMethod: "bank_transfer", reference: "Virement 1" });
    await verifier("encaissement partiel", 700_000, 700_000);
    const acompte = await api<string>("post", "/api/v1/ar/actions/record_customer_advance", { _customer_id: c, _received_date: jour(12), _payment_method: "bank_transfer", _reference: "Acompte", _amount: 150_000 });
    await verifier("acompte reçu", 550_000, 550_000);
    await api("post", "/api/v1/ar/actions/apply_customer_credit", { _invoice_id: facture.id, _source_type: "advance", _source_id: acompte, _amount: 100_000, _apply_date: jour(5) });
    await verifier("acompte imputé", 550_000, 550_000);
    await api("post", `/api/v1/ar/invoices/${facture.id}/payments`, { amount: 200_000, paymentDate: jour(8), paymentMethod: "check", reference: "Chèque 118" });
    await verifier("chèque reçu", 350_000, 350_000);
    const chequeId = (await api<Array<{ id: string; reference: string }>>("get", `/api/v1/ar/invoices/${facture.id}/payments`)).find((p) => p.reference?.includes("118"))!.id;
    await api("post", `/api/v1/ar/invoices/${facture.id}/payments/${chequeId}/reversal`, { reason: "Chèque impayé", reversalDate: jour(3) });
    // Sept jours plus tôt, le chèque était encore en banque : les deux dates doivent rester justes.
    await verifier("chèque impayé", 550_000, 350_000);

    if (mode === "on_request") {
      expect((await transferer(api)).posted, "écritures transférées").toBeGreaterThan(0);
      await verifier("après transfert", 550_000, 350_000);
    }
    const [l] = await api<Comptes[]>("get", `/api/v1/ar/aging/ledger?asOf=${jour(0)}`);
    expect([Number(l.receivable_pending), Number(l.advances_pending)], "plus rien en attente").toEqual([0, 0]);

    // Écrans : balance âgée, tableau de bord, rapports, relevé et grand livre.
    obs.etape("écrans");
    await page.goto("/receivables/aging");
    const ligne = page.getByRole("table", { name: "Balance âgée par client" }).getByRole("row").filter({ hasText: nom });
    await expect(ligne).toContainText(montant(550_000), { timeout: 30_000 });
    await info.attach("balance-agee", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.goto("/receivables");
    await expect(page.getByRole("heading", { name: "Comptes clients" }).first()).toBeVisible();
    await expect(page.getByText("Montant en retard").first()).toBeVisible();
    await info.attach("tableau-de-bord", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    await page.goto("/receivables/reporting");
    await expect(page.getByTestId("report-total")).toBeVisible({ timeout: 30_000 });
    await info.attach("rapports", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

    await page.goto("/journal/reporting");
    for (const [onglet, repere] of [["Compte de résultat", "gl-income-statement"], ["Bilan", "gl-balance-sheet"]] as const) {
      await page.getByRole("tab", { name: onglet, exact: true }).click();
      await expect(page.getByTestId(repere)).toBeVisible({ timeout: 30_000 });
      await info.attach(repere, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    }
    await expect(page.getByTestId("gl-balance-sheet")).toContainText("Équilibré");

    await obs.joindre(info);
    expect(obs.inattendus(), "aucun refus, erreur ni accès au nuage").toEqual([]);
  });
}
