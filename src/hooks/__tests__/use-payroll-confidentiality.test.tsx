import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), apiGet: vi.fn(), api: false, user: "reader-a" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc, from: mocks.from } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.apiGet, apiPost: vi.fn(), apiPut: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-a" }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: mocks.user } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: [] } }), moduleCan: () => () => false }));
vi.mock("@/hooks/use-role-members", () => ({ useTenantRoleMembers: () => ({ data: new Map() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { usePayrollRuns, usePayrollLines, usePayrollRunVariables, usePayrollRegister, useEmployees, useHrPayrollSettings, useHrPayrollComponents, useHrEmployeePayrollComponents, useHrPayrollComponentHistory, useEmployeeMovements, usePayrollDeclaration, usePayrollPayableBalances, usePayrollYearToDate, usePayrollComponentLines } from "../use-hr-data";
let client: QueryClient;
const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.clearAllMocks(); mocks.api = false; mocks.user = "reader-a";
  mocks.rpc.mockResolvedValue({ data: [], error: null }); mocks.apiGet.mockResolvedValue([]);
  mocks.from.mockImplementation(() => { throw new Error("Sensitive table must be read through its safe RPC"); });
});
afterEach(() => { cleanup(); client.clear(); });
const cases = [
  { label: "register", useHook: () => usePayrollRegister("2026-01", "2026-12", true), rpc: "list_payroll_register", args: { _from: "2026-01", _to: "2026-12" }, path: "/api/v1/hr/payroll/register?from=2026-01&to=2026-12", row: { period: "2026-12", matricule: "A001", gross: null, net: null } },
  { label: "runs", useHook: () => usePayrollRuns(), rpc: "list_payroll_runs", args: undefined, path: "/api/v1/hr/payroll/runs", row: { id: "run-a", period: "2026-12", gross_total: null, payroll_rules_snapshot: null } },
  { label: "lines", useHook: () => usePayrollLines("run-a"), rpc: "list_payroll_lines", args: { _run_id: "run-a" }, path: "/api/v1/hr/payroll/runs/run-a/lines", row: { id: "line-a", run_id: "run-a", gross: null, net: null, employee: { matricule: "A001", job_title: "Historique" } } },
  { label: "variables", useHook: () => usePayrollRunVariables("run-a"), rpc: "list_payroll_run_variables", args: { _run_id: "run-a" }, path: "/api/v1/hr/payroll/runs/run-a/variables", row: { id: "var-a", run_id: "run-a", status: "pending", amount: null } },
];
describe.each(cases)("payroll confidentiality: $label", ({ useHook, rpc, args, path, row }) => {
  it("uses the safe server read and preserves NULL amounts and metadata", async () => {
    mocks.rpc.mockResolvedValue({ data: [row], error: null });
    const { result } = renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.rpc).toHaveBeenCalledWith(rpc, ...(args ? [args] : []));
    expect(result.current.data).toEqual([row]); expect(mocks.from).not.toHaveBeenCalled();
  });
  it("keeps the existing Java endpoint and NULL contract", async () => {
    mocks.api = true; mocks.apiGet.mockResolvedValue([row]);
    const { result } = renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mocks.apiGet).toHaveBeenCalledWith(path); expect(result.current.data).toEqual([row]);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not reuse another signed-in user's payroll cache", async () => {
    const first = renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount(); mocks.user = "reader-b"; renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(2));
  });
  it("surfaces server refusal without a raw-table fallback", async () => {
    const refusal = { code: "42501", message: "Droit insuffisant" };
    mocks.rpc.mockResolvedValue({ data: null, error: refusal });
    const { result } = renderHook(() => useHook(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toEqual(refusal); expect(mocks.from).not.toHaveBeenCalled();
  });
});

const sensitiveCaches = [
  { name: "employees", useHook: () => useEmployees() },
  { name: "settings", useHook: () => useHrPayrollSettings() },
  { name: "components", useHook: () => useHrPayrollComponents() },
  { name: "assignments", useHook: () => useHrEmployeePayrollComponents("employee-a") },
  { name: "component history", useHook: () => useHrPayrollComponentHistory("component-a") },
  { name: "employee movements", useHook: () => useEmployeeMovements("employee-a") },
  { name: "declaration", useHook: () => usePayrollDeclaration("2026-12") },
  { name: "payable balances", useHook: () => usePayrollPayableBalances(null) },
  { name: "year to date", useHook: () => usePayrollYearToDate("run-a", "employee-a") },
  { name: "component lines", useHook: () => usePayrollComponentLines("run-a") },
];
describe.each(sensitiveCaches)("confidential cache: $name", ({ useHook }) => {
  it("isolates cached results by signed-in user even within one tenant", () => {
    const first = renderHook(() => useHook(), { wrapper });
    first.unmount(); mocks.user = "reader-b";
    renderHook(() => useHook(), { wrapper });
    expect(client.getQueryCache().getAll()).toHaveLength(2);
  });
});
it("reads settings metadata through the safe RPC without converting withheld caps to zero", async () => {
  const data = { country_code: "BF", currency_code: "XOF", employee_contribution_cap: null, employer_contribution_cap: null, income_tax_bands: null };
  mocks.rpc.mockResolvedValue({ data, error: null });
  const { result } = renderHook(() => useHrPayrollSettings(), { wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(mocks.rpc).toHaveBeenCalledWith("get_hr_payroll_settings");
  expect(result.current.data).toEqual(data);
  expect(mocks.from).not.toHaveBeenCalled();
});
