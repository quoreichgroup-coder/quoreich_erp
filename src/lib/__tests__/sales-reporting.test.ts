import { describe, expect, it } from "vitest";
import { isIssuedInvoice, remainingToDeliver, revenueEntries } from "@/lib/sales-reporting";
import { computeRealGrossMargin } from "@/hooks/use-sales-data";

describe("rapports des ventes : mêmes règles que le grand livre", () => {
  it("ne compte ni brouillon ni facture annulée, en hors taxes, avoirs déduits", () => {
    const entries = revenueEntries(
      [
        { subtotal: 2450000, amount_paid: 0, status: "draft", invoice_date: "2026-11-14", customer: { name: "ROXGOLD" } },
        { subtotal: 1000, amount_paid: 0, status: "cancelled", invoice_date: "2026-11-15", customer: { name: "A" } },
        { subtotal: 72000, amount_paid: 0, status: "sent", invoice_date: "2026-11-20", customer: { name: "A" } },
        { subtotal: "8000.50", amount_paid: 9440.59, status: "paid", invoice_date: "2026-12-01", customer: null },
      ],
      [{ subtotal: 12000, credit_date: "2026-12-02", customer: { name: "A" } }],
    );
    expect(entries.map((entry) => entry.amount)).toEqual([72000, 8000.5, -12000]);
    expect(entries.filter((entry) => entry.invoice)).toHaveLength(2);
    expect(entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(68000.5);
    expect(isIssuedInvoice("partially_paid")).toBe(true);
  });

  it("carnet de commandes : le reste à livrer, net de remise, pas la commande entière", () => {
    expect(remainingToDeliver([
      { so_id: "a", quantity: 10, quantity_delivered: 4, unit_price: 12000, discount_pct: 10 },
      { so_id: "a", quantity: 2, quantity_delivered: 2, unit_price: 500 },
      { so_id: "b", quantity: "3", quantity_delivered: null, unit_price: "100.10" },
    ])).toEqual({ a: 64800, b: 300.3 });
  });

  it("marge brute : le coût des ventes est net des retours clients", () => {
    expect(computeRealGrossMargin([72000], [-30000, -6000], [6000])).toEqual({ revenue: 72000, cogs: 30000, grossMargin: 42000, grossMarginPct: (42000 / 72000) * 100 });
    expect(computeRealGrossMargin([72000], [-36000])).toMatchObject({ cogs: 36000, grossMargin: 36000 });
    expect(computeRealGrossMargin([72000], [])).toMatchObject({ cogs: null, grossMargin: null });
  });
});
