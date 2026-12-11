import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), versions: [] as Record<string, unknown>[], legacy: null as Record<string, unknown> | null }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-1" }) }));
vi.mock("@/hooks/use-my-access", () => ({
  useMyAccess: () => ({ data: { permissions: ["hr.payroll_settings", "hr.payroll_rules_validate", "hr.view_sensitive"] } }),
}));
vi.mock("@/hooks/use-hr-data", () => ({
  useHrPayrollSettings: () => ({ data: mocks.legacy }),
  useHrMovementReferences: () => ({ data: [{ id: "c1", kind: "payroll_category", code: "cadre", label: "Cadre", active: true }] }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { PayrollRuleVersionsPanel } from "@/components/PayrollRuleVersionsPanel";

const validated = {
  id: "v1", country_code: "BF", currency_code: "XOF", effective_from: "2035-01-01", reference: "Texte de test",
  notes: null, proration_method: "calendar_days", rounding_unit: 1, rounding_mode: "nearest", taxable_rounding_unit: 100,
  income_tax_bands: [{ up_to: null, rate_pct: 10 }], tax_abatements: [], family_reductions: [], family_max_dependents: null,
  contributions: [{ id: "c1", code: "PENS", label: "Pension", organism: "CNSS", employee_rate_pct: 5, employer_rate_pct: 6,
    base_floor: null, employee_ceiling: 600000, employer_ceiling: 600000, deductible_from_tax: true,
    payable_account_code: null, employer_account_code: null, sort_order: 0 }],
  status: "validated", issues: [],
};

afterEach(cleanup);
beforeEach(() => {
  mocks.legacy = null;
  mocks.versions = [validated, { ...validated, id: "v2", effective_from: "2036-01-01", reference: "", status: "draft",
    issues: ["Référence officielle (texte, article, URL) obligatoire"] }];
  mocks.rpc.mockReset().mockImplementation(async (name: string) => ({
    data: name === "list_payroll_rule_versions" ? mocks.versions : "new-id", error: null,
  }));
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><PayrollRuleVersionsPanel /></QueryClientProvider>);
}

describe("PayrollRuleVersionsPanel", () => {
  it("lists dated versions and blocks validation of a draft that still has issues", async () => {
    renderPanel();
    expect(await screen.findByText("01/01/2035")).toBeInTheDocument();
    expect(screen.getAllByText("PENS 5 % / 6 %")).toHaveLength(2);
    expect(screen.getByText("Référence officielle (texte, article, URL) obligatoire")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Valider" })).toBeDisabled();
  });

  it("copies a validated version into a new draft and saves it with its contributions", async () => {
    renderPanel();
    await screen.findByText("01/01/2035");
    fireEvent.click(screen.getAllByRole("button", { name: "Copier en nouvelle version" })[0]);
    fireEvent.change(screen.getByLabelText("Date d’effet"), { target: { value: "2037-01-01" } });
    fireEvent.change(screen.getByLabelText("Source officielle (texte, article, date, URL)"), { target: { value: "Loi de test 2037" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("save_payroll_rule_version_with_source", {
      _input: expect.objectContaining({
        effective_from: "2037-01-01", reference: "Loi de test 2037", country_code: "BF",
        source_kind: "version", source_version_id: "v1",
        contributions: [expect.objectContaining({ code: "PENS", employee_rate_pct: 5, employer_rate_pct: 6, employee_ceiling: 600000 })],
      }),
    }));
    const input = mocks.rpc.mock.calls.find(([name]) => name === "save_payroll_rule_version_with_source")![1]._input;
    expect(input.id).toBeUndefined();
    expect(input.contributions[0].id).toBeUndefined();
  });

  it("names a contribution the database would refuse and keeps the save disabled until it is fixed", async () => {
    renderPanel();
    await screen.findByText("01/01/2035");
    fireEvent.click(screen.getAllByRole("button", { name: "Copier en nouvelle version" })[0]);
    fireEvent.change(screen.getByLabelText("Date d’effet"), { target: { value: "2037-01-01" } });
    fireEvent.change(screen.getByLabelText("Code cotisation 1"), { target: { value: "CNSS AT" } });
    const status = screen.getByRole("status", { name: "À compléter avant l’enregistrement" });
    expect(status).toHaveTextContent("Cotisation 1 : code obligatoire (lettres, chiffres, . _ -, sans espace)");
    expect(screen.getByRole("button", { name: "Enregistrer le brouillon" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Code cotisation 1"), { target: { value: "CNSS-AT" } });
    expect(screen.queryByRole("status", { name: "À compléter avant l’enregistrement" })).toBeNull();
    expect(screen.getByRole("button", { name: "Enregistrer le brouillon" })).toBeEnabled();
    expect(mocks.rpc).not.toHaveBeenCalledWith("save_payroll_rule_version_with_source", expect.anything());
  });
});


describe("provenance des reprises de r?gles", () => {
  it("shows the copied version's origin without inheriting its validation or new effective date", async () => {
    renderPanel();
    await screen.findByText("01/01/2035");
    fireEvent.click(screen.getAllByRole("button", { name: "Copier en nouvelle version" })[0]);
    const origin = screen.getByRole("note", { name: "Provenance de la reprise" });
    expect(origin).toHaveTextContent("Version source");
    expect(origin).toHaveTextContent("Texte de test");
    expect(origin).toHaveTextContent("BF");
    expect(screen.getByLabelText(/^Date d/)).toHaveValue("");
    expect(screen.getByLabelText("Source officielle (texte, article, date, URL)")).toHaveValue("");
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "validate_payroll_rule_version")).toHaveLength(0);
  });

  it("reuses legacy values in an explicit draft with legacy origin and no automatic validation", async () => {
    mocks.versions = [];
    mocks.legacy = { country_code: "BF", currency_code: "XOF", employee_contribution_pct: 3,
      employer_contribution_pct: 4, employee_contribution_cap: 123000, employer_contribution_cap: null,
      income_tax_bands: [{ up_to: null, rate_pct: 2 }], proration_method: "thirty_days", rules_reference: "Source existante de recette" };
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: /Reprendre les/ }));
    const origin = screen.getByRole("note", { name: "Provenance de la reprise" });
    expect(origin).toHaveTextContent(/R.gles actuelles/);
    expect(origin).toHaveTextContent("Source existante de recette");
    fireEvent.change(screen.getByLabelText(/^Date d/), { target: { value: "2037-01-01" } });
    fireEvent.change(screen.getByLabelText("Source officielle (texte, article, date, URL)"), { target: { value: "Source ? valider de recette" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("save_payroll_rule_version_with_source", {
      _input: expect.objectContaining({ country_code: "BF", currency_code: "XOF", source_kind: "legacy_settings", source_version_id: null,
        contributions: [expect.objectContaining({ employee_rate_pct: 3, employer_rate_pct: 4, employee_ceiling: 123000 })] }),
    }));
    const input = mocks.rpc.mock.calls.find(([name]) => name === "save_payroll_rule_version_with_source")![1]._input;
    expect(input.source_snapshot).toBeUndefined();
    expect(input.status).toBeUndefined();
    expect(input.validated_at).toBeUndefined();
    expect(mocks.rpc.mock.calls.filter(([name]) => name === "validate_payroll_rule_version")).toHaveLength(0);
  });

  it("keeps saved provenance visible when editing and never sends a client snapshot as authority", async () => {
    mocks.versions = [{ ...validated, id: "draft-v3", status: "draft", issues: [], source_kind: "version", source_version_id: "v1",
      source_snapshot: { kind: "version", version_id: "v1", captured_at: "2026-12-08T10:00:00Z",
        definition: { country_code: "BF", currency_code: "XOF", effective_from: "2034-01-01", reference: "Original conserv?" } } }];
    renderPanel();
    await screen.findByText("01/01/2035");
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    expect(screen.getByRole("note", { name: "Provenance de la reprise" })).toHaveTextContent("Original conserv?");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith("save_payroll_rule_version_with_source", {
      _input: expect.objectContaining({ id: "draft-v3", source_kind: "version", source_version_id: "v1" }),
    }));
    const input = mocks.rpc.mock.calls.find(([name]) => name === "save_payroll_rule_version_with_source")![1]._input;
    expect(input.source_snapshot).toBeUndefined();
  });
});
