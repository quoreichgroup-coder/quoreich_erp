import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({
  rpc: [] as { fn: string; args: any }[],
  from: [] as string[],
  apiPost: [] as { path: string; body: any }[],
  api: false,
  error: null as { message: string; code?: string } | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (fn: string, args: unknown) => {
      mocks.rpc.push({ fn, args });
      return Promise.resolve(mocks.error ? { data: null, error: mocks.error } : { data: { id: "je-1", status: "posted", replayed: false }, error: null });
    },
    from: (t: string) => { mocks.from.push(t); throw new Error("écriture directe interdite"); },
  },
}));
vi.mock("@/api/client", () => ({
  isApiEnabled: () => mocks.api,
  apiGet: async () => [],
  apiPost: async (path: string, body: unknown) => { mocks.apiPost.push({ path, body }); return { id: "je-api" }; },
}));
vi.mock("@/hooks/use-tenant", () => ({ fetchTenantId: async () => "tenant-a", useTenantId: () => ({ data: "tenant-a" }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useCreateJournalEntry } from "../use-journal-data";

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const entry = (status: string, request_id?: string) => ({
  entry_number: "OD-1", entry_date: "2030-01-10", description: "Test", source: "manual", status, request_id,
  lines: [
    { account_id: "acc-601", description: "Achat", debit: 100, credit: 0, analytics: { dept: "com", cc: "" } },
    { account_id: "acc-401", description: "Fournisseur", debit: 0, credit: 100 },
  ],
});

beforeEach(() => { mocks.rpc = []; mocks.from = []; mocks.apiPost = []; mocks.api = false; mocks.error = null; });
afterEach(cleanup);

describe("useCreateJournalEntry (V360)", () => {
  it("crée et comptabilise en un seul appel transactionnel, clé de requête transmise", async () => {
    const { result } = renderHook(() => useCreateJournalEntry(), { wrapper });
    await result.current.mutateAsync(entry("posted", "req-1"));

    expect(mocks.from).toEqual([]);
    expect(mocks.rpc).toHaveLength(1);
    const { fn, args } = mocks.rpc[0];
    expect(fn).toBe("create_journal_entry");
    expect(args._post).toBe(true);
    expect(args._request_id).toBe("req-1");
    expect(args._entry).toEqual({ entry_number: "OD-1", entry_date: "2030-01-10", description: "Test", entry_batch_id: null });
    // Une section vide n'est pas envoyée.
    expect(args._lines[0].analytics).toEqual({ dept: "com" });
    expect(args._lines[1].analytics).toEqual({});
  });

  it("un brouillon n'est pas comptabilisé", async () => {
    const { result } = renderHook(() => useCreateJournalEntry(), { wrapper });
    await result.current.mutateAsync(entry("draft"));
    expect(mocks.rpc[0].args._post).toBe(false);
    expect(mocks.rpc[0].args._request_id).toBeNull();
  });

  it("refus de la base : l'erreur est relayée et rien n'est à nettoyer", async () => {
    mocks.error = { message: "Imputation analytique incomplète", code: "QG002" };
    const { result } = renderHook(() => useCreateJournalEntry(), { wrapper });
    await expect(result.current.mutateAsync(entry("posted"))).rejects.toThrow("Imputation analytique incomplète");
    expect(mocks.from).toEqual([]);
  });

  it("sur site : même contrat, clé de requête comprise", async () => {
    mocks.api = true;
    const { result } = renderHook(() => useCreateJournalEntry(), { wrapper });
    await result.current.mutateAsync(entry("posted", "req-2"));
    expect(mocks.rpc).toEqual([]);
    expect(mocks.apiPost[0]).toMatchObject({ path: "/api/v1/gl/journal-entries", body: { request_id: "req-2", status: "posted" } });
  });
});
