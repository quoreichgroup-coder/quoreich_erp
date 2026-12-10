import { mkdirSync, copyFileSync, readFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { pdfText, seedTables } from "./fixtures/audit-module";

// Pièces imprimées de la trésorerie : bordereau, ordre de virement, état de rapprochement. Chaque PDF est conservé dans
// output/tresorerie-impressions pour relecture.

const OUT = "output/tresorerie-impressions";
const company = { name: "QUOREICH TEST", legal_name: "Société burkinabè de distribution de matériels agricoles et industriels SARL",
  address: "Avenue Kwame Nkrumah, 01 BP 1234 Ouagadougou 01", rccm: "BF-OUA-2019-B-12345", tax_id: "00012345A", tax_regime: "RNI", tax_office: "DGE" };
const accounts = [
  { id: "a1", tenant_id: "t-1", name: "Banque principale Coris", account_type: "bank", bank_name: "Coris Bank International", account_number: "BF042 01001 012345678901 23", currency: "XOF", balance: 125_450_300, is_active: true, is_default: true },
  { id: "a2", tenant_id: "t-1", name: "Caisse siège Ouagadougou", account_type: "cash", currency: "XOF", balance: 1_250_000, is_active: true, is_default: true },
  { id: "a3", tenant_id: "t-1", name: "Compte en euros", account_type: "bank", bank_name: "Société Générale", account_number: "FR76 3000 3000 1234", currency: "EUR", balance: 12_500.55, is_active: true },
];
const move = (id: string, account: string, amount: number, source: string, description: string, date = "2026-11-12") => ({
  id, tenant_id: "t-1", bank_account_id: account, bank_account: { name: accounts.find((a) => a.id === account)!.name }, transaction_date: date, description, amount,
  reference: "VIR-2026-11-0001", source, is_reconciled: false, journal_entry_id: "je", created_at: `${date}T08:00:00Z`, journal_entry: { piece_number: `BQ-2026-${id}` } });

async function seed(page: Page, transactions: unknown[]) {
  const permissions = [...ALL_PERMISSIONS, "treasury.view", "treasury.export", "treasury.view_sensitive", "treasury.create_txn", "treasury.match", "treasury.import_statement", "treasury.validate_recon"];
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin", "treasury_manager"], permissions } }));
  await seedTables(page, {
    tenants: company, bank_accounts: accounts, bank_transactions: transactions,
    bank_statements: [{ id: "s1", tenant_id: "t-1", bank_account_id: "a1", period_start: "2026-11-01", period_end: "2026-11-30", opening_balance: 100_000_000, closing_balance: 125_450_300, status: "imported" }],
    bank_statement_lines: [],
    bank_reconciliations: [{ id: "r1", tenant_id: "t-1", bank_account_id: "a1", period_end: "2026-11-30", status: "draft", bank_balance: 125_450_300,
      book_balance: 129_434_550, outstanding_receipts: 4_000_000, outstanding_payments: 15_750, unmatched_statement_lines: 0 }],
  });
}

/** Ouvre l'aperçu (« Aperçu et impression ») puis télécharge les mêmes octets depuis la fenêtre d'aperçu. */
async function download(page: Page, openPreview: () => Promise<void>, name: string) {
  await openPreview();
  const preview = page.getByRole("dialog", { name: /^Aperçu/ });
  await expect(preview).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), preview.getByRole("link", { name: "Télécharger le PDF" }).click()]);
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/${name}.pdf`);
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
  return pdfText(bytes);
}

test("bordereau des mouvements : totaux par devise", async ({ page }) => {
  await seed(page, [move("1", "a1", 4_000_000, "payment", "Encaissement facture FAC-2026-000987"), move("2", "a3", -1_250.5, "manual", "Frais bancaires euros")]);
  await page.goto("/treasury/transactions");
  await page.getByLabel("Sélectionner tous les mouvements").check();
  const pdf = await download(page, () => page.getByTestId("treasury-slip-print").getByRole("button", { name: /Aperçu et impression/ }).click(), "bordereau");
  expect(pdf).toContain("(EUR)");
  expect(pdf).toContain("(XOF)");
});

test("ordre de virement : comptes avec banque et numéro, montant en lettres", async ({ page }) => {
  await seed(page, [move("3", "a1", -500_000, "transfer", "Alimentation de la caisse"), move("4", "a2", 500_000, "transfer", "Alimentation de la caisse")]);
  await page.goto("/treasury/transactions");
  await page.getByLabel("Sélectionner tous les mouvements").check();
  const pdf = await download(page, () => page.getByTestId("treasury-slip-print").getByRole("button", { name: /Aperçu et impression/ }).click(), "ordre-de-virement");
  // Le numéro passe à la ligne dans la cellule : on vérifie sa première partie.
  expect(pdf, "numéro du compte débité").toContain("BF042 01001");
  expect(pdf).toContain("cinq cent mille francs CFA");
});

test("état de rapprochement brouillon : filigrane et devise", async ({ page }) => {
  await seed(page, []);
  await page.goto("/treasury/control");
  await page.getByRole("tab", { name: /Rapprochement/ }).first().click();
  const pdf = await download(page, () => page.getByTestId("reconciliation-print").getByRole("button", { name: /Aperçu et impression/ }).first().click(), "etat-de-rapprochement");
  expect(pdf).toContain("Montant (XOF)");
  expect(pdf).toContain("SANS VALEUR");
});

test("clôture : devise et date figées, centimes conservés, monnaies séparées", async ({ page }) => {
  await seed(page, []);
  await seedTables(page, { treasury_close_history_view: [{ id: "close1", tenant_id: "t-1", period: "2026-10", status: "completed",
    total_balance: 12.25, accounts_count: 2, reconciliations_count: 1, closed_by: "u1", closed_by_name: "Responsable financier",
    closed_at: "2026-11-02T08:00:00Z", error_message: null, balance_currency: "EUR", balance_as_of: "2026-10-31",
    balance_basis: "book_at_period_end", currency_totals: { EUR: 12.25, XOF: 1000 } }] });
  await page.goto("/treasury/control");
  await page.getByRole("tab", { name: "Clôture de période", exact: true }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByTestId("treasury-close-report-2026-10").click()]);
  mkdirSync(OUT, { recursive: true });
  const path = await file.path();
  copyFileSync(path, `${OUT}/cloture.pdf`);
  const pdf = await pdfText(readFileSync(path));
  expect(pdf).toContain("12,25");
  expect(pdf).toContain("EUR");
  expect(pdf).toContain("XOF");
  expect(pdf).toContain("2026-10-31");
});
