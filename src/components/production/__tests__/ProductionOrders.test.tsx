import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionOrders, type ProductionOrder } from "../ProductionOrders";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));

vi.mock("@/hooks/use-attachments", () => ({ useAttachments: () => ({ data: [] }) }));
vi.mock("@/components/Attachments", () => ({ Attachments: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const context = { tenant_id: "tenant", can_order: true, can_execute: true, can_close: true, settings: {} as Record<string, boolean>,
  versions: [{ id: "v1", code: "VER-1", name: "Standard", item_code: "P-1", item_name: "Bread", site_name: "Plant", unit_name: "pc" }],
  warehouses: [{ id: "w1", code: "MAIN", name: "Main" }] };
let order: ProductionOrder;
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/production/transactions?tab=orders"]}><ProductionOrders tenant="tenant" /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  order = { tenant_id: "tenant", id: "o1", number: "OF-2027-0001", status: "created", row_version: 1, item_code: "P-1", item_name: "Bread",
    unit_name: "pc", site_name: "Plant", quantity: 6, start_date: "2027-03-02", due_date: null, issue_warehouse_name: "Main",
    receipt_warehouse_name: "Main", version_code: "VER-1", planned_cost: null, planned_unit_cost: null, issued_value: 0, returned_value: 0,
    activity_value: 0, received_quantity: 0, received_value: 0, actual_cost: null, variance: null, variance_to_stock: null,
    components: [{ id: "c1", position: 10, item_code: "C-1", item_name: "Flour", unit_name: "kg", planned_quantity: 14, issued_quantity: 0,
      returned_quantity: 0, available: 100, backflush: false }],
    operations: [{ id: "op1", position: 10, name: "Bake", work_center_code: "OVEN", planned_minutes: 14, confirmed_minutes: 0, hourly_rate: 6000,
      yield_quantity: 0, scrap_quantity: 0, final: false }], confirmations: [], movements: [], events: [] };
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "context") return context;
    if (action === "list") return { tenant_id: "tenant", total: 1, rows: [order] };
    if (action === "create") return order;
    if (action === "release") { order = { ...order, status: "released", row_version: 2, planned_cost: 2100, planned_unit_cost: 350 }; return order; }
    if (action === "issue") {
      order = { ...order, issued_value: 500, components: order.components!.map(c => ({ ...c, issued_quantity: Number((data.lines as { quantity: string }[])[0].quantity) })) };
      return order;
    }
    return order;
  });
});
const open = async () => fireEvent.click(await screen.findByRole("link", { name: "OF-2027-0001" }));
const menu = async (name: string) => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Plus d'actions" }));
  await user.click(await screen.findByRole("menuitem", { name }));
};
const calls = (action: string) => backend.request.mock.calls.filter(c => c[1] === action).map(c => c[2] as Record<string, unknown>);

it("creates an order from an approved version and opens it in the side panel", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Nouvel ordre" }));
  expect(await screen.findByLabelText("Version de fabrication")).toHaveValue("v1");
  fireEvent.change(screen.getByLabelText("Quantité"), { target: { value: "6,5" } });
  fireEvent.click(screen.getByRole("button", { name: "Créer l'ordre" }));
  await waitFor(() => expect(calls("create")[0]).toMatchObject({ version_id: "v1", quantity: "6.5", issue_warehouse_id: "w1", receipt_warehouse_id: "w1",
    request_id: expect.any(String) }));
  expect(await screen.findByTestId("production-order-panel")).toBeInTheDocument();
});

it("finishes a simple order in two steps: release, then report production", async () => {
  show();
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Lancer" }));
  await waitFor(() => expect(calls("release")[0]).toMatchObject({ id: "o1", row_version: 1 }));
  fireEvent.click(await screen.findByRole("button", { name: "Déclarer la production" }));
  const panel = await screen.findByTestId("production-produce");
  expect(within(panel).getByLabelText("Quantité bonne")).toHaveValue("6");
  expect(within(panel).getByText("14 kg, disponible 100")).toBeInTheDocument();
  fireEvent.click(within(panel).getByRole("button", { name: "Enregistrer la production" }));
  await waitFor(() => expect(calls("finish")[0]).toMatchObject({ id: "o1", row_version: 2, yield_quantity: "6", scrap_quantity: "0", issue_remaining: true, receive: true,
    minutes: { op1: "14" } }));
});

it("blocks the report when a component is short, and frees it for a smaller quantity", async () => {
  order = { ...order, status: "released", components: order.components!.map(c => ({ ...c, available: 7, missing: 7 })) };
  show();
  await open();
  expect(await screen.findByTestId("production-order-missing")).toHaveTextContent("C-1 · Flour : il manque 7 kg");
  fireEvent.click(screen.getByRole("button", { name: "Déclarer la production" }));
  const panel = await screen.findByTestId("production-produce");
  const save = within(panel).getByRole("button", { name: "Enregistrer la production" });
  expect(save).toBeDisabled();
  expect(within(panel).getByRole("alert")).toHaveTextContent("Stock insuffisant pour C-1");
  fireEvent.change(within(panel).getByLabelText("Quantité bonne"), { target: { value: "3" } });
  expect(save).toBeEnabled();
});

it("issues everything left in one click", async () => {
  order = { ...order, status: "released", row_version: 2 };
  show();
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Tout sortir" }));
  await waitFor(() => expect(calls("issue")[0]).toMatchObject({ id: "o1", all: true }));
}, 15_000);

it("retries a lost issue with the same request key, then uses a new key for the next one", async () => {
  order = { ...order, status: "released", row_version: 2 };
  const base = backend.request.getMockImplementation()!;
  let lost = true;
  backend.request.mockImplementation(async (tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "issue") { if (lost) { lost = false; throw new Error("Connexion perdue"); } return order; }
    return base(tenant, action, data);
  });
  show();
  await open();
  await menu("Sortir des composants");
  const input = await screen.findByLabelText("Quantité à mouvementer pour C-1");
  expect(input).toHaveValue("14");
  fireEvent.change(input, { target: { value: "4" } });
  const submit = screen.getByRole("button", { name: "Sortir" });
  fireEvent.click(submit);
  // Le refus reste dans la fenêtre ouverte, avec la saisie.
  expect(await screen.findByRole("alert")).toHaveTextContent("Connexion perdue");
  expect(input).toHaveValue("4");
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
  await waitFor(() => expect(calls("issue")).toHaveLength(2));
  await waitFor(() => expect(screen.queryByLabelText("Quantité à mouvementer pour C-1")).not.toBeInTheDocument());
  await menu("Sortir des composants");
  fireEvent.change(await screen.findByLabelText("Quantité à mouvementer pour C-1"), { target: { value: "4" } });
  fireEvent.click(screen.getByRole("button", { name: "Sortir" }));
  await waitFor(() => expect(calls("issue")).toHaveLength(3));
  const [first, retry, next] = calls("issue").map(c => c.request_id);
  expect(calls("issue")[0]).toMatchObject({ lines: [{ component_id: "c1", quantity: "4" }] });
  expect(retry).toBe(first);
  expect(next).not.toBe(first);
}, 20_000);

it("shows the database refusal on the order, and asks a reason before cancelling", async () => {
  const base = backend.request.getMockImplementation()!;
  backend.request.mockImplementation(async (tenant: string, action: string, data: Record<string, unknown>) => {
    if (action === "release") throw new Error("Taux horaire manquant pour le poste OVEN");
    return base(tenant, action, data);
  });
  show();
  await open();
  fireEvent.click(await screen.findByRole("button", { name: "Lancer" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Taux horaire manquant pour le poste OVEN");
  expect(within(screen.getByRole("table", { name: "Ordres de fabrication" })).getByText("Créé")).toBeInTheDocument();
  await menu("Annuler l'ordre");
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Annuler l'ordre" })).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Motif"), { target: { value: "Commande annulée" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Annuler l'ordre" }));
  await waitFor(() => expect(calls("cancel")[0]).toMatchObject({ row_version: 1, reason: "Commande annulée" }));
}, 15_000);

it("lets the database filter the list, and announces a truncated one", async () => {
  const base = backend.request.getMockImplementation()!;
  backend.request.mockImplementation(async (tenant: string, action: string, data: Record<string, unknown>) =>
    action === "list" ? { tenant_id: "tenant", total: 900, rows: [order] } : base(tenant, action, data));
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Composants manquants" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "list", { missing: true }));
  expect(await screen.findByTestId("production-orders-truncated")).toBeInTheDocument();
});

it("names the components without average cost before the release, and those issued at zero", async () => {
  order.missing_costs = [{ item_code: "C-1", item_name: "Flour", kind: "planned" }];
  const first = show();
  await open();
  expect(await screen.findByText(/Coût moyen absent : C-1 · Flour/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Lancer" })).toBeEnabled();
  first.unmount();
  order = { ...order, status: "released", missing_costs: [{ item_code: "C-1", item_name: "Flour", kind: "issued" }] };
  show();
  await open();
  expect(await screen.findByText(/Sorti à un coût de 0 : C-1 · Flour/)).toBeInTheDocument();
  expect(screen.queryByText(/Coût moyen absent/)).not.toBeInTheDocument();
});

it("computes the minutes from the working hours, and sends both only when complete (V557)", async () => {
  order = { ...order, status: "released", row_version: 2 };
  show(); await open();
  await menu("Confirmer une opération");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.queryByLabelText("Début du travail")).toBeNull();
  fireEvent.click(dialog.getByLabelText(/Saisir les heures/));
  fireEvent.change(dialog.getByLabelText("Début du travail"), { target: { value: "2027-03-01T22:00" } });
  const send = dialog.getByRole("button", { name: "Confirmer" });
  expect(send).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("Fin du travail"), { target: { value: "2027-03-01T21:00" } });
  expect(dialog.getByRole("alert")).toHaveTextContent("La fin doit suivre le début.");
  fireEvent.change(dialog.getByLabelText("Fin du travail"), { target: { value: "2027-03-02T00:30" } });
  expect(dialog.getByLabelText("Minutes")).toHaveValue("150");
  fireEvent.change(dialog.getByLabelText("Minutes"), { target: { value: "120" } });
  fireEvent.click(send);
  await waitFor(() => expect(calls("confirm")[0]).toMatchObject({ minutes: "120", started_at: "2027-03-01T22:00", ended_at: "2027-03-02T00:30" }));
});

it("asks the working hours of every operation when the company requires them (V557)", async () => {
  order = { ...order, status: "released", row_version: 2 };
  const settings = context.settings;
  context.settings = { confirmation_times_required: true };
  try {
    show(); await open();
    fireEvent.click(await screen.findByRole("button", { name: "Déclarer la production" }));
    const dialog = within(await screen.findByRole("dialog"));
    const send = dialog.getByRole("button", { name: "Enregistrer la production" });
    expect(send).toBeDisabled();
    expect(dialog.getByLabelText(/Saisir les heures/)).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Début du travail"), { target: { value: "2027-03-01T08:00" } });
    fireEvent.change(dialog.getByLabelText("Fin du travail"), { target: { value: "2027-03-01T08:20" } });
    fireEvent.click(send);
    await waitFor(() => expect(calls("finish")[0]).toMatchObject({ minutes: { op1: "20" },
      times: { op1: { started_at: "2027-03-01T08:00", ended_at: "2027-03-01T08:20" } } }));
  } finally { context.settings = settings; }
});
