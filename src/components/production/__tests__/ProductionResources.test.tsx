import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionResources } from "../ProductionResources";
import type { ProductionResourceContext, ProductionWorkCenterSource } from "@/lib/production";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionResourceRequest: backend.request }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: ["production.read"] } }) }));
const source: ProductionWorkCenterSource = { id: "wc", code: "WC-1", name: "Assembly", version: 3, active: true,
  hours_per_day: "7.5", headcount: 2, calendar_id: "cal", calendar_version: 4, calendar_name: "Weekdays", calendar_active: true };
function context(): ProductionResourceContext {
  return { tenant_id: "tenant", can_manage: true, maintenance_active: true, work_centers: [source], bindings: [],
    sites: [{ id: "site", tenant_id: "tenant", code: "SITE-1", name: "Factory", active: true, timezone: "UTC" }] };
}
function show(readOnly = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ProductionResources tenant="tenant" readOnly={readOnly} /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  backend.request.mockReset(); backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return context();
    return { tenant_id: "tenant" };
  });
});
it("shows inherited source values and sends explicit source and calendar versions", async () => {
  show();
  fireEvent.change(await screen.findByLabelText("Poste Maintenance"), { target: { value: "wc" } });
  fireEvent.change(screen.getByLabelText("Site"), { target: { value: "site" } });
  expect(screen.getByText(/7,5 heures par jour · 2 personne/)).toBeInTheDocument();
  expect(screen.getByText(/Weekdays · version 4/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rattacher le poste" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "bind", expect.objectContaining({
    site_id: "site", work_center_id: "wc", source_version: 3, calendar_version: 4, row_version: 0, request_id: expect.any(String),
  })));
});
it("retains an idempotency key on a refused request and allows explicit recovery", async () => {
  backend.request.mockImplementation(async (_tenant, action) => { if (action === "context") return context(); throw new Error("Source modifiée"); });
  show();
  fireEvent.change(await screen.findByLabelText("Poste Maintenance"), { target: { value: "wc" } });
  fireEvent.change(screen.getByLabelText("Site"), { target: { value: "site" } });
  fireEvent.click(screen.getByRole("button", { name: "Rattacher le poste" }));
  await screen.findByText("Source modifiée");
  fireEvent.click(screen.getByRole("button", { name: "Rattacher le poste" }));
  await waitFor(() => expect(backend.request.mock.calls.filter(call => call[1] === "bind")).toHaveLength(2));
  const calls = backend.request.mock.calls.filter(call => call[1] === "bind");
  expect(calls[0][2].request_id).toBe(calls[1][2].request_id);
});
it("keeps a reader out of binding actions and Maintenance administration", async () => {
  backend.request.mockResolvedValue({ ...context(), can_manage: false, work_centers: [] });
  show(); await screen.findByText("Aucun poste Maintenance rattaché à un site de production.");
  expect(screen.queryByRole("button", { name: "Rattacher le poste" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Ouvrir les postes Maintenance" })).not.toBeInTheDocument();
});
it("requires Maintenance activation and never describes missing calendars as available capacity", async () => {
  backend.request.mockResolvedValue({ ...context(), maintenance_active: false, work_centers: [{ ...source, calendar_id: null, calendar_name: null, calendar_version: null, calendar_active: null }] });
  show(); await screen.findByRole("alert");
  expect(screen.getByLabelText("Poste Maintenance")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Rattacher le poste" })).toBeDisabled();
});

it("does not offer binding mutations in Control even to a resource manager", async () => {
  show(true); await screen.findByText("Aucun poste Maintenance rattaché à un site de production.");
  expect(screen.queryByRole("combobox", { name: "Poste Maintenance" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Rattacher le poste" })).not.toBeInTheDocument();
  expect(backend.request.mock.calls.every(call => call[1] === "context")).toBe(true);
});
