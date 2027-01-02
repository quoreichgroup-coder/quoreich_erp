import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionWip } from "../ProductionWip";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));

let posted = false;
let monthOver = true;
let anomalies: Record<string, unknown>[] = [];
let runs: Record<string, unknown>[] = [];
function show(canPost = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionWip tenant="tenant" canPost={canPost} /></QueryClientProvider>);
}
beforeEach(() => {
  posted = false; monthOver = true; runs = []; anomalies = [];
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string, data: { date?: string }) => {
    if (action === "wip_preview") return { tenant_id: "tenant", date: data.date, total: 1900, posted, month_over: monthOver, anomalies,
      rows: [{ order_id: "o1", number: "OF-2027-0001", item_code: "P-1", item_name: "Bread", issued: 500, returned: 100, activity: 1500, received: 0, value: 1900 }] };
    if (action === "wip_runs") return { tenant_id: "tenant", rows: runs };
    if (action === "wip_cancel") { runs = runs.map(r => ({ ...r, stale: false, cancelled_at: "2026-06-02", cancel_reason: "Sortie oubliée", cancelled_by_name: "Awa" })); return {}; }
    if (action === "wip_post") { posted = true; return { tenant_id: "tenant", total: 1900 }; }
    throw new Error(action);
  });
});
it("previews the work in progress of the chosen date and posts it once", async () => {
  show();
  fireEvent.change(screen.getByLabelText("Mois"), { target: { value: "2028-02" } });
  expect(await screen.findByText("OF-2027-0001")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Comptabiliser l'en-cours" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "wip_post", expect.objectContaining({ date: "2028-02-29", request_id: expect.any(String) })));
  await waitFor(() => expect(screen.getByRole("button", { name: "Comptabiliser l'en-cours" })).toBeDisabled());
});
it("lists the orders received for more than their costs, apart from the work in progress", async () => {
  anomalies = [{ order_id: "o2", number: "OF-2027-0002", item_code: "P-2", item_name: "Cake", issued: 0, returned: 0, activity: 0, received: 4322, value: -4322 }];
  show();
  expect(await screen.findByText("1 ordre entré en stock pour plus que ses coûts")).toBeInTheDocument();
  expect(screen.getByText(/^OF-2027-0002 · P-2 · Cake : -4.322$/)).toBeInTheDocument();
});
it("shows a preview only while the month is not over", async () => {
  monthOver = false;
  show();
  expect(await screen.findByText("Mois non terminé : aperçu seulement.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Comptabiliser l'en-cours" })).toBeDisabled();
});
it("flags a stale run and cancels it with a reason", async () => {
  runs = [{ id: "r1", wip_date: "2026-05-31", total: 2000, orders: 1, entry_piece: "OD-1", reversal_piece: "OD-2", actor_name: "Awa", stale: true, cancelled_at: null }];
  show();
  expect(await screen.findByText("À refaire : des faits ont changé")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Annuler l'en-cours du 2026-05-31" }));
  const confirm = screen.getByRole("button", { name: "Annuler l'en-cours" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motif de l'annulation"), { target: { value: "Sortie oubliée" } });
  fireEvent.click(confirm);
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "wip_cancel", expect.objectContaining({ id: "r1", reason: "Sortie oubliée" })));
  expect(await screen.findByText("Annulé par Awa · Sortie oubliée")).toBeInTheDocument();
});
it("hides posting without the close right", async () => {
  show(false);
  expect(await screen.findByText("OF-2027-0001")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Comptabiliser l'en-cours" })).not.toBeInTheDocument();
});
