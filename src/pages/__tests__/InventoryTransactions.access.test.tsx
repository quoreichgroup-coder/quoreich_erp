import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import InventoryTransactions from "@/pages/InventoryTransactions";

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/PageHeader", () => ({ PageHeader: ({ title, actions }: { title: string; actions: React.ReactNode }) => <><h1>{title}</h1>{actions}</> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));
vi.mock("@/components/ExportMenu", () => ({ ExportMenu: () => <button>Exporter</button> }));
vi.mock("@/components/DocumentDetail", () => ({ DocumentPrintButtons: () => <button>Imprimer le bon</button> }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["inventory.view"] } }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => ({ data: { currency: "EUR" }, isSuccess: true }) }));
vi.mock("@/hooks/use-inventory-data", () => ({
  useAllStockMovements: () => ({ data: [{ id: "one", movement_date: "2026-11-29", movement_type: "receipt", quantity: 2.5, unit_cost: 10.25, total_value: 25.625, item: { code: "A", name: "Farine", unit: "kg" }, warehouse: { code: "WH", name: "Dépôt" } }] }),
  useItems: () => ({ data: [], isSuccess: true }), useWarehouses: () => ({ data: [], isSuccess: true }),
  useInventorySettings: () => ({ data: {}, isSuccess: true }), useItemLocations: () => ({ data: [], isSuccess: true }),
  useCreateStockAdjustment: () => ({ mutate: vi.fn(), isPending: false }), useTransferStock: () => ({ mutate: vi.fn(), isPending: false }),
}));

describe("Droit d'export Stocks", () => {
  it("retire les exports globaux et les bons de sélection pour un lecteur", () => {
    render(<MemoryRouter><InventoryTransactions /></MemoryRouter>);
    expect(screen.queryByRole("button", { name: "Exporter" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /Sélectionner le mouvement du/ }));
    expect(screen.queryByRole("button", { name: "Exporter" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Imprimer le bon" })).not.toBeInTheDocument();
  });
});
