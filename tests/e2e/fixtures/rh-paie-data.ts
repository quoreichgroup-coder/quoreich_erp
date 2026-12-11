import { ALL_PERMISSIONS, type Page } from "./test";
import { seedTables } from "./audit-module";

// Données RH et paie aux libellés longs, partagées par les specs responsive et impressions du module.
export const longName = "Aïssata Marie-Claire Ouédraogo-Kaboré épouse Zongo";
export const longJob = "Responsable administrative et financière chargée de la consolidation des filiales";
export const longDept = "Direction administrative, financière et des ressources humaines du siège";
const HR = ["manage_employees", "create_payroll_run", "approve_payroll_run", "execute_payroll", "audit_payroll", "payroll_settings", "export",
  "view_sensitive", "manage_compensation", "manage_bank_details", "create_employee_movement", "approve_employee_movement",
  "view_employee_history", "manage_movement_settings", "manage_payroll_components"].map((a) => `hr.${a}`);

const employees = Array.from({ length: 4 }, (_, i) => ({
  id: `e${i}`, tenant_id: "t-1", matricule: `EMP-2026-0000${i + 1}`, first_name: i ? `Salarié ${i}` : "Aïssata Marie-Claire",
  last_name: i ? "Traoré" : "Ouédraogo-Kaboré épouse Zongo", email: null, phone: null, job_title: "RAF", department: "DAF",
  contract_type: "cdi", hire_date: "2021-03-15", end_date: null, base_salary: 1_250_000 + i * 1000, currency: "XOF",
  bank_account: "BF042 01001 012345678901 23", status: ["active", "suspended", "inactive", "terminated"][i],
}));
const references = [
  { id: "r1", tenant_id: "t-1", kind: "job_title", code: "RAF", label: longJob, active: true, sort_order: 0 },
  { id: "r2", tenant_id: "t-1", kind: "department", code: "DAF", label: longDept, active: true, sort_order: 0 },
  { id: "r3", tenant_id: "t-1", kind: "contract_type", code: "cdi", label: "Contrat à durée indéterminée", active: true, sort_order: 0 },
];
const runs = ["draft", "approved", "posted"].map((status, i) => ({
  id: `run${i}`, tenant_id: "t-1", period: `2026-${String(9 + i).padStart(2, "0")}`, pay_date: `2026-${String(9 + i).padStart(2, "0")}-28`, status,
  gross_total: 125_450_300, net_total: 98_765_432, deductions_total: 12_000_000, taxes_total: 14_684_868, employer_charges_total: 20_574_049,
  employee_count: 4, created_by: "other-user", approved_by: null, executed_by: null, approved_at: null, executed_at: null, notes: null,
  payroll_country_code: "BF", payroll_currency_code: "XOF", payroll_rules_snapshot: null, run_kind: "regular", created_at: "2026-11-01T08:00:00Z", updated_at: "2026-11-01T08:00:00Z",
}));
const lines = employees.map((e, i) => ({
  id: `l${i}`, tenant_id: "t-1", run_id: "run0", employee_id: e.id, gross: 31_362_575, deductions: 3_000_000, taxes: 3_671_217, net: 24_691_358,
  employer_charges: 5_143_512, department_snapshot: longDept,
  employee: { matricule: e.matricule, first_name: e.first_name, last_name: e.last_name, job_title: "RAF", hire_date: e.hire_date },
}));
const timeRequests = employees.map((e, i) => ({
  id: `tr${i}`, employee_id: e.id, employee_name: longName, matricule: e.matricule, type_id: "tt1", type_code: "CONGE", type_label: "Congé annuel payé",
  type_kind: "leave", unit: "day", start_date: "2026-12-14", end_date: "2026-12-31", quantity: 14, status: ["pending", "approved", "rejected", "cancelled"][i],
  reason: "Congé annuel pour raisons familiales avec déplacement à l'intérieur du pays",
}));
const balances = employees.map((e) => ({ employee_id: e.id, employee_name: longName, matricule: e.matricule, type_id: "tt1", type_label: "Congé annuel payé", unit: "day", acquired: 30, taken: 14, balance: 16 }));
const timeTypes = [{ id: "tt1", code: "CONGE", label: "Congé annuel payé acquis mensuellement", kind: "leave", unit: "day", count_method: "working", component_id: null,
  component_code: null, component_label: null, tracks_balance: true, accrual_per_month: 2.5, allow_negative_balance: false, requires_second_person: true, active: true, sort_order: 0 }];
const batch = { id: "b1", batch_number: "VIR-PAIE-2026-0001", run_id: "run2", period: "2026-11", bank_account_id: "a1", bank_account_name: "Coris Bank International — compte de paie",
  profile_id: "p1", profile_label: "Format Coris Bank", payment_date: "2026-11-28", currency: "XOF", status: "sent", total_amount: 98_765_432, line_count: 4,
  reference: null, created_by: "other-user", approved_by: "u", sent_at: "2026-11-28T08:00:00Z", file_name: "virements-paie-novembre.csv", file_sha256: null, cancelled_reason: null,
  lines: employees.map((e, i) => ({ id: `bl${i}`, line_number: i + 1, employee_id: e.id, matricule: e.matricule, beneficiary_name: longName,
    bank_account: e.bank_account, amount: 24_691_358, status: i ? "paid" : "pending", rejection_reason: null })) };

const rpcs: Record<string, unknown> = {
  list_hr_employees: employees, list_hr_movement_references: references, list_hr_time_requests: timeRequests, list_hr_leave_balances: balances,
  list_hr_time_types: timeTypes, list_payroll_payment_batches: [batch], list_hr_payroll_components: [], list_payroll_bases: [],
  list_payroll_runs: runs, list_payroll_lines: lines, list_payroll_run_variables: [],
  list_hr_employee_number_settings: { prefix: "EMP", include_year: true, separator: "-", number_width: 5, next_number: 5, default_status: "active" },
  my_hr_self_service: { employee: { id: "e0", matricule: "EMP-2026-00001", name: longName, approver_name: "Responsable RH" }, types: timeTypes, requests: timeRequests.map((r) => ({ ...r, decision_reason: null, transferred: false })), balances,
    to_approve: timeRequests.slice(0, 1) },
};
const rows: Record<string, unknown> = {
  payroll_runs: runs, payroll_lines: lines, payroll_component_lines: [
    { id: "c1", tenant_id: "t-1", run_id: "run0", employee_id: "e0", component_id: null, code_snapshot: "SALBASE", label_snapshot: "Salaire de base",
      kind: "earning", calculation_method: "fixed", calculation_base: 31_362_575, rate_snapshot: null, amount: 31_362_575, source_type: "base_salary", source_id: null, definition_snapshot: {} },
    { id: "c2", tenant_id: "t-1", run_id: "run0", employee_id: "e0", component_id: null, code_snapshot: "CNSS", label_snapshot: "Cotisation sociale salariale",
      kind: "deduction", calculation_method: "contribution", calculation_base: 31_362_575, rate_snapshot: 5.5, amount: 1_724_942, source_type: "contribution", source_id: null, definition_snapshot: {} }], payroll_run_variables: [], payroll_run_audit: [],
  payroll_register_view: lines.map((l, i) => ({ tenant_id: "t-1", period: runs[i % 3].period, status: "posted", matricule: l.employee.matricule, department: longDept, gross: l.gross, net: l.net })),
  payroll_bank_file_profiles: [{ id: "p1", tenant_id: "t-1", code: "CORIS", label: "Format Coris Bank International", bank_name: "Coris Bank", format_version: "2", separator: ";",
    encoding: "UTF-8", date_format: "DD/MM/YYYY", decimal_separator: ",", amount_decimals: 0, columns: [{ header: "Matricule" }, { header: "Bénéficiaire" }, { header: "Compte" }, { header: "Montant" }] }],
  hr_payroll_settings: { tenant_id: "t-1", country_code: "BF", currency_code: "XOF", employer_contribution_pct: 16, rules_validated_at: "2026-01-01T00:00:00Z" },
  tenants: { id: "t-1", name: "Société de test", legal_name: "Société burkinabè de distribution de matériels agricoles et industriels SA" },
};

export async function seedHr(page: Page) {
  await page.route("**/rest/v1/rpc/my_access", (route) => route.fulfill({ json: { roles: ["admin"], permissions: [...ALL_PERMISSIONS, ...HR] } }));
  for (const [fn, json] of Object.entries(rpcs)) await page.route(`**/rest/v1/rpc/${fn}`, (route) => route.fulfill({ json }));
  await seedTables(page, rows);
}

