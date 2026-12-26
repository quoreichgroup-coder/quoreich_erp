import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  user: "approver", permissions: ["accounting.approve_entry"] as string[], on: true, entries: [] as any[], decide: vi.fn(), prompt: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.user } }), useOptionalAuth: () => ({ user: { id: mocks.user } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-gl-controls", () => ({ useGlControlSettings: () => ({ data: { manual_approval: mocks.on } }) }));
vi.mock("@/hooks/use-rbac-data", () => ({ useTenantProfiles: () => ({ data: [{ id: "author", full_name: "Awa Comptable" }] }) }));
vi.mock("@/lib/app-dialogs", () => ({ appPrompt: mocks.prompt }));
vi.mock("@/hooks/use-journal-data", () => ({
  AFTER_DECISION: ["journal-entries"], decideJournalEntry: mocks.decide,
  useJournalEntries: () => ({ data: mocks.entries, isPending: false, error: null }),
  useSubmitJournalEntry: () => ({ mutate: vi.fn(), isPending: false }),
  useDecideJournalEntry: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { GlApprovalQueue } from "../GlApprovalQueue";

const entry = (id: string, over: Record<string, unknown> = {}) => ({
  id, entry_number: id, entry_date: "2041-02-01", description: `Libellé ${id}`, source: "manual", status: "draft",
  created_by: "author", submitted_by: "author", approval_status: "submitted",
  lines: [{ id: `${id}-1`, debit: 500, credit: 0 }, { id: `${id}-2`, debit: 0, credit: 500 }], ...over,
});
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><GlApprovalQueue /></MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  Object.assign(mocks, { user: "approver", permissions: ["accounting.approve_entry"], on: true });
  mocks.entries = [entry("OD-2"), entry("OD-1", { entry_date: "2041-01-05" }), entry("OD-A-MOI", { created_by: "approver", submitted_by: "approver" }),
    entry("OD-REJET", { approval_status: "rejected", approval_comment: "Mauvais compte" }), entry("OD-OK", { status: "posted", approval_status: "approved" }),
    entry("VT-1", { source: "ar_invoice", approval_status: null })];
  mocks.decide.mockReset().mockResolvedValue({}); mocks.prompt.mockReset();
});
afterEach(cleanup);

describe("GlApprovalQueue", () => {
  it("liste les seules écritures en attente, la plus ancienne d'abord", () => {
    show();
    const rows = screen.getAllByTestId("gl-approval-row").map((r) => r.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("OD-1");
    expect(rows[0]).toContain("Awa Comptable");
  });

  it("approuve en groupe, sans jamais inclure sa propre écriture", async () => {
    show();
    expect(screen.queryByLabelText("Sélectionner l'écriture OD-A-MOI")).toBeNull();
    fireEvent.click(screen.getByLabelText("Sélectionner toutes les écritures à approuver"));
    fireEvent.click(screen.getByRole("button", { name: "Approuver et comptabiliser (2)" }));
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledTimes(2));
    expect(mocks.decide.mock.calls.map(([a]) => [a.entryId, a.approve])).toEqual([["OD-1", true], ["OD-2", true]]);
  });

  it("le rejet groupé exige un motif", async () => {
    mocks.prompt.mockResolvedValueOnce("  ").mockResolvedValueOnce(" Pièce manquante ");
    show();
    fireEvent.click(screen.getByLabelText("Sélectionner l'écriture OD-1"));
    fireEvent.click(screen.getByRole("button", { name: "Rejeter (1)" }));
    await waitFor(() => expect(mocks.prompt).toHaveBeenCalledTimes(1));
    expect(mocks.decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Rejeter (1)" }));
    await waitFor(() => expect(mocks.decide).toHaveBeenCalledWith({ entryId: "OD-1", approve: false, comment: "Pièce manquante" }));
  });

  it("sans le droit, aucune sélection ; les rejetées montrent leur motif", () => {
    mocks.permissions = [];
    show();
    expect(screen.queryByLabelText("Sélectionner l'écriture OD-1")).toBeNull();
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "rejected" } });
    expect(screen.getByText("Motif : Mauvais compte")).toBeInTheDocument();
  });

  it("signale l'approbation désactivée et mène aux paramètres", () => {
    mocks.on = false;
    show();
    expect(screen.getByTestId("gl-approval-off").querySelector("a")).toHaveAttribute("href", "/journal/settings?tab=controls");
  });
});
