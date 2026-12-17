import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HrEmployeeUpdateDialog } from "@/components/HrEmployeeUpdateDialog";

const state = vi.hoisted(() => ({ simulate: vi.fn(), apply: vi.fn(), sensitive: true }));
vi.mock("papaparse", async (importOriginal) => {
  const real = (await importOriginal<{ default: typeof import("papaparse") }>()).default;
  return { default: { ...real, parse: (input: unknown, config: Record<string, unknown>) => {
    const reader = new FileReader();
    reader.onload = () => real.parse(String(reader.result), config as never);
    reader.readAsText(input as Blob);
  } } };
});
vi.mock("@/hooks/use-hr-data", () => ({
  useEmployees: () => ({ data: [{ matricule: "EMP-1" }], isLoading: false }),
  useMyHrRoles: () => ({ canCreateEmployeeMovement: true, canViewSensitive: state.sensitive }),
  useHrMovementReferences: () => ({ data: [
    { kind: "movement_type", code: "salary_change", label: "Revalorisation", active: true },
    { kind: "reason_code", code: "promotion", label: "Promotion", active: true },
  ], isLoading: false, isError: false }),
  useSimulateHrEmployeeUpdates: () => ({ mutate: state.simulate, isPending: false }),
  useImportHrEmployeeUpdates: () => ({ mutate: state.apply, isPending: false }),
}));

beforeEach(() => { vi.clearAllMocks(); state.sensitive = true; });
afterEach(cleanup);

async function load(csv: string) {
  render(<HrEmployeeUpdateDialog open onOpenChange={() => {}} canUpdate />);
  fireEvent.change(screen.getByLabelText("Fichier de mise à jour CSV"), {
    target: { files: [new File([csv], "mouvements.csv", { type: "text/csv" })] },
  });
  await screen.findByText(/mouvements.csv ·/);
  await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
}

const movementCsv = "matricule,movement_type,effective_date,reason_code,reason,base_salary\nEMP-1,Revalorisation,01/01/2099,Promotion,Revalorisation annuelle,300000\n";

it("shows a pending movement proposal and confirms the exact simulated content", async () => {
  state.simulate.mockImplementation((_input, options) => options.onSuccess({ run_id: "simulation-1", rows: [{ line: 1, status: "ok" }] }));
  await load(movementCsv);
  expect(screen.getByText(/Mouvement à approuver : salary_change/)).toHaveTextContent("300000");
  expect(screen.getByRole("button", { name: /Appliquer/ })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Simuler" }));
  expect(state.simulate).toHaveBeenCalledWith(expect.objectContaining({ rows: [expect.objectContaining({ fields: {},
    movement: expect.objectContaining({ effective_date: "2099-01-01", after_values: { base_salary: 300000 } }) })] }), expect.anything());
  fireEvent.click(screen.getByRole("button", { name: /Appliquer/ }));
  expect(state.apply).toHaveBeenCalledWith({ simulation_id: "simulation-1", rows: state.simulate.mock.calls[0][0].rows }, expect.anything());
});

it("blocks the whole file when a row is invalid", async () => {
  await load("matricule,phone\nEMP-1,71000000\nUNKNOWN,72000000\n");
  expect(screen.getByText(/Matricule inconnu/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Simuler" })).toBeDisabled();
  expect(state.apply).not.toHaveBeenCalled();
});

it("refuses a salary proposal without permission to view sensitive data", async () => {
  state.sensitive = false;
  await load(movementCsv);
  expect(screen.getByRole("alert")).toHaveTextContent("lecture des données sensibles");
  expect(screen.getByRole("button", { name: "Simuler" })).toBeDisabled();
});
