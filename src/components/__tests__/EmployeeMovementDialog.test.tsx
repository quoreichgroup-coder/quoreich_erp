import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EmployeeMovementDialog } from "@/components/EmployeeMovementDialog";

const movement = {
  id: "m1", tenant_id: "t1", employee_id: "e1", movement_type: "promotion", effective_date: "2041-03-01", reason_code: "merite",
  reason: "Très bons résultats", status: "pending", before_values: { job_title: "comptable", base_salary: 250000 },
  after_values: { job_title: "chef-comptable", base_salary: 300000 }, decision_reason: null,
};

vi.mock("@/hooks/use-hr-data", () => ({
  useEmployeeMovements: () => ({ data: [movement], isLoading: false, isError: false }),
  useHrMovementReferences: () => ({ isLoading: false, isError: false, data: [
    { id: "r1", kind: "movement_type", code: "promotion", label: "Promotion", active: true },
    { id: "r2", kind: "reason_code", code: "merite", label: "Mérite", active: true },
    { id: "r3", kind: "job_title", code: "comptable", label: "Comptable", active: true },
    { id: "r4", kind: "job_title", code: "chef-comptable", label: "Chef comptable", active: true },
  ] }),
  useCreateEmployeeMovement: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDecideEmployeeMovement: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/Attachments", () => ({ Attachments: ({ docType, docId }: { docType: string; docId: string }) => <p>{`pièces ${docType} ${docId}`}</p> }));

afterEach(cleanup);

describe("EmployeeMovementDialog", () => {
  it("shows the history in French with reference labels, before → after, and the movement's attachments on demand", () => {
    render(<EmployeeMovementDialog employee={{ id: "e1", first_name: "Awa", last_name: "Diallo", currency: "XOF" } as never}
      open onOpenChange={() => {}} canCreate={false} canApprove={false} canViewHistory />);
    expect(screen.getByText("Promotion · effet le 01/03/2041")).toBeInTheDocument();
    expect(screen.getByText("En attente d’approbation")).toBeInTheDocument();
    expect(screen.queryByText("pending")).toBeNull();
    expect(screen.getByText("Mérite : Très bons résultats")).toBeInTheDocument();
    const changes = screen.getByLabelText("Changements du mouvement");
    expect(within(changes).getByText("Comptable → Chef comptable")).toBeInTheDocument();
    expect(within(changes).getByText(/250\s000 → 300\s000/)).toBeInTheDocument();
    expect(screen.queryByText("pièces employee_movement m1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pièces jointes" }));
    expect(screen.getByText("pièces employee_movement m1")).toBeInTheDocument();
  });
});
