import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  permissions: ["accounting.lettering"] as string[],
  accounts: [{ id: "acc-401", code: "401", name: "Fournisseurs", normal_balance: "credit" }] as any[],
  items: [] as any[],
  proposals: [] as any[],
  history: [] as any[],
  letter: vi.fn(),
  letterAsync: vi.fn(),
  unletter: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-gl-lettering", () => ({
  useLetterableAccounts: () => ({ data: mocks.accounts, isPending: false }),
  useOpenItems: () => ({ data: mocks.items, isPending: false, error: null }),
  useLetteringProposals: () => ({ data: mocks.proposals }),
  useLetterings: () => ({ data: mocks.history }),
  useLetterLines: () => ({ mutate: mocks.letter, mutateAsync: mocks.letterAsync, isPending: false }),
  useUnletter: () => ({ mutate: mocks.unletter, isPending: false }),
}));

import { GlLettering } from "../GlLettering";

const item = (id: string, piece: string, debit: number, credit: number) => ({
  line_id: id, entry_id: "e-" + id, piece_number: piece, entry_date: "2041-01-10", description: "Ligne " + id,
  debit, credit, lettering_id: null, lettering_code: null, lettering_kind: null, group_residual: null,
});

beforeEach(() => {
  mocks.permissions = ["accounting.lettering"];
  mocks.items = [item("f", "AC-1", 0, 1000), item("r1", "BQ-1", 600, 0), item("r2", "BQ-2", 400, 0)];
  mocks.proposals = []; mocks.history = [];
  mocks.letter.mockReset(); mocks.letterAsync.mockReset(); mocks.unletter.mockReset();
});
afterEach(cleanup);

describe("GlLettering (V363)", () => {
  it("annonce partiel puis complet et lettre la sélection", () => {
    render(<GlLettering />);
    fireEvent.click(screen.getByLabelText("Sélectionner AC-1"));
    fireEvent.click(screen.getByLabelText("Sélectionner BQ-1"));
    expect(screen.getByTestId("lettering-footer")).toHaveTextContent("Lettrage partiel");
    fireEvent.click(screen.getByLabelText("Sélectionner BQ-2"));
    expect(screen.getByTestId("lettering-footer")).toHaveTextContent("Lettrage complet");
    fireEvent.click(screen.getByTestId("gl-letter"));
    expect(mocks.letter.mock.calls[0][0].lineIds.sort()).toEqual(["f", "r1", "r2"]);
  });

  it("lettre toutes les propositions une à une", async () => {
    mocks.proposals = [
      { debit_line_id: "d1", credit_line_id: "c1", amount: 250, debit_date: "2041-03-10", credit_date: "2041-03-01", debit_piece: "BQ-3", credit_piece: "AC-3", debit_label: "", credit_label: "" },
      { debit_line_id: "d2", credit_line_id: "c2", amount: 90, debit_date: "2041-03-11", credit_date: "2041-03-02", debit_piece: "BQ-4", credit_piece: "AC-4", debit_label: "", credit_label: "" },
    ];
    mocks.letterAsync.mockResolvedValue({});
    render(<GlLettering />);
    fireEvent.click(screen.getByTestId("lettering-accept-all"));
    await vi.waitFor(() => expect(mocks.letterAsync).toHaveBeenCalledTimes(2));
    expect(mocks.letterAsync.mock.calls[1][0].lineIds).toEqual(["d2", "c2"]);
  });

  it("le délettrage demande un motif", () => {
    mocks.history = [{ id: "g1", code: "AB", kind: "full", lettered_on: "2041-02-05", debit_total: 1000, credit_total: 1000, residual: 0,
      note: null, created_at: "", ended_on: null, end_reason: null, cancel_reason: null }];
    render(<GlLettering />);
    fireEvent.click(screen.getByTestId("gl-unletter"));
    expect(screen.getByTestId("gl-unletter-confirm")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motif du délettrage"), { target: { value: "erreur" } });
    fireEvent.click(screen.getByTestId("gl-unletter-confirm"));
    expect(mocks.unletter.mock.calls[0][0]).toEqual({ id: "g1", reason: "erreur" });
  });

  it("sans droit, lecture seule ; sans compte lettrable, explication", () => {
    mocks.permissions = [];
    const { rerender } = render(<GlLettering />);
    expect(screen.queryByTestId("gl-letter")).toBeNull();
    expect(screen.getByLabelText("Sélectionner AC-1")).toBeDisabled();
    mocks.accounts = [];
    rerender(<GlLettering />);
    expect(screen.getByTestId("gl-lettering-empty")).toBeInTheDocument();
    mocks.accounts = [{ id: "acc-401", code: "401", name: "Fournisseurs", normal_balance: "credit" }];
  });
});
