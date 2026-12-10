import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tenant: "company-a" as string | undefined, pages: [] as unknown[][], calls: [] as unknown[][] }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: state.tenant }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({}), moduleCan: vi.fn() }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({}) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false }));
vi.mock("@tanstack/react-query", () => ({ useQuery: (o: unknown) => o, useMutation: (o: unknown) => o, useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  from: (table: string) => {
    state.calls.push(["from", table]);
    const q = { retry: (enabled: boolean) => { state.calls.push(["retry", enabled]); return q; }, select: (...args: unknown[]) => { state.calls.push(["select", ...args]); return q; },
      eq: (...args: unknown[]) => { state.calls.push(["eq", ...args]); return q; },
      order: (...args: unknown[]) => { state.calls.push(["order", ...args]); return q; },
      update: (...args: unknown[]) => { state.calls.push(["update", ...args]); return q; },
      insert: (...args: unknown[]) => { state.calls.push(["insert", ...args]); return q; },
      range: (start: number, end: number) => { state.calls.push(["range", start, end]); return Promise.resolve({ data: state.pages.shift() ?? [], error: null }); },
      then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }) };
    return q;
  },
} }));
import { useCashflowForecastRows, useCashflowForecast13w, useUpsertCashflowForecast } from "@/hooks/use-treasury-data";
import { useTreasuryCloseHistory } from "@/hooks/use-treasury-close";
import { useTreasuryIdempotentAudit } from "@/hooks/use-treasury-idempotent-audit";

// The mock returns executable query options to exercise transport/scoping without React timing.
type Query = { queryKey: unknown[]; enabled: boolean; retry: boolean; queryFn: () => Promise<unknown[]> };
type Mutation = { mutationFn: (input: Record<string, unknown>) => Promise<unknown> };
describe("forecast tenant boundary", () => {
  beforeEach(() => { state.tenant = "company-a"; state.pages = []; state.calls = []; });
  it("isolates each company's cache and disables unbound reads", () => {
    const a = useCashflowForecastRows() as unknown as Query;
    state.tenant = "company-b";
    expect((useCashflowForecastRows() as unknown as Query).queryKey).not.toEqual(a.queryKey);
    expect((useCashflowForecast13w() as unknown as Query).queryKey).toContain("company-b");
    expect((useTreasuryCloseHistory() as unknown as Query).queryKey).toContain("company-b");
    expect((useTreasuryIdempotentAudit() as unknown as Query).queryKey).toContain("company-b");
    state.tenant = undefined;
    expect((useCashflowForecastRows() as unknown as Query).enabled).toBe(false);
    expect(a.retry).toBe(false);
  });
  it("exhausts ordered pages with an explicit tenant filter", async () => {
    state.pages = [Array.from({ length: 500 }, (_, id) => ({ id })), [{ id: 500 }]];
    const rows = await (useCashflowForecastRows() as unknown as Query).queryFn();
    expect(rows).toHaveLength(501);
    expect(state.calls.filter(c => c[0] === "eq")).toEqual([["eq", "tenant_id", "company-a"], ["eq", "tenant_id", "company-a"]]);
    expect(state.calls).toContainEqual(["order", "id"]);
    expect(state.calls).toContainEqual(["retry", false]);
    expect(state.calls).toContainEqual(["range", 500, 999]);
  });
  it("rejects an unbound write and detects updates refused by RLS", async () => {
    const input = { id: "forecast", week_start: "2026-12-07", category: "Salary", direction: "outflow", amount_forecast: 10 };
    state.tenant = undefined;
    await expect((useUpsertCashflowForecast() as unknown as Mutation).mutationFn(input)).rejects.toThrow(/société/);
    expect(state.calls).toEqual([]);
    state.tenant = "company-a";
    await expect((useUpsertCashflowForecast() as unknown as Mutation).mutationFn(input)).rejects.toThrow(/refus|introuvable/i);
    expect(state.calls).toContainEqual(["eq", "tenant_id", "company-a"]);
  });
});
