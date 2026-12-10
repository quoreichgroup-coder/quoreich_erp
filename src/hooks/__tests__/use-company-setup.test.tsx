import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), get: vi.fn(), put: vi.fn(), post: vi.fn(), api: false, tenant: "tenant-a" as string | undefined, tenantError: null as Error | null, tenantRefetch: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.get, apiPut: mocks.put, apiPost: mocks.post }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant, isError: Boolean(mocks.tenantError), error: mocks.tenantError, refetch: mocks.tenantRefetch }) }));

import { fetchCompanySetup, useCompanySetup, useSaveCompanySetupStep, useCompleteCompanySetup } from "@/hooks/use-company-setup";

const state = { tenant_id: "tenant-a", is_admin: true, status: "in_progress", step: 2, version: 1,
  company: { name: "Test", legal_name: "", address: "", phone: "", email: "", rccm: "", tax_id: "", bank_details: "", currency: "XOF" },
  regional: { language: "fr", locale: "fr-BF", timezone: "Africa/Ouagadougou", languages: ["fr", "en"] } };
function wrapper(client = new QueryClient()) {
  return ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
beforeEach(() => {
  vi.resetAllMocks(); mocks.api = false; mocks.tenant = "tenant-a"; mocks.tenantError = null;
  mocks.rpc.mockResolvedValue({ data: state, error: null });
  mocks.get.mockResolvedValue(state); mocks.put.mockResolvedValue(state); mocks.post.mockResolvedValue({ ...state, status: "complete", step: 4 });
});
afterEach(cleanup);

describe("company setup persistence", () => {
  it("reads the server state in a tenant and source scoped cache", async () => {
    const client = new QueryClient();
    const view = renderHook(() => useCompanySetup(), { wrapper: wrapper(client) });
    await waitFor(() => expect(view.result.current.data?.step).toBe(2));
    expect(client.getQueryData(["company-setup", "tenant-a", "supabase"])).toEqual(state);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("company_setup_state");
    mocks.tenant = "tenant-b";
    mocks.rpc.mockResolvedValue({ data: { ...state, tenant_id: "tenant-b", step: 3 }, error: null });
    view.rerender();
    await waitFor(() => expect(view.result.current.data?.tenant_id).toBe("tenant-b"));
    expect(client.getQueryData(["company-setup", "tenant-a", "supabase"])).toEqual(state);
  });

  it("does not read a company without a tenant", () => {
    mocks.tenant = undefined;
    renderHook(() => useCompanySetup(), { wrapper: wrapper() });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("exposes tenant resolution failures and retries that dependency before reading setup", async () => {
    mocks.tenant = undefined; mocks.tenantError = new Error("tenant offline");
    const view = renderHook(() => useCompanySetup(), { wrapper: wrapper() });
    expect(view.result.current.isPending).toBe(false);
    expect(view.result.current.isError).toBe(true);
    await view.result.current.refetch();
    expect(mocks.tenantRefetch).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.tenant = "tenant-a"; mocks.tenantError = null; view.rerender();
    await waitFor(() => expect(view.result.current.data?.step).toBe(2));
  });

  it("exposes failures without automatic retries", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: new Error("offline") });
    const { result } = renderHook(() => useCompanySetup(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mocks.rpc).toHaveBeenCalledOnce();
  });

  it("uses the dedicated API reads, plain step payloads and explicit completion", async () => {
    mocks.api = true;
    expect(await fetchCompanySetup()).toEqual(state);
    const { result } = renderHook(() => ({ save: useSaveCompanySetupStep(), complete: useCompleteCompanySetup() }), { wrapper: wrapper() });
    await result.current.save.mutateAsync({ step: 2, values: { legal_name: "Société", address: "Ouaga" } });
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith("/api/v1/company/setup");
    expect(mocks.put).toHaveBeenCalledExactlyOnceWith("/api/v1/company/setup/steps/2", { legal_name: "Société", address: "Ouaga" });
    expect(mocks.post).not.toHaveBeenCalled();
    await result.current.complete.mutateAsync();
    expect(mocks.post).toHaveBeenCalledExactlyOnceWith("/api/v1/company/setup/complete", {});
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("saves through setup RPCs only and refreshes shared company preferences after completion", async () => {
    const client = new QueryClient();
    client.setQueryData(["company-setup", "tenant-a", "supabase"], state);
    client.setQueryData(["language-context", "user", "tenant-a"], { language: "fr" });
    const { result } = renderHook(() => ({ save: useSaveCompanySetupStep(), complete: useCompleteCompanySetup() }), { wrapper: wrapper(client) });
    await result.current.save.mutateAsync({ step: 3, values: { currency: "XOF", language: "fr" } });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("save_company_setup_step", { _step: 3, _values: { currency: "XOF", language: "fr" } });
    mocks.rpc.mockResolvedValue({ data: { ...state, status: "complete", step: 4 }, error: null });
    await result.current.complete.mutateAsync();
    expect(mocks.rpc).toHaveBeenLastCalledWith("finish_company_setup");
    expect(client.getQueryData(["company-setup", "tenant-a", "supabase"])).toMatchObject({ status: "complete" });
    expect(client.getQueryState(["language-context", "user", "tenant-a"])?.isInvalidated).toBe(true);
  });
});
