import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  user: "author",
  permissions: ["accounting.approve_entry"] as string[],
  manualApproval: true,
  submit: vi.fn(),
  decide: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.user } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-gl-controls", () => ({ useGlControlSettings: () => ({ data: { manual_approval: mocks.manualApproval } }) }));
vi.mock("@/hooks/use-journal-data", () => ({
  useSubmitJournalEntry: () => ({ mutate: mocks.submit, isPending: false }),
  useDecideJournalEntry: () => ({ mutate: mocks.decide, isPending: false }),
}));

import { JournalEntryApproval } from "../JournalEntryApproval";
import { entryStatusLabel } from "@/lib/gl-labels";

const entry = (over: Record<string, unknown> = {}) => ({
  id: "je-1", tenant_id: "t", entry_number: "OD-1", entry_date: "2041-02-01", description: null, source: "manual",
  status: "draft", created_by: "author", created_at: "", posted_at: null, posted_by: null, lines: [], approval_status: null, ...over,
}) as any;

beforeEach(() => { mocks.user = "author"; mocks.permissions = ["accounting.entry", "accounting.approve_entry"]; mocks.manualApproval = true; mocks.submit.mockReset(); mocks.decide.mockReset(); });
afterEach(cleanup);

describe("JournalEntryApproval (V361)", () => {
  it("un brouillon manuel se soumet quand l'approbation est active", () => {
    render(<JournalEntryApproval entry={entry()} />);
    fireEvent.click(screen.getByTestId("je-submit"));
    expect(mocks.submit).toHaveBeenCalledWith("je-1");
  });

  it("sans le droit de saisie, un brouillon ne se soumet pas", () => {
    mocks.permissions = ["accounting.approve_entry"];
    const { container } = render(<JournalEntryApproval entry={entry()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("rien n'est proposé quand l'approbation est désactivée ou pour une écriture d'un module", () => {
    mocks.manualApproval = false;
    const { container, rerender } = render(<JournalEntryApproval entry={entry()} />);
    expect(container).toBeEmptyDOMElement();
    mocks.manualApproval = true;
    rerender(<JournalEntryApproval entry={entry({ source: "ar_invoice" })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("l'auteur ne voit pas les boutons de décision, même avec le droit", () => {
    render(<JournalEntryApproval entry={entry({ approval_status: "submitted", submitted_by: "author" })} />);
    expect(screen.queryByTestId("je-approve")).toBeNull();
    expect(screen.getByText(/Vous êtes l'auteur/)).toBeInTheDocument();
  });

  it("un approbateur tiers approuve, ou rejette avec un motif obligatoire", () => {
    mocks.user = "approver";
    render(<JournalEntryApproval entry={entry({ approval_status: "submitted", submitted_by: "author" })} />);
    fireEvent.click(screen.getByTestId("je-approve"));
    expect(mocks.decide).toHaveBeenCalledWith({ entryId: "je-1", approve: true });

    fireEvent.click(screen.getByTestId("je-reject"));
    expect(screen.getByTestId("je-reject-confirm")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motif du rejet"), { target: { value: " Mauvais compte " } });
    fireEvent.click(screen.getByTestId("je-reject-confirm"));
    expect(mocks.decide).toHaveBeenLastCalledWith({ entryId: "je-1", approve: false, comment: "Mauvais compte" }, expect.anything());
  });

  it("sans le droit, un tiers ne décide pas", () => {
    mocks.user = "other"; mocks.permissions = [];
    render(<JournalEntryApproval entry={entry({ approval_status: "submitted", submitted_by: "author" })} />);
    expect(screen.queryByTestId("je-approve")).toBeNull();
  });

  it("une écriture rejetée montre le motif et se soumet à nouveau", () => {
    render(<JournalEntryApproval entry={entry({ approval_status: "rejected", approval_comment: "Pièce manquante" })} />);
    expect(screen.getByText("Motif : Pièce manquante")).toBeInTheDocument();
    expect(screen.getByTestId("je-submit")).toHaveTextContent("Soumettre à nouveau");
    expect(entryStatusLabel({ status: "draft", approval_status: "rejected" })).toBe("Rejetée");
    expect(entryStatusLabel({ status: "draft", approval_status: "submitted" })).toBe("À approuver");
  });
});
