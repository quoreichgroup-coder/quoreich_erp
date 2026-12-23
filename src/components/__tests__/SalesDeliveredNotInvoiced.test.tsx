import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SalesDeliveredNotInvoiced } from "@/components/SalesDeliveredNotInvoiced";

const state = vi.hoisted(() => ({ rows: [] as unknown[], asOf: "" }));

vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-sales-data", () => ({
  useDeliveredNotInvoiced: (asOf: string) => {
    state.asOf = asOf;
    return { data: state.rows, isPending: false, isError: false, refetch: vi.fn() };
  },
}));

describe("Livré non facturé", () => {
  it("dit que tout est facturé quand la lecture est vide, à la date du jour", () => {
    state.rows = [];
    render(<SalesDeliveredNotInvoiced />);
    expect(screen.getByTestId("sales-uninvoiced-empty")).toBeInTheDocument();
    expect(state.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("liste les livraisons, l'état de leur facture et le total hors taxes", () => {
    state.rows = [
      { dn_id: "a", dn_number: "BL-2026-0001", delivery_date: "2026-11-14", customer_id: "c", customer_name: "Client A", so_number: "CV-1",
        quantity: 6, amount: 72000, invoice_id: "i", invoice_number: "BROUILLON-1", invoice_status: "draft" },
      { dn_id: "b", dn_number: "BL-2026-0002", delivery_date: "2026-11-20", customer_id: "c", customer_name: "Client A", so_number: null,
        quantity: 1, amount: 1000.5, invoice_id: null, invoice_number: null, invoice_status: null },
    ];
    render(<SalesDeliveredNotInvoiced />);
    expect(screen.getByText("BL-2026-0001")).toBeInTheDocument();
    expect(screen.getByText("Brouillon BROUILLON-1")).toBeInTheDocument();
    expect(screen.getByText("Aucune facture")).toBeInTheDocument();
    expect(screen.getByTestId("sales-uninvoiced-total").textContent?.replace(/\s/g, "")).toBe("73000,5");
  });
});
