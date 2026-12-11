import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Employees from "@/pages/Employees";

const state = vi.hoisted(() => ({ employees: [] as Record<string, unknown>[], upsert: vi.fn() }));

vi.mock("@/hooks/use-hr-data", () => ({
    useMyHrRoles: () => ({ canCreateEmployee: true, canEditEmployee: true, canExport: false,
      canViewSensitive: true, canManageCompensation: true, canManageBankDetails: true,
      canCreateEmployeeMovement: false, canApproveEmployeeMovement: false, canViewEmployeeHistory: false }),
    useEmployees: () => ({ data: state.employees, isLoading: false, isError: false }),
    useHrEmployeeNumberSettings: () => ({ data: { prefix: "EMP", include_year: false, separator: "-", number_width: 5, next_number: 1, default_status: "active" } }),
    useUpsertEmployee: () => ({ mutateAsync: state.upsert, isPending: false }),
    useHrPayrollSettings: () => ({ data: null }),
    useTenantHrCurrency: () => ({ data: "XOF", isLoading: false }),
    useHrMovementReferences: () => ({ data: [{ id: "r1", kind: "contract_type", code: "cdi", label: "CDI", active: true, sort_order: 0 }] }),
}));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: [] } }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/EmployeeMovementDialog", () => ({ EmployeeMovementDialog: () => null }));
vi.mock("@/components/EmployeePayrollComponentsDialog", () => ({ EmployeePayrollComponentsDialog: () => null }));
vi.mock("@/components/ExportButtons", () => ({ ExportButtons: () => null }));
vi.mock("@/components/HrEmployeeUpdateDialog", () => ({ HrEmployeeUpdateDialog: () => null }));
vi.mock("@/components/HrEmployeeImportDialog", () => ({ HrEmployeeImportDialog: () => null }));
vi.mock("@/components/HrEmployeeBulkMovementDialog", () => ({ HrEmployeeBulkMovementDialog: () => null }));
vi.mock("@/components/EmployeeAnalytics", () => ({ EmployeeAnalytics: ({ employeeId }: { employeeId: string }) => <p>{`ventilation ${employeeId}`}</p> }));
vi.mock("@/components/Attachments", () => ({ Attachments: ({ docType, docId }: { docType: string; docId: string }) => <p>{`pièces ${docType} ${docId}`}</p> }));

describe("Employees page", () => {
  it("filtre par service sans planter quand la recherche ne correspond ni au matricule ni au nom", () => {
    state.employees = [
      { id: "e1", matricule: "EMP-00001", first_name: "Awa", last_name: "Diallo", job_title: null, department: "fin",
        contract_type: "cdi", hire_date: "2021-03-15", base_salary: 250000, currency: "XOF", bank_account: null, status: "active" },
      { id: "e2", matricule: "EMP-00002", first_name: "Issa", last_name: "Kaboré", job_title: null, department: null,
        contract_type: "cdi", hire_date: "2021-03-15", base_salary: 250000, currency: "XOF", bank_account: null, status: "active" },
    ];
    render(<Employees />);
    fireEvent.change(screen.getByPlaceholderText("Rechercher…"), { target: { value: "dial" } });
    expect(screen.getAllByText(/Diallo/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Kaboré/)).toBeNull();
    for (const nomComplet of ["Awa Diallo", "diallo awa", "  Awa   Diallo "]) {
      fireEvent.change(screen.getByPlaceholderText("Rechercher…"), { target: { value: nomComplet } });
      expect(screen.getAllByText(/Diallo/).length, nomComplet).toBeGreaterThan(0);
      expect(screen.queryByText(/Kaboré/)).toBeNull();
    }
    state.employees = [];
  });

  it("affiche le statut et la date d'embauche en français, pas leur code", () => {
    state.employees = [{ id: "e1", matricule: "EMP-00001", first_name: "Awa", last_name: "Diallo", job_title: null, department: null,
      contract_type: "cdi", hire_date: "2021-03-15", base_salary: 250000, currency: "XOF", bank_account: null, status: "suspended", end_date: "2041-04-30" }];
    render(<Employees />);
    expect(screen.getByText("Suspendu")).toBeInTheDocument();
    expect(screen.queryByText("suspended")).not.toBeInTheDocument();
    expect(screen.getByText("15/03/2021")).toBeInTheDocument();
    expect(screen.getByText("30/04/2041")).toBeInTheDocument();
    state.employees = [];
  });

  it("enregistre le mode de règlement choisi sur la fiche (virement par défaut)", async () => {
    state.employees = [{ id: "e1", matricule: "EMP-00001", first_name: "Awa", last_name: "Diallo", job_title: null, department: null,
      contract_type: "cdi", hire_date: "2021-03-15", base_salary: 250000, currency: "XOF", bank_account: null, status: "active" }];
    state.upsert.mockReset().mockResolvedValue("e1");
    render(<Employees />);
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    const mode = await screen.findByLabelText("Mode de règlement");
    expect(mode).toHaveValue("bank_transfer");
    expect(screen.getByText("pièces employee e1")).toBeInTheDocument();
    expect(screen.getByText("ventilation e1")).toBeInTheDocument();
    fireEvent.change(mode, { target: { value: "cash" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    await vi.waitFor(() => expect(state.upsert).toHaveBeenCalledWith(expect.objectContaining({ id: "e1", payment_method: "cash" })));
    state.employees = [];
  });

  it("survit au premier rendu du dialogue avant l'initialisation du dossier", async () => {
    render(<Employees />);
    fireEvent.click(screen.getByRole("button", { name: "Créer un employé" }));
    const save = await screen.findByRole("button", { name: "Enregistrer" });
    expect(save).toBeDisabled();
  });
});
