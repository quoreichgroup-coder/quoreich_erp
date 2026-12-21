import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";

const mocks = vi.hoisted(() => ({ permissions: [] as string[] }));
const mutation = { mutate: vi.fn(), isPending: false };

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u-1" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-procurement-data", () => ({
  useSubmitProcurement: () => mutation, useApproveStep: () => mutation, useRejectStep: () => mutation,
  useCancelProcurement: () => mutation, useDeleteProcurementDraft: () => mutation,
}));
vi.mock("@/hooks/use-budget-control", () => ({
  useBudgetOverrideDocument: () => mutation, useBudgetControlSettings: () => ({ data: undefined }),
}));

const afficher = (docType: "PR" | "PO") =>
  render(<ProcurementLifecycleActions docType={docType} doc={{ id: "d-1", status: "draft" }} approvals={[]} onEdit={() => {}} />);

describe("actions d'une pièce d'achat en brouillon", () => {
  beforeEach(() => { mocks.permissions = []; });

  it("un lecteur ne voit ni Modifier, ni Soumettre, ni Supprimer", () => {
    afficher("PO");
    for (const nom of ["Modifier", "Soumettre", "Supprimer"]) expect(screen.queryByRole("button", { name: nom })).toBeNull();
  });

  it("chaque pièce suit son propre droit de saisie", () => {
    mocks.permissions = ["procurement.requisition"];
    const { unmount } = afficher("PO");
    expect(screen.queryByRole("button", { name: "Soumettre" })).toBeNull();
    unmount();
    afficher("PR");
    expect(screen.getByRole("button", { name: "Soumettre" })).toBeInTheDocument();
  });
});
