import { createRef } from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import InventoryCloseDetailDialog from "../InventoryCloseDetailDialog";

const lines = [{ item_id: "item", code: "A1", name: "Farine", category: "Alimentaire", unit: "kg", qty: 0.25, unit_cost: 10.49125, value: 2.6228125 }];
const row = (snapshot: unknown) => ({ id: "close", period: "2026-11", closed_at: "2026-12-01T10:30:00Z", closed_by: "controller",
  total_qty: 0.25, total_value: 2.6228125, items_count: 1, snapshot });

describe("détail de clôture de stock", () => {
  it("présente les lignes et fractions de l’instantané moderne dans sa devise figée", () => {
    render(<InventoryCloseDetailDialog open onClose={vi.fn()} canExport row={row({ currency: "EUR", basis: "period_end_movements", as_of: "2026-11-30", lines })}
      returnFocusRef={createRef<HTMLElement>()} />);
    const table = screen.getByRole("table", { name: "Détail de la clôture de stock" });
    expect(within(table).getByRole("cell", { name: "0,25" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "10,49125" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "2,6228125" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "kg" })).toBeInTheDocument();
    expect(screen.getAllByText(/EUR/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/XOF/)).not.toBeInTheDocument();
  });

  it("signale les limites historiques sans affecter une devise aux anciens montants", () => {
    render(<InventoryCloseDetailDialog open onClose={vi.fn()} canExport row={row(lines)} returnFocusRef={createRef<HTMLElement>()} />);
    expect(screen.getByText(/Total historique à vérifier/)).toBeInTheDocument();
    expect(screen.queryByText(/XOF/)).not.toBeInTheDocument();
  });

  it("réserve CSV et document imprimable aux utilisateurs habilités", () => {
    render(<InventoryCloseDetailDialog open onClose={vi.fn()} canExport={false} row={row(lines)} returnFocusRef={createRef<HTMLElement>()} />);
    expect(screen.getByRole("button", { name: "CSV" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Aperçu et impression" })).toBeDisabled();
  });
});
