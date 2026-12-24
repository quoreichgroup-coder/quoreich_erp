import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Le récapitulatif de paie est écrit avec la police PDF standard (WinAnsi). Tout caractère hors de cet
 * encodage s'imprime mal : les puces de l'avancement, la flèche, l'avertissement, et surtout l'espace fine
 * insécable que `toLocaleString("fr-FR")` place dans les milliers (« 125/000 »). Les montants d'une paie en
 * devise à centimes ne doivent pas non plus être arrondis à l'unité.
 */
const mocks = vi.hoisted(() => ({ text: vi.fn(), autoTable: vi.fn(), save: vi.fn() }));
vi.mock("jspdf", () => ({
  default: vi.fn().mockImplementation(function FakePdf() {
    return {
      setFontSize: vi.fn(), setTextColor: vi.fn(), setPage: vi.fn(), text: mocks.text,
      getNumberOfPages: () => 1,
      internal: { pageSize: { getWidth: () => 595, getHeight: () => 842 } },
      save: mocks.save,
    };
  }),
}));
vi.mock("jspdf-autotable", () => ({ default: mocks.autoTable }));

import { exportPayrollRunRecapPDF } from "../payroll-recap-pdf";
import type { PayrollLine, PayrollRun } from "@/hooks/use-hr-data";
import type { HrPerms } from "../hr-roles";

const perms = {
  canCreateEmployee: false, canEditEmployee: false, canCreatePayrollRun: false, canApprovePayrollRun: false,
  canExecutePayroll: false, canAuditPayroll: false, canManageSettings: false, canExport: true, canViewSensitive: true,
  canManageCompensation: false, canManageBankDetails: false, canCreateEmployeeMovement: false,
  canApproveEmployeeMovement: false, canViewEmployeeHistory: false,
} satisfies HrPerms;

const run = {
  id: "run-1", tenant_id: "t-1", period: "2026-11", pay_date: "2026-11-30", status: "approved",
  gross_total: 1250000.5, net_total: 1000000.25, deductions_total: 100000, taxes_total: 150000.25,
  employer_charges_total: 205000, employee_count: 1, created_by: null, approved_by: null, executed_by: null,
  approved_at: "2026-11-30T10:00:00Z", executed_at: null, notes: null, payroll_country_code: "FR",
  payroll_currency_code: "EUR", payroll_rules_snapshot: null, created_at: "", updated_at: "",
} as PayrollRun;

const line = {
  employee_id: "emp-1", gross: 1250000.5, deductions: 100000, taxes: 150000.25, net: 1000000.25, employer_charges: 205000,
  employee: { first_name: "Awa", last_name: "Ouédraogo", matricule: "M-001" },
} as unknown as PayrollLine;

const posting = {
  lines: [
    { account_id: "a1", account: "661", label: "Salaires", debit: 1200000.5, credit: 0, employee_id: null, analytics: [] },
    { account_id: "a2", account: "6612", label: "Prime de panier", debit: 50000, credit: 0, employee_id: null, analytics: [] },
    { account_id: "a3", account: "422", label: "Net à payer", debit: 0, credit: 1250000.5, employee_id: null, analytics: [] },
  ],
  total_debit: 1250000.5, total_credit: 1250000.5, balanced: true,
};

/** Caractères que la police standard sait imprimer : Latin-1 et les ajouts Windows-1252. */
const WIN_ANSI = /^[\u0020-\u007e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178\n]*$/;

function printedStrings(): string[] {
  const strings: string[] = mocks.text.mock.calls.map((call) => String(call[0]));
  for (const [, options] of mocks.autoTable.mock.calls) {
    for (const row of [...(options.head ?? []), ...(options.body ?? [])]) strings.push(...row.map(String));
  }
  return strings;
}

beforeEach(() => { mocks.text.mockReset(); mocks.autoTable.mockReset(); mocks.save.mockReset(); });

describe("récapitulatif de paie PDF", () => {
  it("n'écrit que des caractères imprimables par la police standard, écriture déséquilibrée comprise", () => {
    exportPayrollRunRecapPDF(run, [line], perms, { ...posting, total_credit: 1, balanced: false });
    const unsafe = printedStrings().filter((s) => !WIN_ANSI.test(s));
    expect(unsafe).toEqual([]);
    expect(printedStrings().join("\n")).toMatch(/déséquilibrée/);
  });

  it("imprime les lignes que le serveur produit, sans rien recalculer", () => {
    exportPayrollRunRecapPDF({ ...run, status: "posted", entry_piece: "PA-2026-000007" }, [line], perms, posting);
    const printed = printedStrings().join("\n");
    expect(printed).toContain("PA-2026-000007");
    // Compte propre à une rubrique : un modèle à cinq lignes reconstruit dans le navigateur ne le connaît pas.
    expect(printed).toContain("6612");
    expect(printed).toContain("Prime de panier");
    expect(printed).not.toMatch(/déséquilibrée/);
  });

  it("dit que l'écriture n'est pas disponible plutôt que d'en fabriquer une", () => {
    exportPayrollRunRecapPDF(run, [line], perms, null);
    const printed = printedStrings().join("\n");
    expect(printed).toMatch(/Écriture non disponible/);
    expect(mocks.autoTable.mock.calls.map(([, o]) => o).some((o) => o.head?.[0]?.[0] === "Compte")).toBe(false);
  });

  it("réserve aux montants des colonnes qui ne les coupent pas", () => {
    exportPayrollRunRecapPDF(run, [line], perms, posting);
    const linesTable = mocks.autoTable.mock.calls.map(([, o]) => o).find((o) => o.head?.[0]?.[0] === "Employé");
    for (const i of [1, 2, 3, 4, 5]) expect(linesTable.columnStyles[i]).toEqual({ halign: "right", cellWidth: 72 });
  });

  it("garde les centimes d'une paie en devise à centimes", () => {
    exportPayrollRunRecapPDF(run, [line], perms, posting);
    const printed = printedStrings().join("\n");
    expect(printed).toContain("1 250 000,5");
    expect(printed).toContain("1 000 000,25");
  });
});
