import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProcurementControlSettings } from "@/components/ProcurementControlSettings";

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), canEdit: true }));
vi.mock("@/hooks/use-procurement-data", () => ({
  useProcurementSettings: () => ({ data: settings }),
  useUpdateProcurementSettings: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("@/hooks/use-my-access", () => ({
  useMyAccess: () => ({ data: { permissions: mocks.canEdit ? ["procurement.settings"] : [] } }),
}));
let settings: Record<string, unknown>;
beforeEach(() => {
  mocks.mutate.mockReset();
  mocks.canEdit = true;
  settings = { id: "settings", service_acceptance_second_person: true };
});

it("loads and saves the service acceptance rule", () => {
  render(<ProcurementControlSettings />);
  const control = screen.getByRole("switch", { name: "Service fait attesté par une autre personne" });
  expect(control).toBeChecked();
  fireEvent.click(control);
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ service_acceptance_second_person: false }));
});

it("requires procurement settings permission to change the rule", () => {
  mocks.canEdit = false;
  render(<ProcurementControlSettings />);
  expect(screen.getByRole("switch", { name: "Service fait attesté par une autre personne" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Enregistrer" })).not.toBeInTheDocument();
});

it("counts released production orders by default, and lets the company turn it off (V558)", () => {
  render(<ProcurementControlSettings />);
  const control = screen.getByRole("switch", { name: "Stock prévisionnel : compter les ordres de fabrication lancés" });
  expect(control).toBeChecked();
  fireEvent.click(control);
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ replenishment_include_production: false }));
});

it("keeps bank transfers under dual control, other methods stay optional (V613)", () => {
  settings.bank_control_methods = ["check"];
  render(<ProcurementControlSettings />);
  expect(screen.getByRole("switch", { name: "Double contrôle des coordonnées bancaires" })).toBeDisabled();
  expect(screen.getByRole("checkbox", { name: "Virement" })).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Virement" })).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox", { name: "Chèque" }));
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(mocks.mutate).toHaveBeenCalledWith(expect.objectContaining({ bank_control_methods: ["bank_transfer"] }));
  expect(mocks.mutate.mock.calls[0][0]).not.toHaveProperty("bank_dual_control");
});
