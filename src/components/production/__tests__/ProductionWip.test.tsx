import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionWip } from "../ProductionWip";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));

let posted = false;
function show(canPost = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionWip tenant="tenant" canPost={canPost} /></QueryClientProvider>);
}
beforeEach(() => {
  posted = false;
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string, data: { date?: string }) => {
    if (action === "wip_preview") return { tenant_id: "tenant", date: data.date, total: 1900, posted,
      rows: [{ order_id: "o1", number: "OF-2027-0001", item_code: "P-1", item_name: "Bread", issued: 500, returned: 100, activity: 1500, received: 0, value: 1900 }] };
    if (action === "wip_runs") return { tenant_id: "tenant", rows: [] };
    if (action === "wip_post") { posted = true; return { tenant_id: "tenant", total: 1900 }; }
    throw new Error(action);
  });
});
it("previews the work in progress of the chosen date and posts it once", async () => {
  show();
  fireEvent.change(screen.getByLabelText("Date de fin de période"), { target: { value: "2027-03-04" } });
  expect(await screen.findByText("OF-2027-0001")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Comptabiliser l'en-cours" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "wip_post", expect.objectContaining({ date: "2027-03-04", request_id: expect.any(String) })));
  await waitFor(() => expect(screen.getByRole("button", { name: "Comptabiliser l'en-cours" })).toBeDisabled());
});
it("hides posting without the close right", async () => {
  show(false);
  expect(await screen.findByText("OF-2027-0001")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Comptabiliser l'en-cours" })).not.toBeInTheDocument();
});
