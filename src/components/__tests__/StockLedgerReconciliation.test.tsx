import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StockLedgerReconciliation } from "@/components/StockLedgerReconciliation";
import { StockAccountingModeDialog } from "@/components/StockAccountingModeDialog";

const h = vi.hoisted(() => ({ rows: [] as unknown[], preview: {} as Record<string, unknown>, settings: { auto_je_on_movement: true }, asked: [] as string[], mutate: vi.fn() }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => ({ data: { currency: "XOF" } }) }));
vi.mock("@/hooks/use-inventory-data", () => ({
  useInventorySettings: () => ({ data: h.settings }),
  useStockAccountReconciliation: (asOf: string) => { h.asked.push(asOf); return { data: h.rows, isPending: false, isError: false }; },
  useStockModePreview: () => h.preview,
  useSetStockAccountingMode: () => ({ mutate: h.mutate, reset: vi.fn(), isPending: false, isError: false }),
}));
const row = (code: string, difference: number, other = 0) => ({ account_id: code, code, name: "Stock", stock_value: 7000, ledger: 7000 - difference, pending: 0, difference, other_entries: other, other_amount: other * 500 });

describe("concordance du stock et du grand livre", () => {
  beforeEach(() => { h.rows = []; h.settings = { auto_je_on_movement: true }; h.asked = []; h.mutate.mockClear(); });

  it("signale chaque compte en écart et les écritures hors Stocks, à la date choisie", () => {
    h.rows = [row("311", -500, 1), row("381", 0)];
    render(<StockLedgerReconciliation currency="XOF" />);
    const lines = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(lines[0]).toHaveTextContent("Écart à expliquer");
    expect(lines[0]).toHaveTextContent(/1 \(500/);
    expect(lines[1]).toHaveTextContent("Concordant");
    fireEvent.change(screen.getByLabelText("Date de comparaison"), { target: { value: "2026-11-30" } });
    expect(h.asked).toContain("2026-11-30");
  });

  it("n'accuse pas un écart en inventaire intermittent", () => {
    h.settings = { auto_je_on_movement: false };
    h.rows = [row("311", 50000)];
    render(<StockLedgerReconciliation currency="XOF" />);
    expect(screen.queryByText("Écart à expliquer")).toBeNull();
    expect(screen.getByText(/les écarts sont normaux/)).toBeInTheDocument();
  });

  it("montre l'écriture de régularisation et exige un motif", async () => {
    h.preview = { isSuccess: true, isPending: false, isError: false, data: { total: 50000, variation_account: "6031 Variation", lines: [{ account_id: "a", code: "311", name: "Marchandises", stock_value: 50000, ledger: 0, amount: 50000 }] } };
    render(<StockAccountingModeDialog permanent={false} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Passer en inventaire permanent" }));
    expect(await screen.findByText(/Contrepartie : 6031 Variation/)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Changer de régime" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Suivi permanent décidé" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(h.mutate).toHaveBeenCalledWith(expect.objectContaining({ permanent: true, reason: "Suivi permanent décidé" }), expect.anything()));
  });
});
