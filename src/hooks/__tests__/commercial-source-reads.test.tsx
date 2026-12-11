import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAdvanceOrderOptions } from "@/hooks/use-ar-credits";
import { useConvertedQuotationIds, useQuoteForOpportunity } from "@/hooks/use-crm-data";

const mocks = vi.hoisted(() => ({ api: false, get: vi.fn(), rpc: vi.fn(), filter: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "company" }) }));
vi.mock("@/api/client", () => ({ apiGet: mocks.get, isApiEnabled: () => mocks.api }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));

const bundle = { quote: { id: "quote" }, salesOrder: { id: "order" }, lines: [] };
const options = [{ id: "order", so_number: "SO-1" }];
const converted = [{ quotation_id: "quote" }];

beforeEach(() => vi.clearAllMocks());

describe.each([false, true])("lectures intermodules (API Java %s)", (api) => {
  it("restitue le devis CRM lié, son état de conversion et les commandes éligibles pour l’acompte", async () => {
    mocks.api = api;
    mocks.get.mockImplementation(async (url: string) => {
      switch (url) {
        case "/api/v1/crm/opportunities/opp/quote": return bundle;
        case "/api/v1/crm/converted-quotations": return converted;
        case "/api/v1/ar/customers/customer/advance-orders": return options;
        default: throw new Error(url);
      }
    });
    mocks.filter.mockResolvedValue({ data: converted, error: null });
    mocks.rpc.mockImplementation((name: string) => {
      switch (name) {
        case "crm_opportunity_quote": return { data: bundle, error: null };
        case "crm_converted_quotations": return { in: mocks.filter };
        case "ar_advance_order_options": return { data: options, error: null };
        default: throw new Error(name);
      }
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => ({
      crm: useQuoteForOpportunity("opp").data,
      ids: useConvertedQuotationIds(["quote"]).data,
      orders: useAdvanceOrderOptions("customer").data,
    }), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    await waitFor(() => expect(result.current).toEqual({ crm: bundle, ids: new Set(["quote"]), orders: options }));
    if (api) {
      expect(mocks.get).toHaveBeenCalledTimes(3);
      expect(mocks.rpc).not.toHaveBeenCalled();
    } else {
      expect(mocks.rpc).toHaveBeenCalledWith("crm_opportunity_quote", { _opportunity_id: "opp" });
      expect(mocks.filter).toHaveBeenCalledWith("quotation_id", ["quote"]);
      expect(mocks.rpc).toHaveBeenCalledWith("ar_advance_order_options", { _customer_id: "customer" });
      expect(mocks.get).not.toHaveBeenCalled();
    }
  });
});
