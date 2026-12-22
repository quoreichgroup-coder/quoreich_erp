import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionGenealogy } from "../ProductionGenealogy";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionGenealogy tenant="tenant" /></QueryClientProvider>);
}
beforeEach(() => {
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "batches") return { rows: [{ batch_id: "pf", batch_number: "PF-001", item_code: "P-1", item_name: "Bread",
      expiry_date: null, from_production: true }] };
    if (action === "genealogy" && data.direction === "down") return { rows: [
      { level: 0, batch_id: "pf", batch_number: "PF-001", item_code: "P-1", item_name: "Bread", expiry_date: null, order_number: null, quantity: null },
      { level: 1, batch_id: "dough", batch_number: "PA-7", item_code: "D-1", item_name: "Dough", expiry_date: null, order_number: "OF-1", quantity: 4 },
      { level: 2, batch_id: "flour", batch_number: "FA-3", item_code: "F-1", item_name: "Flour", expiry_date: "2099-05-01", order_number: "OF-0", quantity: 2 }] };
    if (action === "genealogy") return { rows: [
      { level: 0, batch_id: "pf", batch_number: "PF-001", item_code: "P-1", item_name: "Bread", expiry_date: null, order_number: null, quantity: null }] };
    throw new Error(`unexpected ${action}`);
  });
});

it("traces a batch down to its components at every level, then up to its uses", async () => {
  show();
  fireEvent.change(screen.getByLabelText("Lot ou article"), { target: { value: "PF" } });
  fireEvent.click(screen.getByRole("button", { name: "Rechercher", exact: true }));
  fireEvent.click(await screen.findByRole("button", { name: "PF-001 · P-1" }));
  const table = await screen.findByRole("table", { name: "Généalogie du lot" });
  expect(within(table).getByText("PA-7")).toBeInTheDocument();
  expect(within(table).getByText("FA-3").closest("tr")).toHaveTextContent("OF-0");
  expect(backend.request).toHaveBeenCalledWith("tenant", "batches", { query: "PF" });
  fireEvent.click(screen.getByRole("button", { name: "Utilisations du lot" }));
  expect(await screen.findByText("Ce lot n'a servi dans aucun ordre de fabrication.")).toBeInTheDocument();
  expect(backend.request).toHaveBeenCalledWith("tenant", "genealogy", { batch_id: "pf", direction: "up" });
});
