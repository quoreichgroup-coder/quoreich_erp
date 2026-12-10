import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const transport = vi.hoisted(() => ({ api: true, tenant: "tenant-a", get: vi.fn(), post: vi.fn(), rpc: vi.fn() }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => transport.api, apiGet: transport.get, apiPost: transport.post }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: transport.tenant }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: transport.rpc } }));

import * as hooks from "../use-license-data";
import { useActiveModules } from "../use-active-modules";

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

beforeEach(() => {
  transport.api = true;
  transport.tenant = "tenant-a";
  transport.get.mockReset().mockResolvedValue([]);
  transport.post.mockReset().mockResolvedValue({});
  transport.rpc.mockReset().mockResolvedValue({ data: null, error: null });
});
afterEach(cleanup);

describe("server-confirmed module activation", () => {
  it("previews canonical dependencies through the selected server source", async () => {
    transport.post.mockResolvedValue({ requested: "Procurement", modules: ["GL", "AP", "Procurement"], already_active: ["GL"] });
    const { wrapper } = setup();
    const { result } = renderHook(() => hooks.usePreviewModuleActivation(), { wrapper });
    const preview = await result.current.mutateAsync({ moduleName: "Procurement" });
    expect(preview).toEqual({ requested: "Procurement", modules: ["GL", "AP", "Procurement"], already_active: ["GL"] });
    expect(transport.post).toHaveBeenCalledWith("/api/v1/admin/modules/Procurement/preview", {});
  });

  it("submits the exact reviewed dependency group using canonical codes", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => hooks.useActivateModule(), { wrapper });
    await result.current.mutateAsync({ moduleName: "Procurement", modules: ["GL", "AP", "Procurement"] });
    expect(transport.post).toHaveBeenCalledWith("/api/v1/admin/modules/Procurement/activate", { modules: ["GL", "AP", "Procurement"] });
  });

  it("uses guarded group RPC instead of writing activation timestamps locally", async () => {
    transport.api = false;
    const { wrapper } = setup();
    const { result } = renderHook(() => hooks.useActivateModule(), { wrapper });
    await result.current.mutateAsync({ moduleName: "Sales Orders", modules: ["General Ledger", "Accounts Receivable", "Sales Orders"] });
    expect(transport.rpc).toHaveBeenCalledWith("activate_module_group", { _module: "Sales", _modules: ["GL", "AR", "Sales"] });
  });

  it("keeps activation failures visible without optimistic active data", async () => {
    transport.post.mockRejectedValue(new Error("Activation refusée"));
    const { client, wrapper } = setup();
    client.setQueryData(["active-modules", "tenant-a", "api"], ["GL"]);
    const { result } = renderHook(() => hooks.useActivateModule(), { wrapper });
    await expect(result.current.mutateAsync({ moduleName: "CRM", modules: ["CRM"] })).rejects.toThrow("Activation refusée");
    expect(client.getQueryData(["active-modules", "tenant-a", "api"])).toEqual(["GL"]);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(transport.post).toHaveBeenCalledTimes(1);
  });

  it("normalizes active aliases and isolates the active cache by tenant and data source", async () => {
    transport.get.mockResolvedValue([{ module_name: "General Ledger" }, { module_name: "CRM" }]);
    const { client, wrapper } = setup();
    const { result, rerender } = renderHook(() => useActiveModules(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(["GL", "CRM"]));
    expect(client.getQueryData(["active-modules", "tenant-a", "api"])).toEqual(["GL", "CRM"]);
    transport.tenant = "tenant-b";
    transport.get.mockResolvedValue([]);
    rerender();
    await waitFor(() => expect(result.current.data).toEqual([]));
    expect(client.getQueryData(["active-modules", "tenant-a", "api"])).toEqual(["GL", "CRM"]);
  });

  it("exposes a module-read failure immediately even when global retries are enabled", async () => {
    transport.get.mockRejectedValue(new Error("Modules indisponibles"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: 3, retryDelay: 1 } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => hooks.useTenantModules(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(transport.get).toHaveBeenCalledTimes(1);
  });
});
