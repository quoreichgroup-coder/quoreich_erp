import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PayrollPayableBalances } from "../PayrollPayableBalances";

vi.mock("@/hooks/use-hr-data", () => ({
  usePayrollPayableBalances: () => ({ isLoading: false, isError: false, data: [
    { employee_id: "e1", matricule: "MAT-1", employee_name: "Awa Diallo", credited: 90000, debited: 90000, balance: 0 },
    { employee_id: "e2", matricule: "MAT-2", employee_name: "Issa Kaboré", credited: 45000, debited: 0, balance: 45000 },
    { employee_id: null, matricule: null, employee_name: "Écritures antérieures non ventilées", credited: 10000, debited: 0, balance: 10000 },
  ] }),
}));
vi.mock("@/components/ExportButtons", () => ({ ExportButtons: () => null }));

describe("V183 : soldes dus par salarié", () => {
  it("liste le reste dû par salarié et le total dû au personnel", () => {
    render(<PayrollPayableBalances />);
    const table = screen.getByRole("table", { name: "Soldes du net à payer par salarié" });
    expect(table).toHaveTextContent("Issa Kaboré");
    expect(table).toHaveTextContent("Écritures antérieures non ventilées");
    expect(table).toHaveTextContent(/Total dû au personnel\s*55\s?000/);
  });
});
