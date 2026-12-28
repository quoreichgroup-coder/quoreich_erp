import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionOrders, type ProductionOrder } from "../ProductionOrders";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));

const context = { tenant_id: "tenant", can_order: true, can_execute: true, can_close: true,
  versions: [{ id: "v1", code: "VER-1", name: "Standard", item_code: "P-1", item_name: "Bread", site_name: "Plant", unit_name: "pc" }],
  warehouses: [{ id: "w1", code: "MAIN", name: "Main" }] };
let order: ProductionOrder;
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionOrders tenant="tenant" /></QueryClientProvider>);
}
beforeEach(() => {
  order = { tenant_id: "tenant", id: "o1", number: "OF-2027-0001", status: "created", row_version: 1, item_code: "P-1", item_name: "Bread",
    unit_name: "pc", site_name: "Plant", quantity: 6, start_date: "2027-03-02", due_date: null, issue_warehouse_name: "Main",
    receipt_warehouse_name: "Main", version_code: "VER-1", planned_cost: null, planned_unit_cost: null, issued_value: 0, returned_value: 0,
    activity_value: 0, received_quantity: 0, received_value: 0, actual_cost: null, variance: null, variance_to_stock: null,
    components: [{ id: "c1", position: 10, item_code: "C-1", item_name: "Flour", unit_name: "kg", planned_quantity: 14, issued_quantity: 0,
      returned_quantity: 0, available: 100, backflush: false }],
    operations: [{ id: "op1", position: 10, name: "Bake", work_center_code: "OVEN", planned_minutes: 14, confirmed_minutes: 0, hourly_rate: 6000,
      yield_quantity: 0, scrap_quantity: 0, final: false }], confirmations: [], movements: [] };
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "context") return context;
    if (action === "wip_preview") return { tenant_id: "tenant", date: "2027-02-28", rows: [], total: 0, posted: false };
    if (action === "wip_runs") return { tenant_id: "tenant", rows: [] };
    if (action === "list") return { tenant_id: "tenant", rows: [order] };
    if (action === "create") return order;
    if (action === "release") { order = { ...order, status: "released", row_version: 2, planned_cost: 2100, planned_unit_cost: 350 }; return order; }
    if (action === "issue") {
      order = { ...order, issued_value: 500, components: order.components!.map(c => ({ ...c, issued_quantity: Number((data.lines as { quantity: string }[])[0].quantity) })) };
      return order;
    }
    return order;
  });
});
it("creates an order from an approved version with a fresh request key", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Nouvel ordre" }));
  fireEvent.change(screen.getByLabelText("Version de fabrication"), { target: { value: "v1" } });
  fireEvent.change(screen.getByLabelText("Quantité"), { target: { value: "6" } });
  fireEvent.click(screen.getByRole("button", { name: "Créer l'ordre" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "create", expect.objectContaining({
    version_id: "v1", quantity: "6", issue_warehouse_id: "w1", receipt_warehouse_id: "w1", request_id: expect.any(String) })));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "read", { id: "o1" }));
});
it("releases with the row version, then issues only the typed component quantities", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  fireEvent.click(await screen.findByRole("button", { name: "Lancer" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "release", expect.objectContaining({ id: "o1", row_version: 1 })));
  const input = await screen.findByLabelText("Quantité à mouvementer pour C-1");
  fireEvent.change(input, { target: { value: "10" } });
  fireEvent.click(screen.getByRole("button", { name: "Sortir" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "issue", expect.objectContaining({
    id: "o1", lines: [{ component_id: "c1", quantity: "10" }] })));
});
it("retries a lost issue with the same request key, then uses a new key for the next one", async () => {
  order = { ...order, status: "released", row_version: 2 };
  const base = backend.request.getMockImplementation()!;
  let lost = true;
  backend.request.mockImplementation(async (tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "issue" && lost) { lost = false; throw new Error("Connexion perdue"); }
    return base(tenant, action, data);
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  const issue = async () => {
    fireEvent.change(await screen.findByLabelText("Quantité à mouvementer pour C-1"), { target: { value: "4" } });
    const button = screen.getByRole("button", { name: "Sortir" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
  };
  const keys = () => backend.request.mock.calls.filter(c => c[1] === "issue").map(c => (c[2] as { request_id: string }).request_id);
  await issue();
  expect(await screen.findByRole("alert")).toHaveTextContent("Connexion perdue");
  await issue();
  await waitFor(() => expect(keys()).toHaveLength(2));
  await waitFor(() => expect(screen.getByLabelText("Quantité à mouvementer pour C-1")).toHaveValue(""));
  await issue();
  await waitFor(() => expect(keys()).toHaveLength(3));
  const [first, retry, next] = keys();
  expect(retry).toBe(first);
  expect(next).not.toBe(first);
});
it("shows the database refusal and keeps cancel disabled without a reason", async () => {
  backend.request.mockImplementation(async (_tenant: string, action: string) => {
    if (action === "context") return context;
    if (action === "wip_preview") return { tenant_id: "tenant", date: "2027-02-28", rows: [], total: 0, posted: false };
    if (action === "wip_runs") return { tenant_id: "tenant", rows: [] };
    if (action === "list") return { tenant_id: "tenant", rows: [order] };
    if (action === "read") return order;
    throw new Error("Taux horaire manquant pour le poste OVEN");
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  expect(await screen.findByRole("button", { name: "Annuler l'ordre" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Lancer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Taux horaire manquant pour le poste OVEN");
  expect(within(screen.getByRole("table", { name: "Ordres de fabrication" })).getByText("Créé")).toBeInTheDocument();
});
it("keeps a quantity typed while the previous action is still refreshing", async () => {
  // Nuage : le détail affiche déjà « Lancé » alors que la liste se relit encore ; la fin du lancement ne doit pas
  // effacer la quantité saisie entre-temps pour la sortie.
  const base = backend.request.getMockImplementation()!;
  let finishList: () => void = () => undefined;
  let holdList = false;
  backend.request.mockImplementation(async (tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "list" && holdList) { holdList = false; await new Promise<void>(resolve => { finishList = resolve; }); }
    if (action === "release") holdList = true;
    return base(tenant, action, data);
  });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  fireEvent.click(await screen.findByRole("button", { name: "Lancer" }));
  const input = await screen.findByLabelText("Quantité à mouvementer pour C-1");
  fireEvent.change(input, { target: { value: "10" } });
  finishList();
  await waitFor(() => expect(within(screen.getByRole("table", { name: "Ordres de fabrication" })).getByText("Lancé")).toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole("button", { name: "Sortir" })).toBeEnabled());
  expect(screen.getByLabelText("Quantité à mouvementer pour C-1")).toHaveValue("10");
});
it("names the components without average cost before the release, and those issued at zero", async () => {
  order.missing_costs = [{ item_code: "C-1", item_name: "Flour", kind: "planned" }];
  const first = show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  expect(await screen.findByText(/Coût moyen absent : C-1 · Flour/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Lancer" })).toBeEnabled();
  first.unmount();
  order = { ...order, status: "released", missing_costs: [{ item_code: "C-1", item_name: "Flour", kind: "issued" }] };
  show();
  fireEvent.click(await screen.findByRole("button", { name: "OF-2027-0001" }));
  expect(await screen.findByText(/Sorti à un coût de 0 : C-1 · Flour/)).toBeInTheDocument();
  expect(screen.queryByText(/Coût moyen absent/)).not.toBeInTheDocument();
});
