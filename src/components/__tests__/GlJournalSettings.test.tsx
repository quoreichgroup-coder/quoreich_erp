import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ permissions: ["accounting.chart_admin"] as string[], save: vi.fn(), rule: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-company-journals", async (orig) => ({
  ...(await orig<typeof import("@/hooks/use-company-journals")>()),
  useCompanyJournals: () => ({ isPending: false, isError: false, data: {
    journals: [
      { code: "OD", label: "Opérations diverses", kind: null, sort_order: 50, is_reference: true, active: true },
      { code: "CA", label: "Caisse siège", kind: "cash", sort_order: 100, is_reference: false, active: true },
      { code: "OLD", label: "Ancien", kind: "misc", sort_order: 100, is_reference: false, active: false },
    ],
    counters: [{ journal_code: "CA", year: new Date().getFullYear(), last_value: 7 }],
    own: [{ id: "j-ca", code: "CA", label: "Caisse siège", kind: "cash", active: true, sort_order: 100 },
          { id: "j-old", code: "OLD", label: "Ancien", kind: "misc", active: false, sort_order: 100 }],
  } }),
  useJournalSources: () => ({ data: [{ source: "manual", module_label: "Grand livre", default_journal: "OD", rule_journal: null }] }),
  useSaveTenantJournal: () => ({ mutate: mocks.save, isPending: false }),
  useSetJournalRule: () => ({ mutate: mocks.rule, isPending: false }),
}));

import { GlJournalSettings } from "../GlJournalSettings";

const year = new Date().getFullYear();
beforeEach(() => { mocks.permissions = ["accounting.chart_admin"]; mocks.save.mockReset(); mocks.rule.mockReset(); });
afterEach(cleanup);

describe("GlJournalSettings (V366)", () => {
  it("affiche la numérotation par journal et l'origine de chaque journal", () => {
    render(<GlJournalSettings />);
    expect(screen.getByText(`CA-${year}-000007`)).toBeInTheDocument();
    expect(screen.getByText(`CA-${year}-000008`)).toBeInTheDocument();
    expect(screen.getByText("Société · Caisse")).toBeInTheDocument();
    expect(screen.getByText("Référence")).toBeInTheDocument();
  });

  it("crée un journal seulement avec un code libre et valide", () => {
    render(<GlJournalSettings />);
    fireEvent.click(screen.getByRole("button", { name: /Nouveau journal/ }));
    fireEvent.change(screen.getByLabelText("Code (2 à 6 caractères)"), { target: { value: "od" } });
    fireEvent.change(screen.getByLabelText("Libellé"), { target: { value: "Doublon" } });
    expect(screen.getByRole("button", { name: "Créer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Code (2 à 6 caractères)"), { target: { value: "bq2" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    expect(mocks.save.mock.calls[0][0]).toEqual({ code: "BQ2", label: "Doublon", kind: "misc" });
  });

  it("oriente une origine vers un journal actif seulement, ou la rend à sa référence", () => {
    render(<GlJournalSettings />);
    const select = screen.getByLabelText("Journal pour Saisie manuelle") as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(["", "OD", "CA"]);
    fireEvent.change(select, { target: { value: "CA" } });
    expect(mocks.rule).toHaveBeenCalledWith({ source: "manual", journal: "CA" });
  });

  it("sans le droit accounting.chart_admin, la configuration est en lecture seule", () => {
    mocks.permissions = [];
    render(<GlJournalSettings />);
    expect(screen.getByRole("button", { name: /Nouveau journal/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Désactiver" })).toBeDisabled();
    expect(screen.getByLabelText("Journal pour Saisie manuelle")).toBeDisabled();
  });
});
