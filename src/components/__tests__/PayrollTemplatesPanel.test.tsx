import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PayrollTemplatesPanel } from "@/components/PayrollTemplatesPanel";
const m = vi.hoisted(() => ({ preview: vi.fn(), apply: vi.fn(), save: vi.fn(), allowed: true }));
vi.mock("@/hooks/use-payroll-templates", () => ({
  usePayrollTemplates: () => ({ data: [{ id: "model-1", code: "BM-1", label: "Mensuel", revision: 1, active: true, revisions: [{ revision: 1, effective_from: "2038-01-01", effective_to: null, lines: [{ id: "line-1", component_id: "c1", code: "BONUS", label: "Prime", calculation_method: "fixed", amount: 5000, amount_override: null, quantity: null }] }] }], isLoading: false, refetch: vi.fn() }),
  useSavePayrollTemplate: () => ({ mutateAsync: m.save }),
  usePreviewPayrollTemplate: () => ({ mutateAsync: m.preview }),
  useApplyPayrollTemplate: () => ({ mutateAsync: m.apply }),
  usePayrollTemplateAccess: () => m.allowed,
}));
vi.mock("@/hooks/use-hr-data", () => ({ useEmployees: () => ({ data: [{ id: "e1", matricule: "RH-1", first_name: "Awa", last_name: "Test", status: "inactive" }] }), useHrPayrollComponents: () => ({ data: [{ id: "c1", code: "BONUS", label: "Prime", calculation_method: "fixed", amount: 5000 }] }) }));
beforeEach(() => {
  // jsdom does not implement the scrolling used by the real Radix selector.
  Element.prototype.scrollIntoView = vi.fn();
  vi.clearAllMocks(); m.allowed = true;
  m.preview.mockResolvedValue({ preview_hash: "server-hash-1", blocked: 0, created: 1, existing: 0, preserved: 1, rows: [{ employee_id: "e1", matricule: "RH-1", component_id: "c1", component_code: "BONUS", action: "preserved_exception", reason: "Affectation existante conservée", amount_override: null, quantity: null, existing: [{ id: "old-assignment", amount_override: 7200, quantity: 12, active: false, effective_from: "2038-01-01", effective_to: null }] }, { employee_id: "e1", component_id: "c2", component_code: "MEAL", action: "create" }] });
  m.apply.mockResolvedValue({ created: 1, existing: 0, preserved: 1, blocked: 0, rows: [] });
});
const set = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function selectTemplate() {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Modèle à appliquer" }), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: "BM-1 · Mensuel" }));
}
describe("payroll template additive application", () => {
  it("previews preserved overrides, quantities and inactive assignments before confirming only source references", async () => {
    render(<PayrollTemplatesPanel employeeIds={["e1"]} />);
    await selectTemplate(); set("Date d'effet du modèle", "2038-05-01");
    expect(screen.queryByRole("button", { name: "Confirmer les ajouts" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Simuler l'application" }));
    expect(await screen.findByText("Affectation existante conservée")).toBeTruthy();
    expect(screen.getByText(/7.200.*12.*Inactive/)).toBeTruthy();
    expect(m.apply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirmer les ajouts" }));
    await waitFor(() => expect(m.apply).toHaveBeenCalledWith({ templateId: "model-1", input: { revision: 1, employee_ids: ["e1"], effective_from: "2038-05-01", effective_to: null, preview_hash: "server-hash-1" } }));
    expect(await screen.findByText(/1 ajout.*1 exception.*conserv/)).toBeTruthy();
  });
  it("invalidates simulation after a date changes and blocks stale confirmation", async () => {
    render(<PayrollTemplatesPanel employeeIds={["e1"]} />); await selectTemplate(); set("Date d'effet du modèle", "2038-05-01");
    fireEvent.click(screen.getByRole("button", { name: "Simuler l'application" })); await screen.findByRole("button", { name: "Confirmer les ajouts" });
    set("Date d'effet du modèle", "2038-06-01"); expect(screen.queryByRole("button", { name: "Confirmer les ajouts" })).toBeNull(); expect(m.apply).not.toHaveBeenCalled();
  });
  it("does not offer template changes without sensitive configuration permission", () => {
    m.allowed = false; render(<PayrollTemplatesPanel employeeIds={["e1"]} />);
    expect(screen.queryByRole("button", { name: "Simuler l'application" })).toBeNull();
  });
});
