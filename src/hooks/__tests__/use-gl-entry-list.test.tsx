import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mocks = vi.hoisted(() => ({ api: false, gets: [] as string[], reads: [] as string[][], rows: (_calls: string[]) => [] as any[] }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: async (p: string) => { mocks.gets.push(p); return []; }, apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-a" }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => {
  const calls: string[] = [];
  const builder: any = new Proxy({}, { get: (_t, name: string) => name === "then"
    ? (ok: (v: unknown) => void) => { mocks.reads.push(calls); ok({ data: mocks.rows(calls), error: null }); }
    : (...args: unknown[]) => { calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(",")})`); return builder; } });
  return builder;
} } }));

import { useGLEntries, useGlEntrySummary, useServerSearch } from "../use-gl-entry-list";
import { useJournalEntries } from "../use-journal-data";

const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{children}</QueryClientProvider>;
const entry = (id: string, entry_date: string) => ({ id, entry_date });

beforeEach(() => { mocks.api = false; mocks.gets = []; mocks.reads = []; mocks.rows = () => []; });
afterEach(cleanup);

describe("lecture bornée des écritures", () => {
  it("sans portée, l'API ne reçoit jamais une demande sans limite", async () => {
    mocks.api = true;
    renderHook(() => { useJournalEntries(); useGLEntries({ batch: "LOT-VT-2026-12", limit: 20000 }); useGlEntrySummary({ from: "2026-01-01", to: "2026-12-31" }); }, { wrapper });
    await waitFor(() => expect(mocks.gets).toHaveLength(3));
    expect(mocks.gets).toEqual(["/api/v1/gl/journal-entries?limit=1000", "/api/v1/gl/transactions?batch=LOT-VT-2026-12&limit=20000",
      "/api/v1/gl/journal-entries/summary?from=2026-01-01&to=2026-12-31"]);
  });

  it("nuage : limite atteinte, un vieux brouillon est quand même chargé", async () => {
    const recent = Array.from({ length: 1000 }, (_, i) => entry(`r${i}`, "2026-12-01"));
    mocks.rows = (calls) => calls.some((c) => c.startsWith("in(")) ? [entry("old", "2020-01-01"), recent[0]] : recent;
    const { result } = renderHook(() => useJournalEntries(), { wrapper });
    await waitFor(() => expect(result.current.data).toHaveLength(1001));
    expect(result.current.data!.at(-1)!.id).toBe("old");
    expect(mocks.reads).toHaveLength(2);
    expect(mocks.reads[1]).toContain('in("status",["draft","validated","pending"])');
  });

  it("nuage : sous la limite, une seule lecture", async () => {
    mocks.rows = () => [entry("a", "2026-12-01")];
    const { result } = renderHook(() => useJournalEntries(), { wrapper });
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(mocks.reads).toHaveLength(1);
  });

  it("nuage : le lot du journal se filtre par son numéro, sur la table liée", async () => {
    renderHook(() => useGLEntries({ batch: "LOT-VT-2026-12", limit: 20000 }), { wrapper });
    await waitFor(() => expect(mocks.reads).toHaveLength(1));
    expect(mocks.reads[0][0]).toContain("batch:journal_batches!inner(batch_number)");
    expect(mocks.reads[0]).toContain('eq("batch.batch_number","LOT-VT-2026-12")');
    expect(mocks.reads[0]).toContain('eq("tenant_id","tenant-a")');
  });
});

describe("recherche au serveur", () => {
  it("part après la frappe, dès 3 caractères, seulement si la liste est incomplète", async () => {
    const { result, rerender } = renderHook(({ text, truncated }) => useServerSearch(text, truncated, { period: "2026-05", limit: 20000 }), { initialProps: { text: "ab", truncated: true } });
    rerender({ text: "abc", truncated: true });
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toEqual({ period: "2026-05", q: "abc", limit: 500 }));
    rerender({ text: "abc", truncated: false });
    expect(result.current).toBeNull();
  });
});
