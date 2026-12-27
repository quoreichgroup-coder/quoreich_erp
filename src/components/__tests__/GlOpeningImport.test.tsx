import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  user: "preparer",
  permissions: ["accounting.import", "accounting.import_validate"] as string[],
  runs: [] as any[],
  rows: [] as any[],
  prepare: vi.fn(),
  decide: vi.fn(),
}));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.user } }), useOptionalAuth: () => ({ user: { id: mocks.user } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-journal-data", () => ({ useGLAccounts: () => ({ data: [] }) }));
vi.mock("@/hooks/use-gl-opening", () => ({
  useGlOpeningImports: () => ({ data: mocks.runs, isPending: false, error: null }),
  useGlOpeningRows: () => ({ data: mocks.rows }),
  usePrepareGlOpening: () => ({ mutate: mocks.prepare, isPending: false }),
  useDecideGlOpening: () => ({ mutate: mocks.decide, isPending: false }),
  useReverseGlOpening: () => ({ mutate: vi.fn(), isPending: false }),
  // V369 : concordance avec les dettes fournisseurs reprises (rien à comparer ici).
  useGlOpeningApConcordance: () => ({ data: undefined, isPending: false, fetchStatus: "idle", error: null }),
  useGlOpeningSettings: () => ({ query: { data: { ap_concordance: "warn" } }, save: { mutate: vi.fn(), isPending: false } }),
}));

import { GlOpeningImport } from "../GlOpeningImport";

const run = (over: Record<string, unknown> = {}) => ({
  id: "run-1", balance_date: "2041-12-31", file_name: "balance.xlsx", status: "prepared", row_count: 2, error_count: 0,
  total_debit: 1000, total_credit: 1000, blocking: null, entry_id: null, created_by: "preparer", created_at: "", validated_by: null, validated_at: null, ...over,
});

beforeEach(() => {
  mocks.user = "preparer"; mocks.permissions = ["accounting.import", "accounting.import_validate"];
  mocks.runs = []; mocks.rows = []; mocks.prepare.mockReset(); mocks.decide.mockReset();
});
afterEach(cleanup);

describe("GlOpeningImport (V362)", () => {
  it("préparer reste impossible sans date ni fichier", () => {
    render(<GlOpeningImport />);
    expect(screen.getByTestId("opening-prepare")).toBeDisabled();
  });

  it("la personne qui a préparé ne valide pas ; une autre le peut", () => {
    mocks.runs = [run()];
    const { rerender } = render(<GlOpeningImport />);
    expect(screen.getByTestId("opening-validate")).toBeDisabled();
    mocks.user = "validator";
    rerender(<GlOpeningImport />);
    fireEvent.click(screen.getByTestId("opening-validate"));
    expect(mocks.decide).toHaveBeenCalledWith({ id: "run-1", action: "validate" });
  });

  it("une reprise bloquée affiche le motif, sans bouton Valider, et montre les lignes en erreur", () => {
    mocks.user = "validator";
    mocks.runs = [run({ blocking: "Corrigez les lignes en erreur", error_count: 1 })];
    mocks.rows = [{ id: "l1", row_no: 2, account_code: "601", label: "Achats", debit: 50, credit: 0, status: "error", message: "Compte de gestion" }];
    render(<GlOpeningImport />);
    expect(screen.queryByTestId("opening-validate")).toBeNull();
    expect(screen.getByText("Corrigez les lignes en erreur")).toBeInTheDocument();
    expect(screen.getByTestId("opening-rows")).toHaveTextContent("Compte de gestion");
  });

  it("sans droit d'import, le fichier et la préparation sont fermés", () => {
    mocks.permissions = [];
    render(<GlOpeningImport />);
    expect(screen.getByLabelText("Fichier de balance (Excel ou CSV)")).toBeDisabled();
    expect(screen.getByText(/accounting.import/)).toBeInTheDocument();
  });
});
