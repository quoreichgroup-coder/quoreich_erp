import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { HrMovementSettingsCard } from "@/components/HrMovementSettingsCard";

const mocks = vi.hoisted(() => ({ mutateAsync: vi.fn(), mutate: vi.fn(), data: [] as unknown[] }));
vi.mock("@/hooks/use-hr-data", () => ({
  useHrMovementReferences: () => ({ isLoading: false, isError: false, data: mocks.data }),
  useSaveHrMovementReference: () => ({ mutateAsync: mocks.mutateAsync, mutate: mocks.mutate, isPending: false }),
}));

describe("HrMovementSettingsCard", () => {
  beforeEach(() => { mocks.mutateAsync.mockReset().mockResolvedValue({ id: "movement" }); mocks.mutate.mockReset(); mocks.data = []; });

  it("persists a movement action from configured values", async () => {
    render(<HrMovementSettingsCard canManage />);
    fireEvent.change(screen.getByLabelText("Référentiel"), { target: { value: "movement_type" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "transfer" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Transfert" } });
    fireEvent.change(screen.getByLabelText("Champ modifiable en masse"), { target: { value: "department" } });
    fireEvent.change(screen.getByLabelText("Valeurs autorisées (une par ligne : valeur | libellé)"), { target: { value: "finance | Finance\noperations | Opérations" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(mocks.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      kind: "movement_type", code: "transfer", bulk_action_field: "department",
      bulk_action_options: [{ value: "finance", label: "Finance" }, { value: "operations", label: "Opérations" }],
    }));
  });

  it("refuses an action whose configured values are invalid", () => {
    render(<HrMovementSettingsCard canManage />);
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "transfer" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Transfert" } });
    fireEvent.change(screen.getByLabelText("Champ modifiable en masse"), { target: { value: "department" } });
    fireEvent.change(screen.getByLabelText("Valeurs autorisées (une par ligne : valeur | libellé)"), { target: { value: "finance | Finance\nfinance | Autre" } });
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });

  const ref = (id: string, kind: string, code: string, label: string, active = true, sort_order = 0) =>
    ({ id, kind, code, label, active, sort_order, bulk_action_field: null, bulk_action_options: [] });

  it("lists every referential in one table, filtered by referential and searchable, with the status", () => {
    mocks.data = [ref("1", "department", "fin", "Finance"), ref("2", "job_title", "cpt", "Comptable", false), ref("3", "department", "ops", "Opérations")];
    render(<HrMovementSettingsCard canManage />);
    const table = screen.getByRole("table", { name: "Valeurs des référentiels RH" });
    expect(within(table).getAllByRole("row")).toHaveLength(4);
    expect(within(table).getByText("Inactif")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Référentiel affiché"), { target: { value: "department" } });
    expect(within(table).queryByText("Comptable")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Rechercher (code, libellé)…"), { target: { value: "ops" } });
    expect(within(table).getAllByRole("row")).toHaveLength(2);
    expect(within(table).getByText("Opérations")).toBeInTheDocument();
  });

  it("locks the code and referential while editing, keeps the status and can cancel", async () => {
    mocks.data = [ref("2", "job_title", "cpt", "Comptable", false, 3)];
    render(<HrMovementSettingsCard canManage />);
    fireEvent.click(screen.getByRole("button", { name: "Modifier Comptable" }));
    expect(screen.getByText("Modifier « Comptable »")).toBeInTheDocument();
    expect(screen.getByLabelText("Code")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Référentiel")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Comptable principal" } });
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    await vi.waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      kind: "job_title", code: "cpt", label: "Comptable principal", active: false, sort_order: 3 })));
    fireEvent.click(screen.getByRole("button", { name: "Modifier Comptable" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(screen.getByText("Nouvelle valeur")).toBeInTheDocument();
    expect(screen.getByLabelText("Code")).toHaveValue("");
  });
});
