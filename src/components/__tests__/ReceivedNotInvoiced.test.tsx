import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReceivedNotInvoicedPanel } from "../ReceivedNotInvoiced";

const row = (id: string, overdue: boolean, amount: number, days: number) => ({
  po_id: id, po_number: `BC-${id}`, supplier_name: `Fournisseur ${id}`, order_date: "2026-10-01", status: "received", waiting_since: "2026-10-05",
  days_waiting: days, threshold_days: 7, overdue, amount_to_invoice: amount, invoices_in_entry: 0,
});
vi.mock("@/hooks/use-procurement-data", () => ({
  useReceivedNotInvoiced: () => ({ data: [row("1", true, 1500, 77), row("2", false, 500, 2)], isPending: false, isError: false }),
}));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));

describe("ReceivedNotInvoicedPanel", () => {
  it("totalise la liste affichée et isole les factures attendues", () => {
    render(<ReceivedNotInvoicedPanel />);
    expect(screen.getAllByTestId("rni-row")).toHaveLength(2);
    expect(screen.getByTestId("rni-total").textContent?.replace(/\s/g, " ")).toContain("2 000 XOF · alerte au-delà de 7 j");
    fireEvent.click(screen.getByRole("button", { name: "Factures attendues (1)" }));
    expect(screen.getAllByTestId("rni-row")).toHaveLength(1);
    expect(screen.getByText("BC-1")).toBeInTheDocument();
    expect(screen.getByTestId("rni-total").textContent?.replace(/\s/g, " ")).toContain("1 500 XOF");
  });
});
