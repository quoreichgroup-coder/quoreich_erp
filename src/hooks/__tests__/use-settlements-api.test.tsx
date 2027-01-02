import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiPost = vi.fn();
vi.mock("@/api/client", () => ({ apiPost: (...a: unknown[]) => apiPost(...a), isApiEnabled: () => true }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { useRecordSettlement } from "@/hooks/use-settlements";

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;

describe("encaissement client sur site", () => {
  beforeEach(() => { apiPost.mockReset().mockResolvedValue([]); });
  it("part en un seul appel, avec le compte de trésorerie choisi", async () => {
    const { result } = renderHook(() => useRecordSettlement("ar"), { wrapper });
    const allocations = [{ invoice_id: "f1", amount: 100 }, { invoice_id: "f2", amount: 50 }];
    result.current.mutate({ partyId: "c1", paymentDate: "2027-01-02", paymentMethod: "check", bankAccountId: "b2", reference: "R", allocations });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith("/api/v1/ar/settlements", { party_id: "c1", payment_date: "2027-01-02", payment_method: "check",
      reference: "R", allocations, bank_account_id: "b2", exchange_rate: null });
  });
});
