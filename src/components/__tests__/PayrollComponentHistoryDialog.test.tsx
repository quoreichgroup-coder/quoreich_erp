import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { PayrollComponentHistoryDialog } from "@/components/PayrollComponentHistoryDialog";

vi.mock("@/hooks/use-hr-data", () => ({
  useHrPayrollComponentHistory: () => ({ isLoading: false, isError: false, isSuccess: true, data: [
    { seq: 2, component_id: "c1", component_code: "PRIME", action: "updated", changed_by: "u1", changed_at: "2026-12-03T10:00:00Z",
      changes: { amount: { before: 15000, after: 20000 } } },
    { seq: 1, component_id: "c1", component_code: "PRIME", action: "created", changed_by: null, changed_at: "2026-12-01T10:00:00Z",
      changes: { code: { before: null, after: "PRIME" } } },
  ] }),
}));
vi.mock("@/hooks/use-rbac-data", () => ({ useTenantProfiles: () => ({ data: [{ id: "u1", full_name: "Awa Diallo" }] }) }));

describe("V179 : fenêtre d'historique d'une rubrique", () => {
  it("montre l'auteur, l'avant et l'après de chaque modification, la plus récente d'abord", () => {
    render(<PayrollComponentHistoryDialog component={{ id: "c1", code: "PRIME", label: "Prime" }} onClose={() => {}} />);
    const events = within(screen.getByRole("list", { name: "Modifications de la rubrique" })).getAllByRole("listitem");
    expect(events[0]).toHaveTextContent("Modification");
    expect(events[0]).toHaveTextContent("Awa Diallo");
    expect(events[0]).toHaveTextContent(/15\s?000/);
    expect(events[0]).toHaveTextContent(/20\s?000/);
    expect(events[1]).toHaveTextContent("Création");
    expect(events[1]).toHaveTextContent("Reprise de l'existant");
  });
});
