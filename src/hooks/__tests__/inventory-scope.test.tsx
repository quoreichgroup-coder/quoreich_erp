import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchAllInventoryCloses, useStockMovements, useStockValuation } from "@/hooks/use-inventory-data";

import { useSellableCatalogue } from "@/hooks/use-inventory-catalog";

const mocks = vi.hoisted(() => ({ tenant: "company-a" as string | undefined, api: false, from: vi.fn(), get: vi.fn(), where: vi.fn(), retry: vi.fn(), ranges: vi.fn(), select: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: mocks.tenant }) }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => mocks.api, apiGet: mocks.get, apiPost: vi.fn(), apiPut: vi.fn(), apiPatch: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: mocks.from } }));

function setup<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(hook, { wrapper });
}
function pages(input: unknown[][]) {
  mocks.from.mockImplementation(() => {
    const data = input.shift() ?? [];
    const query: Record<string, unknown> = {};
    for (const key of ["order", "gte", "lte", "in", "abortSignal", "limit"]) query[key] = () => query;
    query.select = (columns: string) => { mocks.select(columns); return query; };
    query.eq = (column: string, value: string) => { mocks.where(column, value); return query; };
    query.retry = (value: boolean) => { mocks.retry(value); return query; };
    query.range = (from: number, to: number) => { mocks.ranges(from, to); return query; };
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
    return query;
  });
}

describe("Stocks : société et exhaustivité", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.tenant = "company-a"; mocks.api = false; });
  it("épuise même les pages partielles et change de cache avec la société", async () => {
    pages([[{ item_id: "one", stock_value: 1 }], [{ item_id: "two", stock_value: 2 }], [], [{ item_id: "three", stock_value: 3 }], []]);
    const view = setup(useStockValuation);
    await waitFor(() => expect(view.result.current.data?.length).toBe(2));
    expect(mocks.where.mock.calls.slice(0, 3)).toEqual(Array.from({ length: 3 }, () => ["tenant_id", "company-a"]));
    expect(mocks.ranges.mock.calls.slice(0, 3).map((call) => call[0])).toEqual([0, 1, 2]);
    expect(mocks.retry).toHaveBeenCalledWith(false);
    mocks.tenant = "company-b"; view.rerender();
    await waitFor(() => expect(view.result.current.data?.map((r) => r.item_id)).toEqual(["three"]));
    expect(mocks.where.mock.calls.slice(3)).toEqual([["tenant_id", "company-b"], ["tenant_id", "company-b"]]);
  });
  it("ne lit aucun stock sans société", () => {
    mocks.tenant = undefined; pages([]); setup(useStockValuation);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("demande tous les mouvements filtrés à l’API", async () => {
    mocks.api = true; mocks.get.mockResolvedValue([]);
    const view = setup(() => useStockMovements({ from: "2026-11-01", to: "2026-11-29", warehouseId: "depot-a" }));
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    const url = new URL(mocks.get.mock.calls[0][0], "http://test");
    expect(url.searchParams.get("all")).toBe("true");
    expect(url.searchParams.get("warehouseId")).toBe("depot-a");
  });
  it("demande les décimaux Stock en texte dès la projection PostgREST", async () => {
    pages([[{ id: "move", quantity_exact: "9007199254740993.03" }], []]);
    const movements = setup(useStockMovements);
    await waitFor(() => expect(movements.result.current.data?.[0].quantity_exact).toBe("9007199254740993.03"));
    expect(mocks.select.mock.calls[0][0]).toContain("quantity_exact:quantity::text, unit_cost_exact:unit_cost::text, total_value_exact:total_value::text");
    pages([[{ item_id: "article", stock_value_exact: "81129638414606699800083505168393.08" }], []]);
    const positions = setup(useStockValuation);
    await waitFor(() => expect(positions.result.current.data?.[0].stock_value_exact).toBe("81129638414606699800083505168393.08"));
    expect(mocks.select.mock.calls.at(-1)?.[0]).toContain("quantity_on_hand_exact:quantity_on_hand::text, average_cost_exact:average_cost::text, stock_value_exact:stock_value::text");
  });
  it("charge toutes les pages vendables de la société et conserve le prix exact", async () => {
    pages([[{ id: "one", selling_price_exact: "9007199254740993.01" }], [{ id: "two" }], [], [{ id: "three" }], []]);
    const view = setup(useSellableCatalogue);
    await waitFor(() => expect(view.result.current.data?.map((row) => row.id)).toEqual(["one", "two"]));
    expect(view.result.current.data?.[0].selling_price_exact).toBe("9007199254740993.01");
    expect(mocks.where.mock.calls).toEqual(Array.from({ length: 3 }, () => [["tenant_id", "company-a"], ["status", "active"]]).flat());
    mocks.tenant = "company-b";
    view.rerender();
    await waitFor(() => expect(view.result.current.data?.map((row) => row.id)).toEqual(["three"]));
  });
  it("conserve le contrat de lecture Ventes de l’API Java", async () => {
    mocks.api = true;
    mocks.get.mockResolvedValueOnce([{ id: "java-row", selling_price_exact: "0.00", sales_price_currency: "EUR" }]);
    const view = setup(useSellableCatalogue);
    await waitFor(() => expect(view.result.current.data?.[0].sales_price_currency).toBe("EUR"));
    expect(mocks.get).toHaveBeenCalledWith("/api/v1/sales/sellable-items", { signal: expect.any(AbortSignal) });
  });
  it("arrête un export API annulé avant que sa réponse ne soit rendue au téléchargement", async () => {
    mocks.api = true;
    let resolve!: (rows: unknown[]) => void;
    mocks.get.mockImplementation(() => new Promise((done) => { resolve = done; }));
    const controller = new AbortController();
    const promise = fetchAllInventoryCloses({ sortKey: "period", sortDir: "desc" }, { signal: controller.signal, tenantId: "company-a" });
    const expectation = expect(promise).rejects.toThrow(/annul/i);
    controller.abort();
    await act(async () => { resolve([{ id: "one" }]); await expectation; });
    expect(mocks.get.mock.calls[0][1]?.signal).toBe(controller.signal);
  });
});
