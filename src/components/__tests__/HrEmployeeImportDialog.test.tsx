import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HrEmployeeImportDialog } from "@/components/HrEmployeeImportDialog";

const state = vi.hoisted(() => ({ settings: { currency_code: "XOF" } as Record<string, unknown> | null, versions: [] as Record<string, unknown>[], mutate: vi.fn(), createRefs: vi.fn(), canManage: true, simulate: vi.fn(), runs: [] as Record<string, unknown>[] }));

// jsdom's File reading never reaches Papa's streaming reader: parse the file's text with the real parser instead.
vi.mock("papaparse", async (importOriginal) => {
  const real = (await importOriginal<{ default: typeof import("papaparse") }>()).default;
  return { default: { ...real, parse: (input: unknown, config: Record<string, unknown>) =>
    input instanceof Blob ? (() => { const reader = new FileReader();
      reader.onload = () => real.parse(String(reader.result), config as never); reader.readAsText(input); })() : real.parse(input as string, config as never) } };
});

vi.mock("@/hooks/use-payroll-rules", () => ({
  usePayrollRuleVersions: () => ({ data: state.versions, isSuccess: true, isLoading: false }),
}));

vi.mock("@/hooks/use-hr-data", () => ({
  useEmployees: () => ({ data: [], isLoading: false }),
  useImportHrEmployees: () => ({ mutate: state.mutate, isPending: false }),
  useSimulateHrEmployeeImport: () => ({ mutate: state.simulate, isPending: false }),
  useHrImportRuns: () => ({ data: state.runs }),
  useCreateHrReferences: () => ({ mutate: state.createRefs, isPending: false }),
  useMyHrRoles: () => ({ canManageMovementSettings: state.canManage }),
  useHrMovementReferences: () => ({ data: [
    { kind: "contract_type", code: "cdi", label: "CDI", active: true },
    { kind: "department", code: "fin", label: "Finance", active: true },
  ], isLoading: false, isError: false, isSuccess: true }),
  useHrPayrollSettings: () => ({ data: state.settings, isSuccess: true, isLoading: false }),
}));

async function load(csv: string) {
  render(<HrEmployeeImportDialog open onOpenChange={() => {}} canCreate />);
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([csv], "salaries.csv", { type: "text/csv" })] } });
  await screen.findByText(/[1-9] lignes importables|[1-9] à corriger/);
}

describe("import des salariés", () => {
  it("signale sur sa ligne un contrat absent du référentiel et n'importe que les lignes valides", async () => {
    state.settings = { currency_code: "XOF" };
    await load("prenom,nom,contrat,service\nAwa,Diallo,CDI,Finance\nIssa,Kaboré,CDD,\n");
    expect(screen.getByText(/1 lignes importables · 1 à corriger/)).toBeInTheDocument();
    expect(screen.getByText(/Contrat « CDD » absent du référentiel/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Importer/ }));
    expect(state.mutate).toHaveBeenCalledWith([expect.objectContaining({ first_name: "Awa", contract_type: "CDI" })], expect.anything());
  });

  it("V178 : affiche le verdict de la base par ligne et bloque l'import tant qu'une ligne est refusée", async () => {
    state.settings = { currency_code: "XOF" };
    state.mutate.mockClear();
    state.simulate.mockImplementation((_input: unknown, options: { onSuccess: (r: unknown) => void }) => options.onSuccess({
      run_id: "r1", row_count: 2, ok_count: 1, error_count: 1,
      rows: [{ line: 1, status: "ok", matricule: "M-1" }, { line: 2, status: "error", message: "Matricule déjà utilisé" }],
    }));
    await load("prenom,nom,contrat\nAwa,Diallo,CDI\nIssa,Kaboré,CDI\n");
    fireEvent.click(screen.getByRole("button", { name: "Simuler l’import" }));
    expect(state.simulate).toHaveBeenCalledWith({ rows: [expect.objectContaining({ first_name: "Awa" }), expect.objectContaining({ first_name: "Issa" })], file_name: "salaries.csv" }, expect.anything());
    expect(screen.getByText("Accepté par la base")).toBeInTheDocument();
    expect(screen.getByText("Matricule déjà utilisé")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1 ligne(s) acceptée(s), 1 refusée(s)");
    expect(screen.getByRole("button", { name: /^Importer/ })).toBeDisabled();
  });

  it("V178 : montre le journal des simulations et imports", async () => {
    state.runs = [{ id: "j1", kind: "simulation", file_name: "paie.csv", row_count: 3, ok_count: 2, error_count: 1, report: [], created_by: null, created_at: "2026-12-03T10:00:00Z" }];
    render(<HrEmployeeImportDialog open onOpenChange={() => {}} canCreate />);
    const journal = screen.getByRole("table", { name: "Journal des simulations et imports de salariés" });
    expect(journal).toHaveTextContent("Simulation");
    expect(journal).toHaveTextContent("paie.csv");
    state.runs = [];
  });

  it("bloque l'import tant que la devise de paie n'est pas configurée", async () => {
    state.settings = null;
    await load("prenom,nom,contrat\nAwa,Diallo,CDI\n");
    expect(screen.getByRole("alert")).toHaveTextContent("Devise de paie non configurée");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Importer/ })).toBeDisabled());
  });

  it("accepte la devise d'une version de règles validée sans ancien paramétrage", async () => {
    state.settings = null;
    state.versions = [{ status: "validated", currency_code: "XOF", effective_from: "2026-10-01" }];
    await load("prenom,nom,contrat\nAwa,Diallo,CDI\n");
    expect(screen.queryByText(/Devise de paie non configurée/)).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Importer 1/ })).toBeEnabled());
    state.versions = [];
  });

  it("propose de créer les références manquantes du fichier, une fois chacune", async () => {
    state.settings = { currency_code: "XOF" };
    await load("prenom,nom,contrat,service,poste" + "\n" + "Awa,Diallo,CDD,Production,Chef de production" + "\n" + "Issa,Kaboré,CDD,Finance,Comptable" + "\n");
    const region = screen.getByRole("region", { name: "Références absentes du fichier" });
    expect(region).toHaveTextContent("Contrats : CDD");
    expect(region).toHaveTextContent("Services : Production");
    expect(region).toHaveTextContent("Postes : Chef de production, Comptable");
    fireEvent.click(screen.getByRole("button", { name: "Créer les 4 références manquantes" }));
    expect(state.createRefs).toHaveBeenCalledWith([
      { kind: "contract_type", code: "cdd", label: "CDD" },
      { kind: "department", code: "production", label: "Production" },
      { kind: "job_title", code: "chef-de-production", label: "Chef de production" },
      { kind: "job_title", code: "comptable", label: "Comptable" },
    ]);
  });

  it("sans le droit, nomme le droit au lieu du bouton", async () => {
    state.canManage = false;
    await load("prenom,nom,contrat" + "\n" + "Awa,Diallo,CDD" + "\n");
    expect(screen.queryByRole("button", { name: /références manquantes/ })).toBeNull();
    expect(screen.getByText(/hr\.manage_movement_settings/)).toBeInTheDocument();
    state.canManage = true;
  });
});
