import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  permissions: ["accounting.recurring"] as string[],
  templates: [] as any[],
  run: vi.fn(),
  save: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-accounting-setup", () => ({
  useGlAccountOptions: () => ({ data: [
    { id: "a601", code: "601", name: "Achats", accountType: "expense", active: true },
    { id: "a521", code: "521", name: "Banque", accountType: "asset", active: true },
  ] }),
}));
vi.mock("@/hooks/use-gl-recurring", () => ({
  useRecurringEntries: () => ({ data: mocks.templates }),
  useRecurringRuns: () => ({ data: [] }),
  useRunRecurring: () => ({ mutate: mocks.run, isPending: false }),
  useSaveRecurringEntry: () => ({ mutate: mocks.save, isPending: false }),
}));

import { GlRecurring } from "../GlRecurring";

beforeEach(() => {
  mocks.permissions = ["accounting.recurring"]; mocks.templates = [];
  mocks.run.mockReset(); mocks.save.mockReset();
});
afterEach(cleanup);

describe("GlRecurring (V365)", () => {
  it("génère seulement après une simulation à la même date", () => {
    mocks.run.mockImplementation((_v, o) => o?.onSuccess?.([{ template_id: "t", code: "LOYER", run_date: "2043-01-31", action: "generate",
      entry_id: null, piece_number: null, amount: 1000, message: "Loyer" }]));
    render(<GlRecurring />);
    const generate = screen.getByRole("button", { name: /Générer/ });
    expect(generate).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Simuler/ }));
    expect(mocks.run.mock.calls[0][0]).toEqual(expect.objectContaining({ simulate: true }));
    expect(screen.getByText("LOYER")).toBeInTheDocument();
    fireEvent.click(generate);
    expect(mocks.run.mock.calls[1][0]).toEqual(expect.objectContaining({ simulate: false }));
  });

  it("refuse d'enregistrer un modèle déséquilibré, puis l'enregistre une fois équilibré", () => {
    render(<GlRecurring />);
    fireEvent.click(screen.getByRole("button", { name: /Nouveau modèle/ }));
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "loyer" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Loyer du siège" } });
    fireEvent.change(screen.getByLabelText("Compte ligne 1"), { target: { value: "a601" } });
    fireEvent.change(screen.getByLabelText("Compte ligne 2"), { target: { value: "a521" } });
    fireEvent.change(screen.getByLabelText("Débit ligne 1"), { target: { value: "1 000" } });
    fireEvent.change(screen.getByLabelText("Crédit ligne 2"), { target: { value: "900" } });
    expect(screen.getByTestId("rec-preview")).toHaveTextContent("Débit et crédit doivent être égaux");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Crédit ligne 2"), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(mocks.save.mock.calls[0][0]).toEqual(expect.objectContaining({ code: "LOYER", frequency: "monthly" }));
    expect(mocks.save.mock.calls[0][0].lines.map((l: any) => [l.debit, l.credit])).toEqual([[1000, 0], [0, 1000]]);
  });

  it("annonce les prochaines dates et leurs extournes", () => {
    render(<GlRecurring />);
    fireEvent.click(screen.getByRole("button", { name: /Nouveau modèle/ }));
    fireEvent.change(screen.getByLabelText("À partir du"), { target: { value: "2043-01-15" } });
    fireEvent.click(screen.getByLabelText(/Extourner automatiquement/));
    expect(screen.getByTestId("rec-preview")).toHaveTextContent("31/01/2043 (extourne 01/02/2043)");
  });

  it("sans le droit accounting.recurring, rien n'est actionnable", () => {
    mocks.permissions = [];
    render(<GlRecurring />);
    expect(screen.getByRole("button", { name: /Simuler/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Nouveau modèle/ })).toBeDisabled();
  });
});
