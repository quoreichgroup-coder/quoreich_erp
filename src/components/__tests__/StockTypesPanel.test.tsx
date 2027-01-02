import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StockTypesPanel } from "@/components/StockTypesPanel";

const mocks = vi.hoisted(() => ({ permissions: [] as string[], mutate: vi.fn() }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-inventory-data", () => ({ useInventoryItemCatalog: () => ({ data: [{ id: "lait", tracking_mode: "batch" }] }) }));
vi.mock("@/hooks/use-stock-types", () => ({
  useStockTypes: () => ({ data: [{ item_id: "lait", warehouse_id: "d1", quality_qty: "0", blocked_qty: "5", unrestricted_qty: "1", item: { code: "LAIT", name: "Lait" }, warehouse: { code: "D1", name: "Dépôt 1" } }] }),
  useStockTypePostings: () => ({ data: [] }),
  useChangeStockType: () => ({ mutate: mocks.mutate, isPending: false }),
}));
vi.mock("@/hooks/use-stock-batches", () => ({
  useTrackedStock: (mode: string | null) => ({ mode, tracked: mode === "batch", isError: false, error: null, serials: [],
    batches: [{ batch_id: "lot-2", quantity: "3", batch: { batch_number: "LOT-2", expiry_date: "2026-12-01" } }] }),
}));
vi.mock("@/components/ledger-grid", () => ({
  LedgerList: ({ rows, columns }: { rows: unknown[]; columns: { key: string; cell?: (r: unknown) => React.ReactNode }[] }) =>
    <>{rows.map((r, i) => <div key={i}>{columns.find((c) => c.key === "actions")?.cell?.(r)}</div>)}</>,
  text: (key: string) => ({ key }), quantity: (key: string) => ({ key }),
}));

const open = () => { render(<StockTypesPanel />); fireEvent.click(screen.getByRole("button", { name: "Changer le type" })); };

describe("mise au rebut depuis les types de stock", () => {
  beforeEach(() => mocks.mutate.mockReset());

  it("grise le rebut et nomme le droit manquant", () => {
    mocks.permissions = ["inventory.stock_status"];
    open();
    expect(screen.getByRole("option", { name: "Mis au rebut" })).toBeDisabled();
    expect(screen.getByText(/droit « Ajuster le stock »/)).toBeInTheDocument();
  });

  it("envoie le lot choisi et refuse plus que son stock", () => {
    mocks.permissions = ["inventory.stock_status", "inventory.adjust"];
    open();
    fireEvent.change(screen.getByLabelText("Vers"), { target: { value: "scrapped" } });
    fireEvent.change(screen.getByLabelText("Motif"), { target: { value: "Périmé" } });
    fireEvent.change(screen.getByLabelText("Lot sorti (facultatif)"), { target: { value: "lot-2" } });
    fireEvent.change(screen.getByLabelText("Quantité"), { target: { value: "4" } });
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Quantité"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(mocks.mutate.mock.calls[0][0]).toMatchObject({ to_type: "scrapped", quantity: 2, batch_id: "lot-2", serial_numbers: [] });
  });
});
