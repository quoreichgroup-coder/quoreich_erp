import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionConversion, type ProductionDemand } from "../ProductionConversion";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const context = { tenant_id: "tenant", can_order: true, can_execute: true, can_close: true, versions: [],
  warehouses: [{ id: "w1", code: "MAIN", name: "Main" }] };
let rows: ProductionDemand[];
let canConvert: boolean;
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionConversion tenant="tenant" /></QueryClientProvider>);
}
beforeEach(() => {
  canConvert = true;
  rows = [
    { id: "d1", version: 3, site_code: "S1", site_name: "Plant", item_code: "P-1", item_name: "Bread", unit_name: "pc", need_date: "2099-03-10",
      demand_quantity: 12, converted_quantity: 3, remaining_quantity: 9, orders: [{ id: "o1", number: "OF-2099-0001", status: "created", quantity: 3 }],
      versions: [{ id: "v1", code: "VER-1", name: "Standard", lot_min: null, lot_max: null }] },
    { id: "d2", version: 4, site_code: "S1", site_name: "Plant", item_code: "C-1", item_name: "Flour", unit_name: "kg", need_date: "2099-03-11",
      demand_quantity: 5, converted_quantity: 0, remaining_quantity: 5, orders: [], versions: [] },
  ];
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string) => {
    if (action === "context") return context;
    if (action === "demands") return { tenant_id: "tenant", can_convert: canConvert, rows };
    if (action === "convert") return { id: "o2", number: "OF-2099-0002" };
    throw new Error(`unexpected ${action}`);
  });
});

it("proposes the gross remaining quantity and converts one requirement into an order (CO40)", async () => {
  show();
  const table = await screen.findByRole("table", { name: "Besoins du programme directeur" });
  const row = within(table).getByText("P-1 · Bread").closest("tr")!;
  expect(within(row).getByText("OF-2099-0001")).toBeInTheDocument();
  expect(within(row).getByLabelText("Quantité à convertir pour P-1")).toHaveValue("9");
  expect(within(row).getByLabelText("Version pour P-1")).toHaveValue("v1");
  fireEvent.click(within(row).getByRole("button", { name: "Convertir" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "convert", expect.objectContaining({
    demand_plan_id: "d1", version_id: "v1", quantity: "9", issue_warehouse_id: "w1", receipt_warehouse_id: "w1", due_date: "2099-03-10" })));
});

it("converts the selection one requirement at a time and reports a requirement without version (CO41)", async () => {
  show();
  const table = await screen.findByRole("table", { name: "Besoins du programme directeur" });
  fireEvent.click(within(table).getByLabelText("Sélectionner P-1"));
  fireEvent.click(within(table).getByLabelText("Sélectionner C-1"));
  fireEvent.click(screen.getByRole("button", { name: /Convertir la sélection/ }));
  await waitFor(() => expect(backend.request.mock.calls.filter(c => c[1] === "convert")).toHaveLength(1));
  const { toast } = await import("sonner");
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("1 refus", expect.objectContaining({ description: expect.stringContaining("C-1") })));
});

it("shows requirements without conversion buttons to a reader", async () => {
  canConvert = false;
  show();
  await screen.findByRole("table", { name: "Besoins du programme directeur" });
  expect(screen.queryByRole("button", { name: "Convertir" })).toBeNull();
  expect(screen.queryByLabelText("Sélectionner P-1")).toBeNull();
});
