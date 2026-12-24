import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PayrollDeclarations } from "../PayrollDeclarations";

vi.mock("@/hooks/use-hr-data", () => ({
  usePayrollDeclaration: () => ({ isLoading: false, isError: false, data: {
    period: "2041-01", runs_count: 1, currency: "XOF", gross_total: 150000, tax_total: 9000,
    social: [{ organism: "Caisse sociale", code: "RET", label: "Retraite", employees: 2, employee_base: 150000, employee_amount: 8250, employer_base: 150000, employer_amount: 24000, total: 32250 },
             { organism: null, code: "AT", label: "Accident du travail", employees: 2, employee_base: 0, employee_amount: 0, employer_base: 150000, employer_amount: 3000, total: 3000 }],
    social_lines: [], tax_lines: [{ employee_id: "e1", matricule: "MAT-1", employee_name: "Awa Diallo", gross: 100000, tax: 9000 }],
  } }),
}));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: [], roles: [] } }) }));
vi.mock("@/components/PayrollLedgerPanels", () => ({ PayrollDeclarationSettlement: ({ period }: { period: string }) => <div data-testid="settlement">{period}</div> }));
vi.mock("@/components/ExportButtons", () => ({ ExportButtons: ({ label }: { label: string }) => <button>{label}</button> }));

describe("V184 : déclarations sociales et fiscales", () => {
  it("regroupe les cotisations par organisme paramétré et liste l'impôt par salarié", () => {
    render(<PayrollDeclarations canExport />);
    const social = screen.getByRole("table", { name: "Cotisations par organisme" });
    expect(social).toHaveTextContent("Caisse sociale");
    expect(social).toHaveTextContent("Organisme non renseigné");
    expect(screen.getByRole("table", { name: "Impôt sur salaires par salarié" })).toHaveTextContent("Awa Diallo");
    expect(screen.getByRole("status")).toHaveTextContent(/cotisations 35\s?250 XOF/);
    expect(screen.getByRole("button", { name: "Déclaration sociale" })).toBeInTheDocument();
  });
  it("cache les exports sans droit d'export", () => {
    render(<PayrollDeclarations canExport={false} />);
    expect(screen.queryByRole("button", { name: "Déclaration fiscale" })).toBeNull();
  });
});
