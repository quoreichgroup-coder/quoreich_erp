import { ALL_PERMISSIONS, type Page } from "./test";

// Données simulées du module Grand livre, aux libellés longs, partagées par les specs gl-*.

export const longLabel = "Fournisseurs d'immobilisations corporelles et matériels de transport en attente de facturation";
export const accounts = [
  { id: "a401", code: "401100", name: longLabel, account_type: "liability", is_active: true, is_header: false, normal_balance: "credit", posting_mode: "manual", parent_id: null, tenant_id: "t-1" },
  { id: "a411", code: "411000", name: "Clients", account_type: "asset", is_active: true, is_header: false, normal_balance: "debit", posting_mode: "automatic_only", parent_id: null, tenant_id: "t-1" },
  { id: "a521", code: "521000", name: "Banques locales", account_type: "asset", is_active: true, is_header: false, normal_balance: "debit", posting_mode: "manual", parent_id: null, tenant_id: "t-1" },
  { id: "a601", code: "601000", name: "Achats de marchandises", account_type: "expense", is_active: true, is_header: false, normal_balance: "debit", posting_mode: "manual", parent_id: null, tenant_id: "t-1" },
  { id: "a701", code: "701000", name: "Ventes de marchandises", account_type: "revenue", is_active: false, is_header: false, normal_balance: "credit", posting_mode: "manual", parent_id: null, tenant_id: "t-1" },
];
export const acc = (id: string) => { const a = accounts.find(x => x.id === id)!; return { id: a.id, code: a.code, name: a.name }; };
export const entries = [
  { id: "je1", entry_number: "JE-2026-11-000123", piece_number: "AC-2026-000123", journal_code: "AC", entry_date: "2026-11-09", description: `Facture fournisseur FF-2026-11-0042 — ${longLabel}`, source: "ap_invoice", status: "posted", tenant_id: "t-1",
    batch: { batch_number: "LOT-AC-2026-11" },
    lines: [
      { id: "l1", account_id: "a601", debit: 12_500_000, credit: 0, description: "Achat groupe électrogène", account: acc("a601") },
      { id: "l2", account_id: "a401", debit: 0, credit: 12_500_000, description: longLabel, account: acc("a401") },
    ] },
  { id: "je2", entry_number: "JE-2026-11-000124", piece_number: "OD-2026-000045", journal_code: "OD", entry_date: "2026-11-10", description: "Régularisation manuelle", source: "manual", status: "draft", tenant_id: "t-1",
    batch: { batch_number: "LOT-OD-2026-11" },
    lines: [
      { id: "l3", account_id: "a521", debit: 250_000, credit: 0, description: "Frais", account: acc("a521") },
      { id: "l4", account_id: "a601", debit: 0, credit: 250_000, description: "Frais", account: acc("a601") },
    ] },
  { id: "je3", entry_number: "JE-2026-11-000125", piece_number: "OD-2026-000046", journal_code: "OD", entry_date: "2026-11-11", description: "Contre-passation", source: "reversal", status: "reversed", tenant_id: "t-1",
    batch: { batch_number: "LOT-OD-2026-11" }, lines: [] },
];
export const journalLines = entries.flatMap(e => e.lines.map(l => ({ ...l, entry_id: e.id, entry: { status: e.status } })));
export const trial = accounts.map((a, i) => ({ account_id: a.id, code: a.code, name: a.name, account_type: a.account_type, total_debit: 12_500_000 * (i % 2), total_credit: 12_500_000 * ((i + 1) % 2), balance: i % 2 ? 12_500_000 : -12_500_000 }));
export const ledger = journalLines.map((l, i) => ({ tenant_id: "t-1", account_id: l.account_id, account_code: l.account.code, account_name: l.account.name, entry_id: l.entry_id, entry_number: "JE-2026-11-000123", entry_date: "2026-11-09", entry_description: longLabel, source: "ap_invoice", line_id: l.id, debit: l.debit, credit: l.credit, line_description: l.description, running_balance: 1_000_000 * i }));
export const periods = [{ tenant_id: "t-1", period: "2026-11", status: "open", closed_by: null, closed_at: null, posted_count: 120, draft_count: 3, reversed_count: 1, total_debit: 1_234_567_890, total_credit: 1_234_567_890 }];
export const sig = [{ period: "2026-11", ventes: 25_000_000, chiffre_affaires: 25_000_000, achats_consommes: 12_500_000, marge_commerciale: 12_500_000, services_ext: 1_000_000, valeur_ajoutee: 11_500_000, impots_taxes: 100_000, charges_personnel: 4_000_000, ebe: 7_400_000, dotations: 500_000, resultat_exploitation: 6_900_000, resultat_net: 6_900_000 }];
export const batches = [{ batch_id: "b1", batch_number: "LOT-AC-2026-11", journal_code: "AC", period: "2026-11", entries: 42, debit: 1_234_567_890, credit: 1_234_567_890, first_piece: "AC-2026-000001", last_piece: "AC-2026-000042", status: "open" }];
export const audit = [{ id: "g1", seq: 1, created_at: "2026-11-09T10:00:00Z", action: "Posted", user_name: "comptable.principal@quoreich-e2e.invalid", details: longLabel, entry_id: "je1", snapshot: { piece_number: "AC-2026-000123" } }];
export const frameworks = [{ code: "SYSCOHADA_REVISE", name: "Système comptable OHADA révisé (SYSCOHADA)", kind: "official", country: "OHADA", short_label: "SYSCOHADA", is_validated: false }];

export const company = {
  id: "t-1", name: "QUOREICH TEST", currency: "XOF", fiscal_year_start: 1, legal_name: "Société burkinabè de distribution de matériels agricoles et industriels SARL",
  address: "Avenue Kwame Nkrumah, secteur 4, 01 BP 1234 Ouagadougou 01, Burkina Faso", phone: "+226 25 30 00 00", email: "contact@quoreich.bf",
  rccm: "BF-OUA-2019-B-12345", tax_id: "00012345A", tax_regime: "Réel normal d'imposition (RNI)", tax_office: "DGE Ouagadougou",
};

export const rows: Record<string, unknown> = {
  report_layouts: [{ code: "CR_SYSCOHADA", name: "Compte de résultat SYSCOHADA", kind: "income" }, { code: "BILAN_SYSCOHADA", name: "Bilan SYSCOHADA", kind: "balance" },
    { code: "TFT_SYSCOHADA", name: "Tableau des flux de trésorerie SYSCOHADA", kind: "cashflow" }],
  report_lines: [{ layout_code: "TFT_SYSCOHADA", code: "ZN", control_role: "non_cash" }, { layout_code: "TFT_SYSCOHADA", code: "ZU", control_role: "unclassified" },
    { layout_code: "TFT_SYSCOHADA", code: "ZX", control_role: "gap" }],
  tenants: [company],
  gl_accounts: accounts, journal_entries: entries, journal_lines: journalLines, gl_trial_balance: trial, gl_ledger_detail: ledger,
  gl_periods_view: periods, gl_sig_view: sig, journal_batch_summary: batches, gl_audit_logs: audit,
  accounting_journals: [{ code: "AC", label: "Journal des achats", sort_order: 1 }, { code: "OD", label: "Opérations diverses", sort_order: 5 }],
  // V366 : les écrans lisent les journaux de la société par la vue company_journals.
  company_journals: [{ code: "AC", label: "Journal des achats", sort_order: 1 }, { code: "OD", label: "Opérations diverses", sort_order: 5 }],
  journal_piece_counters: [{ journal_code: "AC", year: 2026, last_value: 123 }],
  accounting_frameworks: frameworks,
  annex_notes: [{ code: "3A", title: "Immobilisations brutes", line_order: 1, kind: "balance", normal_side: "debit", guidance: null }],
  annex_note_texts: [{ note_code: "3A", body: "Acquisition d'un groupe électrogène en novembre.", updated_at: "2026-11-20T10:00:00Z" }],
  // V362 / V369 : reprise des soldes préparée, comparée aux dettes fournisseurs reprises.
  gl_opening_imports: [{ id: "oi-1", balance_date: "2025-12-31", file_name: "balance.xlsx", status: "prepared", row_count: 3, error_count: 0,
    total_debit: 1_000_000, total_credit: 1_000_000, blocking: null, entry_id: null, created_by: "someone-else", created_at: "2026-01-05T08:00:00Z",
    validated_by: null, validated_at: null }],
  gl_opening_settings: [{ ap_concordance: "warn" }],
  fiscal_years: [{ id: "fy1", code: "2026", start_date: "2026-01-01", end_date: "2026-12-31", status: "open", result_amount: null }],
};
export const rpcs: Record<string, unknown> = {
  validate_gl_opening_import: { id: "oi-1", status: "validated", balance_date: "2025-12-31",
    ap_concordance: { balance_date: "2025-12-31", mode: "warn", concordant: false, gap: 100_000, gl_total: 600_000, ap_total: 500_000, accounts: [], other_dates: [] } },
  gl_opening_ap_concordance: {
    balance_date: "2025-12-31", mode: "warn", tolerance: 0, gl_total: 600_000, ap_total: 500_000, gap: 100_000, concordant: false,
    accounts: [{ account_id: "a401", code: "401100", name: "Fournisseurs", gl: 600_000, ap: 500_000, invoices: 4, gap: 100_000 }],
    other_dates: [{ batch_number: "RDF-2025-0002", cutoff_date: "2025-11-30", total: 100_000 }],
  },
  // V368 : déclaration de TVA d'un mois avec un écart à justifier (cartes, détail par code, concordance, écritures).
  vat_return_preview: {
    period_from: "2026-10-01", period_to: "2026-10-31",
    lines: [
      { side: "output", origin: "ar_invoice", tax_code_id: "t-18", tax_code: "TVA18", tax_name: "TVA 18 %", rate: 18, documents: 3, base: 1_000_000, vat: 180_000 },
      { side: "input", origin: "ap_invoice", tax_code_id: "t-18", tax_code: "TVA18", tax_name: "TVA 18 %", rate: 18, documents: 2, base: 500_000, vat: 90_000 },
    ],
    output_vat: 180_000, input_vat: 90_000, previous_credit: 0, vat_due: 90_000, credit_to_carry: 0,
    gl: { output: 180_000, input: 91_000, net: 89_000, explained_net: 90_000, mixed_accounts: 0, accounts: [
      { account_id: "a-4431", code: "4431", name: "TVA facturée sur ventes", side: "output", debit: 0, credit: 180_000, explained: 180_000 },
      { account_id: "a-4452", code: "4452", name: "TVA récupérable sur achats", side: "input", debit: 91_000, credit: 0, explained: -90_000 },
    ] },
    gap: 1_000, tolerance: 0, pending_documents: 0, concordant: false,
    unexplained_entries: [{ entry_id: "e-9", piece_number: "OD-2026-000099", entry_date: "2026-10-20", source: "manual", description: "Régularisation de TVA", account_code: "4452", amount: -1_000 }],
  },
  gl_balance: [
    { account_id: "a401", code: "401100", name: longLabel, account_type: "liability", opening_debit: 0, opening_credit: 2_000_000, period_debit: 0, period_credit: 12_500_000, closing_debit: 0, closing_credit: 14_500_000 },
    { account_id: "a521", code: "521000", name: "Banques locales", account_type: "asset", opening_debit: 2_000_000, opening_credit: 0, period_debit: 250_000, period_credit: 0, closing_debit: 2_250_000, closing_credit: 0 },
    { account_id: "a601", code: "601000", name: "Achats de marchandises", account_type: "expense", opening_debit: 0, opening_credit: 0, period_debit: 12_500_000, period_credit: 250_000, closing_debit: 12_250_000, closing_credit: 0 },
  ],
  gl_ledger: [
    { account_id: "a401", code: "401100", name: longLabel, line_kind: "opening", entry_id: null, entry_date: "2026-01-01", piece_number: null, journal_code: null, source: null, label: "Report à nouveau", debit: 0, credit: 2_000_000, balance: -2_000_000 },
    { account_id: "a401", code: "401100", name: longLabel, line_kind: "line", entry_id: "je1", entry_date: "2026-11-09", piece_number: "AC-2026-000123", journal_code: "AC", source: "ap_invoice", label: `Facture fournisseur FF-2026-11-0042 — ${longLabel}`, debit: 0, credit: 12_500_000, balance: -14_500_000 },
    { account_id: "a601", code: "601000", name: "Achats de marchandises", line_kind: "opening", entry_id: null, entry_date: "2026-01-01", piece_number: null, journal_code: null, source: null, label: "Report à nouveau", debit: 0, credit: 0, balance: 0 },
    { account_id: "a601", code: "601000", name: "Achats de marchandises", line_kind: "line", entry_id: "je1", entry_date: "2026-11-09", piece_number: "AC-2026-000123", journal_code: "AC", source: "ap_invoice", label: "Achat groupe électrogène", debit: 12_500_000, credit: 0, balance: 12_500_000 },
  ],
  annex_note_lines: [{ group_code: "AJ", group_label: "Matériel, mobilier et actifs biologiques", group_order: 1, account_code: "2441", account_name: "Matériel de bureau", opening: 1_000_000, increase: 12_500_000, decrease: 0, closing: 13_500_000 }],
  fiscal_year_opening_balances: [
    { account_code: "401100", account_name: longLabel, account_type: "liability", debit: 0, credit: 2_000_000 },
    { account_code: "521000", account_name: "Banques locales", account_type: "asset", debit: 2_000_000, credit: 0 },
  ],
  gl_document_setting: { show_signatures: true, entry_signatures: ["Préparé par", "Contrôlé par", "Approuvé par"], report_signatures: ["Le comptable", "Le gérant"], report_note: "Mention réglée par la société." },
  gl_control_findings: [{ check_code: "LARGE_ENTRY", severity: "warning", entry_id: "je1", piece_number: "AC-2026-000123", entry_date: "2026-11-09", amount: 12_500_000, detail: longLabel, reviewed: false, review_comment: null }],
  gl_integrity_checks: [{ check_code: "AUDIT_CHAIN", label: "Chaîne d'audit SHA-256", status: "pass", issues: 0, detail: "Aucune rupture" }],
  gl_subledger_reconciliation: [{ area: "AR", label: "Comptes clients (auxiliaire contre 411)", subledger: 14_290_000, ledger: 14_290_000, difference: 0, status: "pass", detail: "Concordant" },
    { area: "TRE", label: "Trésorerie : Banque principale / compte 521000", subledger: -250_000, ledger: 0, difference: -250_000, status: "warning", detail: "Solde du compte de trésorerie" }],
  treasury_reconciliation_gaps: [{ bank_account_id: "b1", account_name: "Banque principale", gl_code: "521000", kind: "ledger_only", entry_date: "2026-11-11", piece_number: "OD-2026-000046",
    description: longLabel, source: "reversal", ledger_amount: 250_000, treasury_amount: 0 }],
  financial_statement: [
    { line_code: "TA", label: "Ventes de marchandises", kind: "detail", amount: 25_000_000, amount_prior: 20_000_000 },
    { line_code: "XB", label: "Chiffre d'affaires (A + B + C + D)", kind: "total", amount: 25_000_000, amount_prior: 20_000_000 },
  ],
};

export async function seedGl(page: Page) {
  const access = { roles: ["admin"], permissions: [...ALL_PERMISSIONS, "accounting.chart", "accounting.chart_admin", "accounting.controls", "accounting.annex", "accounting.vat", "accounting.import", "accounting.import_validate", "accounting.export", "periods.close", "periods.reopen"] };
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: access }));
  for (const [fn, json] of Object.entries(rpcs)) await page.route(`**/rest/v1/rpc/${fn}*`, route => route.fulfill({ json }));
  for (const [table, json] of Object.entries(rows)) {
    await page.route(`**/rest/v1/${table}?*`, route => route.request().method() === "GET"
      ? route.fulfill({ json: route.request().headers()["accept"]?.includes("vnd.pgrst.object") ? (json as unknown[])[0] : json })
      : route.fallback());
  }
}

