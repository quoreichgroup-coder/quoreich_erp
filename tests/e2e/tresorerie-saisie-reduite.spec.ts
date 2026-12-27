import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";
import { seedTables } from "./fixtures/audit-module";

// Trésorerie « sans saisie » : ce que l'utilisateur n'a plus à taper (soldes du relevé, comptes de contrepartie des
// frais et intérêts, compte comptable d'un nouveau compte, sens du virement) et les règles préconfigurées (V176).

const accounts = [
  { id: "a1", tenant_id: "t-1", name: "Banque principale Coris", account_type: "bank", bank_name: "Coris", account_number: "BF042", currency: "XOF", balance: 100_000_000,
    opening_balance: 0, gl_account_id: "g-521100", is_default: true, is_active: true },
  { id: "a2", tenant_id: "t-1", name: "Caisse siège", account_type: "cash", currency: "XOF", balance: 500_000, opening_balance: 0, gl_account_id: "g-571000", is_default: true, is_active: true },
];
const gl = [
  { id: "g-521100", code: "521100", name: "Banque Coris", account_type: "asset", is_active: true, is_header: false, posting_mode: "manual" },
  { id: "g-521200", code: "521200", name: "Banque BOA", account_type: "asset", is_active: true, is_header: false, posting_mode: "manual" },
  { id: "g-571000", code: "571000", name: "Caisse", account_type: "asset", is_active: true, is_header: false, posting_mode: "manual" },
  { id: "g-631100", code: "631100", name: "Frais bancaires", account_type: "expense", is_active: true, is_header: false, posting_mode: "manual" },
];
const statement = { id: "s1", tenant_id: "t-1", bank_account_id: "a1", file_name: "releve-octobre.csv", period_start: "2026-10-01", period_end: "2026-10-31",
  opening_balance: 0, closing_balance: 100_000_000, status: "imported", created_at: "2026-11-01T08:00:00Z" };
const lines = [
  { id: "l1", statement_id: "s1", line_no: 1, line_date: "2026-10-31", description: "COMMISSION TENUE DE COMPTE", amount: -15_750, reference: null, matched_transaction_id: null },
  { id: "l2", statement_id: "s1", line_no: 2, line_date: "2026-10-15", description: "VIR RECU CLIENT", amount: 100_015_750, reference: null, matched_transaction_id: null },
];
const rules = [{ id: "r1", tenant_id: "t-1", keywords: "FRAIS|COMMISSION|TENUE DE COMPTE", direction: "out", gl_account_id: "g-631100", label: "Frais bancaires",
  priority: 20, is_active: true, source: "preset", gl_account: { code: "631100", name: "Frais bancaires" } }];

async function seed(page: Page) {
  const permissions = [...ALL_PERMISSIONS, "treasury.view", "treasury.create_txn", "treasury.manage_accounts", "treasury.import_statement", "treasury.match",
    "treasury.validate_recon", "treasury.settings", "treasury.export", "treasury.view_sensitive"];
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions } }));
  await page.route("**/rest/v1/rpc/ensure_bank_statement_rules", route => route.fulfill({ json: 0 }));
  await page.route("**/rest/v1/rpc/bank_statement_rule_matches", route => route.fulfill({ json: [{ line_id: "l1", rule_id: "r1", gl_account_id: "g-631100", label: "Frais bancaires" }] }));
  await page.route("**/rest/v1/rpc/treasury_refused_counterparts", route => route.fulfill({ json: ["g-521100", "g-571000"].map(gl_account_id => ({ gl_account_id, reason: "Compte de trésorerie" })) }));
  await seedTables(page, {
    bank_accounts: accounts, gl_accounts: gl, bank_statements: [statement], bank_statement_lines: lines, bank_statement_rules: rules, bank_transactions: [],
    bank_reconciliations: [], treasury_settings: { tenant_id: "t-1", auto_apply_statement_rules: false, statement_continuity_check: true },
  });
}

async function openReconciliation(page: Page) {
  await page.goto("/treasury/control");
  await page.getByRole("tab", { name: /Rapprochement/ }).first().click();
}

test("relevé : soldes lus dans le fichier, plus de solde final à taper", async ({ page }) => {
  await seed(page);
  await openReconciliation(page);
  await page.getByRole("button", { name: "Importer un relevé" }).click();
  const dialog = page.getByRole("dialog", { name: /Importer un relevé/ });
  await dialog.getByLabel("Fichier du relevé").setInputFiles({ name: "releve-novembre.csv", mimeType: "text/csv",
    buffer: Buffer.from("Date;Libellé;Montant;Solde\n30/11/2026;COMMISSION;-15 750;125 450 300\n11/11/2026;VIR RECU;25 466 050;125 466 050\n") });
  await expect(dialog.getByLabel("Solde final du relevé")).toHaveValue("125450300");
  await expect(dialog.getByTestId("statement-balance-read")).toContainText("Solde final lu dans le fichier");
  await expect(dialog.getByTestId("statement-balance-check")).toContainText("relevé équilibré");
  await expect(dialog.getByLabel("Du", { exact: true })).toHaveValue("2026-11-11");
  await expect(dialog.getByLabel("Au", { exact: true })).toHaveValue("2026-11-30");
  await expect(dialog.getByRole("button", { name: "Importer et rapprocher" })).toBeEnabled();
});

test("relevé : lignes reconnues comptabilisées d'un clic, contrepartie proposée sur la ligne", async ({ page }) => {
  await seed(page);
  let applied: unknown = null;
  await page.route("**/rest/v1/rpc/apply_bank_statement_rules", async route => { applied = route.request().postDataJSON(); await route.fulfill({ json: { posted: 1, failed: [] } }); });
  await openReconciliation(page);
  await page.getByTestId("apply-statement-rules").click();
  await expect.poll(() => applied).toEqual({ _statement: "s1" });
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: "comptabilisée(s) et rapprochée(s)" })).toBeVisible();

  const ligne = page.getByRole("row").filter({ hasText: "COMMISSION TENUE DE COMPTE" });
  await ligne.getByRole("button", { name: "Comptabiliser", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Comptabiliser la ligne/ });
  await expect(dialog.getByLabel("Contrepartie")).toHaveValue("g-631100");
  await expect(dialog.getByLabel("Libellé")).toHaveValue("Frais bancaires");
});

test("nouveau compte : compte comptable libre du type proposé", async ({ page }) => {
  await seed(page);
  await page.goto("/treasury/master-data");
  await page.getByRole("button", { name: /Ajouter un compte de trésorerie/ }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau compte de trésorerie" });
  await expect(dialog.getByLabel(/Compte comptable/)).toHaveValue("g-521200");
});

test("virement : banque principale → caisse principale par défaut", async ({ page }) => {
  await seed(page);
  await page.goto("/treasury/transactions");
  await page.getByRole("button", { name: "Virement entre comptes" }).click();
  const dialog = page.getByRole("dialog", { name: "Virement entre comptes" });
  await expect(dialog.locator("#tr-from")).toHaveValue("a1");
  await expect(dialog.locator("#tr-to")).toHaveValue("a2");
  await expect(dialog.locator("#tr-label")).toHaveValue("Approvisionnement de caisse");
});

test("paramètres : règles préconfigurées visibles et modifiables, option d'import", async ({ page }) => {
  await seed(page);
  await page.goto("/treasury/settings");
  await page.getByRole("tab", { name: /Rapprochement et alertes/ }).click();
  const panneau = page.getByRole("region", { name: "Règles d'affectation des lignes de relevé", exact: true });
  await expect(panneau.getByTestId("statement-rule-row")).toHaveCount(1);
  await expect(panneau.getByTestId("statement-rule-row")).toContainText("631100 — Frais bancaires");
  await expect(page.getByRole("switch", { name: "Comptabiliser à l'import les lignes reconnues" })).not.toBeChecked();
  await panneau.getByRole("button", { name: "Nouvelle règle" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle règle d'affectation" });
  await expect(dialog.getByLabel("Compte de contrepartie").locator("option")).not.toContainText(["521100 — Banque Coris"]);
});
