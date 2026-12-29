import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionRoutings } from "../ProductionRoutings";
import type { ProductionRouting, ProductionRoutingContext } from "@/lib/production";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionRoutingRequest: backend.request }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "author" } }), useOptionalAuth: () => ({ user: { id: "author" } }) }));
const source = { id: "bom", code: "BOM-000001", revision: 2, row_version: 4, site_id: "site", site_name: "Factory",
  item_id: "item", item_name: "Product", unit_id: "unit", unit_name: "Unit", base_quantity: "3", valid_from: "2027-01-01", valid_until: null };
const workCenter = { id: "wc", code: "WC-1", name: "Assembly", version: 3, active: true, hours_per_day: "8", headcount: 1,
  calendar_id: null, calendar_name: null, calendar_version: null, calendar_active: null };
const binding = { id: "binding", tenant_id: "tenant", site_id: "site", work_center_id: "wc", site_code: "S1", site_name: "Factory",
  active: true, row_version: 5, source_snapshot: workCenter, current_source: workCenter, source_changed: false, usable: true, availability: "UNKNOWN" as const };
function context(): ProductionRoutingContext { return { tenant_id: "tenant", can_manage: true, sources: [source], bindings: [binding] }; }
function document(): ProductionRouting {
  return { id: "routing", tenant_id: "tenant", code: "RTG-000001", revision: 1, row_version: 2, state: "draft", name: "Routing", item_id: "item", site_id: "site",
    source_bom_id: "bom", source_bom_snapshot: source, base_quantity: "3", item_name: "Product", item_code: "P", site_name: "Factory", unit_name: "Unit",
    operations: [{ id: "op", position: 10, name: "Prepare", binding_id: "binding", binding_version: 5, setup_minutes: "10", run_minutes: "1", resource_snapshot: workCenter, resource_valid: true, resource_current: binding }] };
}
function show(mode: "prepare" | "report" | "history" = "prepare") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return { ...render(<QueryClientProvider client={client}><MemoryRouter><ProductionRoutings tenant="tenant" mode={mode} /></MemoryRouter></QueryClientProvider>), client };
}
it("creates a fresh draft from the selected approved revision and compatible BOM", async () => {
  const template = { ...document(), state: "approved", is_latest: true };
  const target = { ...source, id: "target", code: "BOM-2", row_version: 7, base_quantity: "3.00" };
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return { ...context(), sources: [source, target, { ...target, id: "incompatible", code: "BOM-X", base_quantity: "30" }] };
    if (action === "list") return { rows: [template] };
    return template;
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Utiliser comme modèle" }));
  const selector = screen.getByRole("combobox", { name: "Nomenclature du nouveau brouillon" });
  expect(selector).toHaveValue("bom:4");
  expect(screen.queryByRole("option", { name: /BOM-X/ })).not.toBeInTheDocument();
  fireEvent.change(selector, { target: { value: "target:7" } });
  fireEvent.click(screen.getByRole("button", { name: "Créer la gamme en brouillon" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "create_from_template", {
    template_id: template.id, template_version: template.row_version, source_bom_id: "target", source_bom_version: 7, request_id: expect.any(String)
  }));
});
it("previews inherited work-center times and sends only the chosen source to the saved draft", async () => {
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return context();
    if (action === "list") return { rows: [document()] };
    if (action === "operation_options") return { rows: [{ id: "op-source", code: "RTG-2", revision: 3, row_version: 7,
      position: 20, name: "Finish", post: "WC-1", setup_minutes: "2", run_minutes: "0.000000001" }] };
    return document();
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Reprendre une opération approuvée" }));
  fireEvent.change(await screen.findByRole("combobox", { name: "Opération source" }), { target: { value: "op-source" } });
  expect(screen.getByText(/WC-1 · préparation 2 min · exécution 0.000000001 min/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Ajouter au brouillon" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "reuse_operation", {
    id: "routing", row_version: 2, source_operation_id: "op-source", source_routing_version: 7, request_id: expect.any(String)
  }));
});
beforeEach(() => {
  backend.request.mockReset(); backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return context();
    if (action === "list") return { tenant_id: "tenant", rows: [document()] };
    if (action === "read") return document();
    if (action === "calculate") return { tenant_id: "tenant", routing_id: "routing", row_version: 2, quantity: "3", unit: "minute", availability: "UNKNOWN",
      operations: [{ position: 10, name: "Prepare", minutes: { numerator: "11", denominator: "1" } }], total_minutes: { numerator: "11", denominator: "1" } };
    return document();
  });
});
it("inherits the source header and sends exact operation times without manual numbering", async () => {
  show(); fireEvent.click(await screen.findByRole("button", { name: "Nouvelle gamme" }));
  fireEvent.change(screen.getByLabelText("Nomenclature source approuvée"), { target: { value: "bom" } });
  expect(screen.getByText(/Valeurs héritées : Product · Factory · base 3 Unit/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Description de l’opération"), { target: { value: "Assemble" } });
  fireEvent.change(screen.getByLabelText("Poste de production validé"), { target: { value: "binding" } });
  fireEvent.change(screen.getByLabelText("Exécution pour la quantité de base (minutes)"), { target: { value: "0,000000001" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "create", expect.objectContaining({ source_bom_id: "bom", source_bom_version: 4,
    operations: [{ name: "Assemble", binding_id: "binding", binding_version: 5, setup_minutes: "0", run_minutes: "0.000000001" }] })));
});
it("blocks calculation on unsaved changes and discards the previous result", async () => {
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Calculer les temps" }));
  await screen.findByRole("region", { name: "Temps total théorique" });
  fireEvent.change(screen.getByLabelText("Nom de la gamme"), { target: { value: "Dirty" } });
  expect(screen.queryByRole("region", { name: "Temps total théorique" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Calculer les temps" })).toBeDisabled();
});
it("checks calculation provenance before displaying a result", async () => {
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return context(); if (action === "list") return { tenant_id: "tenant", rows: [document()] };
    if (action === "read") return document(); return { tenant_id: "tenant", routing_id: "different", row_version: 2 };
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Calculer les temps" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("region", { name: "Temps total théorique" })).not.toBeInTheDocument();
});
it("requires explicit acceptance after a resource binding was revalidated", async () => {
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return { ...context(), bindings: [{ ...binding, row_version: 6 }] };
    if (action === "list") return { tenant_id: "tenant", rows: [document()] }; return document();
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  const accept = await screen.findByRole("button", { name: "Accepter la version actuelle du poste" });
  expect(screen.getByRole("button", { name: "Enregistrer le brouillon" })).toBeDisabled();
  fireEvent.click(accept);
  expect(screen.getByRole("button", { name: "Enregistrer le brouillon" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Calculer les temps" })).toBeDisabled();
});
it("allows readers to estimate saved routings without editing or creating", async () => {
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return { ...context(), can_manage: false }; if (action === "list") return { tenant_id: "tenant", rows: [document()] }; return document();
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  expect(await screen.findByLabelText("Nom de la gamme")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Enregistrer le brouillon" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Calculer les temps" })).toBeEnabled();
});

it("keeps Reports read-only for a preparer and uses the same saved routing calculation", async () => {
  show("report"); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  expect(await screen.findByLabelText("Nom de la gamme")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Enregistrer le brouillon" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Calculer les temps" }));
  await screen.findByRole("region", { name: "Temps total théorique" });
  expect(backend.request.mock.calls.every(call => ["context", "list", "read", "calculate"].includes(call[1]))).toBe(true);
});

it("keeps Control focused on provenance and events without editing or calculation", async () => {
  show("history"); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  expect(await screen.findByLabelText("Nom de la gamme")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Calculer les temps" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Enregistrer le brouillon" })).not.toBeInTheDocument();
});

it("preserves an unbounded recorded source period after the current BOM period changes", async () => {
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return { ...context(), sources: [{ ...source, valid_until: "2029-01-01" }] };
    if (action === "list") return { tenant_id: "tenant", rows: [document()] }; return document();
  });
  show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  expect(await screen.findByText(/Période de la source.*Sans fin/)).toBeInTheDocument();
  expect(screen.queryByText(/01\/01\/2029/)).not.toBeInTheDocument();
});

it("discards a late calculation when a background refresh invalidates its Maintenance source", async () => {
  let sourceChanged = false;
  let finish!: (value: unknown) => void;
  backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return sourceChanged ? { ...context(), bindings: [{ ...binding, usable: false, source_changed: true }] } : context();
    if (action === "list") return { tenant_id: "tenant", rows: [document()] };
    if (action === "read") return document();
    if (action === "calculate") return new Promise(resolve => { finish = resolve; });
  });
  const { client } = show(); fireEvent.click(await screen.findByRole("button", { name: /RTG-000001/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Calculer les temps" }));
  await waitFor(() => expect(finish).toBeTypeOf("function"));
  sourceChanged = true;
  await act(async () => { await client.invalidateQueries({ queryKey: ["production", "tenant"] }); });
  await act(async () => { finish({ tenant_id: "tenant", routing_id: "routing", row_version: 2, quantity: "3", unit: "minute", availability: "UNKNOWN",
    operations: [], total_minutes: { numerator: "11", denominator: "1" } }); });
  expect(screen.queryByRole("region", { name: "Temps total théorique" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Calculer les temps" })).toBeDisabled();
});
