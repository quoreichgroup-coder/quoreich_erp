import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";

const mocks = vi.hoisted(() => ({ permissions: [] as string[], separation: "author_and_editors", delegated: [] as object[] }));
const mutation = { mutate: vi.fn(), isPending: false };

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u-1" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-procurement-data", () => ({
  useSubmitProcurement: () => mutation, useApproveStep: () => mutation, useRejectStep: () => mutation,
  useRecallProcurement: () => mutation, useProcurementSettings: () => ({ data: { approval_separation: mocks.separation } }),
  useCancelProcurement: () => mutation, useDeleteProcurementDraft: () => mutation,
}));
vi.mock("@/hooks/use-approval-delegations", () => ({ useMyDelegatedApprovals: () => ({ data: mocks.delegated }) }));
vi.mock("@/hooks/use-member-name", () => ({ useMemberName: () => () => "Awa Traoré" }));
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

describe("pièce soumise : séparation (V610) et rappel (V615)", () => {
  const soumise = { id: "d-1", status: "pending_approval", created_by: "u-2", edited_by: [] as string[] };
  const file = [{ id: "a-1", doc_id: "d-1", status: "pending", level_order: 1, level_label: "L1" }];
  const voir = (doc: object) => render(<ProcurementLifecycleActions docType="PO" doc={{ ...soumise, ...doc }} approvals={file} onEdit={() => {}} />);
  const bouton = (name: string) => screen.queryByRole("button", { name });
  beforeEach(() => { mocks.permissions = ["procurement.approve_l1"]; mocks.separation = "author_and_editors"; });

  it("un tiers approuve et ne rappelle pas", () => {
    voir({});
    expect(bouton("Approuver")).toBeInTheDocument();
    expect(bouton("Rappeler en brouillon")).toBeNull();
  });
  it("un remplaçant approuve au nom du délégant (V617)", () => {
    mocks.permissions = [];
    mocks.delegated = [{ delegator_id: "u-3", doc_types: ["PO"], permissions: ["procurement.approve_l1"] }];
    voir({});
    mocks.delegated = [];
    expect(bouton("Approuver")).toBeInTheDocument();
    expect(screen.getByTestId("approval-level")).toHaveTextContent("au nom de Awa Traoré");
  });
  it("l'auteur rappelle et n'approuve pas", () => {
    voir({ created_by: "u-1" });
    expect(bouton("Approuver")).toBeNull();
    expect(bouton("Rappeler en brouillon")).toBeInTheDocument();
  });
  it("qui a modifié la pièce ne l'approuve pas, sauf réglage « auteur seulement »", () => {
    const { unmount } = voir({ edited_by: ["u-1"] });
    expect(bouton("Approuver")).toBeNull();
    expect(screen.getByTestId("approval-level")).toHaveTextContent("vous l'avez modifiée");
    unmount();
    mocks.separation = "author";
    voir({ edited_by: ["u-1"] });
    expect(bouton("Approuver")).toBeInTheDocument();
  });
  it("sans séparation, l'auteur approuve", () => {
    mocks.separation = "none";
    voir({ created_by: "u-1" });
    expect(bouton("Approuver")).toBeInTheDocument();
  });
});
