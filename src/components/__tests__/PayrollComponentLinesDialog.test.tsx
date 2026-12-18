import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PayrollComponentLinesDialog } from "../PayrollComponentLinesDialog";

const mocks = vi.hoisted(() => ({
  company: { data: { name: "Entreprise A" } as { name: string } | undefined, isLoading: false, isError: false },
  csv: vi.fn(), doc: vi.fn().mockResolvedValue(undefined),
  ytd: { isLoading: false, isError: false, data: undefined } as { isLoading: boolean; isError: boolean; error?: Error; data?: Record<string, unknown> },
}));
vi.mock("@/hooks/use-hr-data", () => ({
  useHrCompanyContext: () => mocks.company,
  usePayrollYearToDate: () => mocks.ytd,
  usePayrollComponentLines: () => ({ isLoading: false, isError: false, data: [
    { code_snapshot: "HIDDEN", label_snapshot: "Interne", kind: "earning", amount: 100, calculation_base: 100, rate_snapshot: null, source_type: "employee_assignment", definition_snapshot: { printable: false } },
    { code_snapshot: "LAST", label_snapshot: "Prime", kind: "earning", amount: 200, calculation_base: 200, rate_snapshot: null, source_type: "employee_assignment", definition_snapshot: { printable: true } },
    { code_snapshot: "FIRST", label_snapshot: "Salaire", kind: "earning", amount: 1000, calculation_base: 1000, rate_snapshot: null, source_type: "base_salary", definition_snapshot: {} },
  ] }),
}));
vi.mock("@/lib/csv-export", () => ({ exportToCSV: mocks.csv }));
// Bulletin en PDF et en Excel : même pièce (identité, salarié, rubriques, totaux, signatures).
vi.mock("@/components/DocumentDetail", () => ({ exportDocument: mocks.doc }));

const identity = { matricule: "MAT-42", jobTitle: "Comptable principale", department: "Finance", hireDate: "2021-03-15" };
function show(canExport = true, extra: Partial<typeof identity> = identity) {
  render(<PayrollComponentLinesDialog open onOpenChange={vi.fn()} canExport={canExport}
    runId="run-1" run={{ period: "2026-11", pay_date: "2026-11-30", payroll_currency_code: "XAF" }}
    employee={{ id: "employee-1", name: "Awa Diallo · MAT-42", gross: 1300, deductions: 100, taxes: 50, net: 1150, employerCharges: 200, ...extra }} />);
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.company = { data: { name: "Entreprise A" }, isLoading: false, isError: false };
  mocks.ytd = { isLoading: false, isError: false, data: undefined };
});

describe("bulletin individuel", () => {
  it("respecte la visibilité et l'ordre figés des rubriques dans les trois exports", async () => {
    show();
    expect(screen.queryByText("Interne")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Excel" }));
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(2));
    const csvRows = mocks.csv.mock.calls[0][0];
    expect(csvRows.filter((r: { code: string }) => ["FIRST", "LAST", "HIDDEN"].includes(r.code)).map((r: { code: string }) => r.code)).toEqual(["LAST", "FIRST"]);
    expect(csvRows).toContainEqual(expect.objectContaining({ label: "Awa Diallo · MAT-42" }));
    expect(csvRows).toContainEqual(expect.objectContaining({ code: "NET_A_PAYER", amount: 1150 }));
    expect(mocks.doc.mock.calls.map((c) => c[0])).toEqual(["xlsx", "pdf"]);
    for (const [, d] of mocks.doc.mock.calls) {
      expect(d.rows.map((r: string[]) => r[0]).filter((c: string) => ["FIRST", "LAST", "HIDDEN"].includes(c))).toEqual(["LAST", "FIRST"]);
      expect(d.header).toContainEqual(["Salarié", "Awa Diallo · MAT-42"]);
      expect(d.footer).toContainEqual(["Net à payer", expect.stringContaining("1"), true]);
      expect(d.currency).toBe("XAF");
    }
  });
  it("V181 : affiche et imprime les cumuls de l'année jusqu'au bulletin", async () => {
    mocks.ytd = { isLoading: false, isError: false, data: { year: "2026", from_period: "2026-01", to_period: "2026-11", runs_count: 11, gross: 14300, deductions: 1100, taxes: 550, net: 12650, employer_charges: 2200 } };
    show();
    const cumuls = screen.getByRole("region", { name: "Cumuls de l'année" });
    expect(cumuls).toHaveTextContent("Cumuls 2026 (janvier à novembre) · 11 cycle(s)");
    expect(cumuls).toHaveTextContent(/14\s?300/);
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(1));
    expect(mocks.csv.mock.calls[0][0]).toContainEqual(expect.objectContaining({ code: "CUMUL_NET", amount: 12650 }));
    expect(mocks.doc.mock.calls[0][1].footer).toContainEqual(["Cumuls 2026 (janvier à novembre)", expect.stringMatching(/Brut 14\s?300/)]);
  });

  it("V181 : bloque les documents quand les cumuls sont illisibles", () => {
    mocks.ytd = { isLoading: false, isError: true, error: new Error("Droit insuffisant"), data: undefined };
    show();
    expect(screen.getByRole("alert")).toHaveTextContent("Cumuls annuels illisibles : Droit insuffisant");
    expect(screen.getByRole("button", { name: "PDF" })).toBeDisabled();
  });

  it("identifie le salarié sur le bulletin : matricule, emploi, service, date d'entrée", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(1));
    const header = mocks.doc.mock.calls[0][1].header;
    expect(header).toContainEqual(["Matricule", "MAT-42"]);
    expect(header).toContainEqual(["Emploi", "Comptable principale"]);
    expect(header).toContainEqual(["Service", "Finance"]);
    expect(header).toContainEqual(["Date d'entrée", "15/03/2021"]);
    expect(header).toContainEqual(["Date de paiement", "30/11/2026"]);
  });
  it("D-02 : imprime le mode de règlement et la mention de confidentialité", async () => {
    show(true, { ...identity, paymentMethod: "mobile_money" } as typeof identity);
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(1));
    const doc = mocks.doc.mock.calls[0][1];
    expect(doc.header).toContainEqual(["Mode de règlement", "Mobile money"]);
    expect(doc.notes).toContain("Document confidentiel");
    expect(doc.header).toContainEqual(["Référence du bulletin", "BUL-2026-11-MAT-42-RUN-1"]);
  });
  it("D-02 : écrit « non renseigné » quand le mode de règlement n'est pas visible", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(1));
    expect(mocks.doc.mock.calls[0][1].header).toContainEqual(["Mode de règlement", "non renseigné"]);
  });
  it("écrit « non renseigné » plutôt que d'omettre une information d'identité absente", async () => {
    show(true, {});
    fireEvent.click(screen.getByRole("button", { name: "PDF" }));
    await waitFor(() => expect(mocks.doc).toHaveBeenCalledTimes(1));
    const header = mocks.doc.mock.calls[0][1].header;
    expect(header).toContainEqual(["Emploi", "non renseigné"]);
    expect(header).toContainEqual(["Date d'entrée", "non renseignée"]);
  });
  it("attend l'identité de l'employeur avant d'autoriser les documents", () => {
    mocks.company = { data: undefined, isLoading: true, isError: false };
    show();
    for (const name of ["CSV", "Excel", "PDF"]) expect(screen.getByRole("button", { name })).toBeDisabled();
  });
  it("réserve les téléchargements au droit d'export", () => {
    show(false);
    for (const name of ["CSV", "Excel", "PDF"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  });
});


