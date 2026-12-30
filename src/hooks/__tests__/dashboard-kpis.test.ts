import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { dashboardKpis } from "@/hooks/use-dashboard-data";
import { fetchPaymentTotals } from "@/lib/pilotage-totals";

describe("totaux du tableau de bord", () => {
  it("compte toutes les factures regroupées, au-delà de 1 000", () => {
    const k = dashboardKpis([
      { status: "sent", due_date: "2041-01-31", total: 5000, amount_paid: 1000, count: 2500 },
      { status: "paid", due_date: null, total: 3000, amount_paid: 3000, count: 700 },
    ], [], 3, 4, [], []);
    expect(k.arInvoiceCount).toBe(3200);
    expect(k.totalAROutstanding).toBe(4000);
    expect(k.dso).toBe(183);
  });

  it("lit les règlements additionnés par la base et signale un refus", async () => {
    const payments = [{ payment_type: "ar_receipt", payment_date: "2041-01-01", amount: 12 }];
    rpc.mockResolvedValueOnce({ data: { ar: [], ap: [], payments }, error: null });
    await expect(fetchPaymentTotals()).resolves.toEqual(payments);
    expect(rpc).toHaveBeenCalledWith("pilotage_totals");
    rpc.mockResolvedValueOnce({ data: null, error: new Error("refus") });
    await expect(fetchPaymentTotals()).rejects.toThrow("refus");
  });
});
