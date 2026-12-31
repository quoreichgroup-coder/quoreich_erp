import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useBulkUpdateOpportunities, useConvertOpportunityToQuote, useCrmOpportunities, useDeleteOpportunity, useMyCrmRoles,
  useReopenOpportunity, useUpdateOpportunityStage, useUpsertOpportunity,
} from "@/hooks/use-crm-data";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), success: vi.fn(), error: vi.fn(), permissions: [] as string[], roles: [] as string[] }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "company" }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" } }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false }));
vi.mock("@/api/rpc", () => ({ moduleRpc: mocks.rpc }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock("@/hooks/use-my-access", async (original) => ({
  ...(await original<object>()), useMyAccess: () => ({ data: { roles: mocks.roles, permissions: mocks.permissions } }),
}));

function run<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(hook, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}

beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ data: null, error: null }); });

describe("affaires CRM : la base lit, écrit et refuse", () => {
  it("lit les affaires par la fonction qui masque les montants", async () => {
    mocks.rpc.mockResolvedValue({ data: [{ id: "a", amount: null, amount_visible: false }], error: null });
    const { result } = run(() => useCrmOpportunities());
    await waitFor(() => expect(result.current.data).toEqual([{ id: "a", amount: null, amount_visible: false }]));
    expect(mocks.rpc).toHaveBeenCalledWith("crm", "crm_opportunities_read", undefined);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("n'envoie que ce que l'utilisateur a changé, sans probabilité vide au changement d'étape", async () => {
    const save = run(() => useUpsertOpportunity());
    await act(() => save.result.current.mutateAsync({ id: "a", notes: "n" }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("crm", "crm_opportunity_save", { _data: { id: "a", notes: "n" } });
    const stage = run(() => useUpdateOpportunityStage());
    await act(() => stage.result.current.mutateAsync({ id: "a", stage: "lost", lost_reason_code: "price" }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("crm", "crm_opportunity_save", { _data: { id: "a", stage: "lost", lost_reason_code: "price" } });
  });

  it("groupe, rouvre avec motif et convertit avec les lignes", async () => {
    const bulk = run(() => useBulkUpdateOpportunities());
    await act(() => bulk.result.current.mutateAsync({ ids: [], patch: { status: "archived" } }));
    expect(mocks.rpc).not.toHaveBeenCalled();
    await act(() => bulk.result.current.mutateAsync({ ids: ["a", "b"], patch: { status: "archived" } }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("crm", "crm_opportunities_bulk", { _ids: ["a", "b"], _patch: { status: "archived" } });
    const reopen = run(() => useReopenOpportunity());
    await act(() => reopen.result.current.mutateAsync({ id: "a", stage: "lead", reason: "Erreur" }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("crm", "crm_opportunity_reopen", { _id: "a", _stage: "lead", _reason: "Erreur" });
    const convert = run(() => useConvertOpportunityToQuote());
    await act(() => convert.result.current.mutateAsync({ opportunityId: "a", customerId: "c", validUntil: "2027-01-31", lines: [{ description: "x" }] }));
    expect(mocks.rpc).toHaveBeenLastCalledWith("crm", "convert_opportunity_to_quote",
      { _opp_id: "a", _customer_id: "c", _valid_until: "2027-01-31", _lines: [{ description: "x" }] });
  });

  it("montre le refus de la base, et une suppression sans effet est un refus", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "Affaire close" } });
    const save = run(() => useUpsertOpportunity());
    await act(() => save.result.current.mutateAsync({ id: "a", notes: "n" }).catch(() => undefined));
    expect(mocks.error).toHaveBeenCalledWith("Affaire close");
    mocks.from.mockReturnValue({ delete: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) });
    const del = run(() => useDeleteOpportunity());
    await act(() => del.result.current.mutateAsync("a").catch(() => undefined));
    expect(mocks.error).toHaveBeenLastCalledWith("Affaire introuvable ou droit de suppression insuffisant");
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("ouvre les paramètres au droit crm.settings, pas au nom d'un rôle", () => {
    mocks.roles = ["crm_admin"]; mocks.permissions = [];
    expect(run(() => useMyCrmRoles()).result.current.canManageSettings).toBe(false);
    mocks.roles = []; mocks.permissions = ["crm.settings"];
    expect(run(() => useMyCrmRoles()).result.current.canManageSettings).toBe(true);
  });
});
