import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { usePayrollPosting } from "../use-payroll-posting";

const state = vi.hoisted(() => ({ permissions: ["hr.view_sensitive"], tenant: "tenant-a", api: false, rpc: vi.fn(), get: vi.fn() }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: state.permissions } }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: state.tenant }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: state.rpc } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => state.api, apiGet: state.get }));

afterEach(() => { cleanup(); vi.clearAllMocks(); state.permissions = ["hr.view_sensitive"]; state.api = false; });
const preview = { lines: [{ account_id: "gl-prime", account: "6621", label: "Prime", debit: 500, credit: 0, employee_id: null, analytics: [] }], total_debit: 500, total_credit: 500, balanced: true };
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
}

describe("aperçu de l’écriture de paie", () => {
  it("affiche les comptes et montants calculés par SQL, sans recomposer les rôles en React", async () => {
    state.rpc.mockResolvedValue({ data: preview, error: null });
    const { result } = renderHook(() => usePayrollPosting("run-1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(state.rpc).toHaveBeenCalledWith("preview_payroll_posting", { _run_id: "run-1" });
    expect(result.current.data?.lines[0].account).toBe("6621");
  });

  it("ne demande aucun aperçu sans droit sensible", () => {
    state.permissions = ["hr.view_payroll"];
    renderHook(() => usePayrollPosting("run-1"), { wrapper });
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.get).not.toHaveBeenCalled();
  });

  it("utilise le contrat Java en mode sur site", async () => {
    state.api = true;
    state.get.mockResolvedValue(preview);
    const { result } = renderHook(() => usePayrollPosting("run-1"), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(state.get).toHaveBeenCalledWith("/api/v1/hr/payroll/runs/run-1/posting-preview");
    expect(state.rpc).not.toHaveBeenCalled();
  });
});
