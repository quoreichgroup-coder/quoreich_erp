import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionVersions } from "../ProductionVersions";
import { productionKeys } from "@/api/production";
import type { ProductionVersion, ProductionVersionContext } from "@/lib/production";

const backend = vi.hoisted(() => ({ request: vi.fn(), userId: "author" }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionVersionRequest: backend.request }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: backend.userId } }) }));
const bomSource = { id: "bom", code: "BOM-1", revision: 2, row_version: 4, item_id: "product", site_id: "site", unit_id: "unit",
  item_name: "Product", site_name: "Factory", unit_name: "Unit", base_quantity: "3", valid_from: "2027-01-01", valid_until: "2030-01-01" };
const routingSource = { ...bomSource, id: "routing", code: "RTG-1", name: "Assembly", revision: 1, row_version: 3, base_quantity: "1", valid_from: "2027-02-01", valid_until: "2029-01-01" };
function context(): ProductionVersionContext { return { tenant_id: "tenant", can_manage: true, can_approve: true, boms: [bomSource], routings: [routingSource] }; }
function document(overrides: Partial<ProductionVersion> = {}): ProductionVersion {
  return { tenant_id: "tenant", id: "version", code: "VER-000001", name: "Version", row_version: 2, state: "submitted", active: true,
    bom_id: "bom", routing_id: "routing", item_id: "product", item_code: "P", item_name: "Product", site_id: "site", site_name: "Factory", unit_name: "Unit",
    bom: bomSource, routing: routingSource, source_snapshot: {
      bom: { ...bomSource, tenant_id: "tenant", state: "approved", lines: [] },
      routing: { ...routingSource, tenant_id: "tenant", state: "approved", item_code: "P", item_name: "Product", site_name: "Factory", unit_name: "Unit",
        source_bom_id: "bom", source_bom_snapshot: bomSource, operations: [] }
    }, valid_from: "2027-02-01", valid_until: "2029-01-01", lot_min: null, lot_max: null,
    created_by: "author", updated_by: "author", submitted_by: "author", check: { consistent: true, selectable: false, reasons: [] }, events: [], ...overrides };
}
function show(mode: "prepare" | "review" | "history" | "report" = "prepare") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return { ...render(<QueryClientProvider client={client}><ProductionVersions tenant="tenant" mode={mode} /></QueryClientProvider>), client };
}
beforeEach(() => {
  backend.userId = "author"; backend.request.mockReset(); backend.request.mockImplementation(async (_tenant, action) => {
    if (action === "context") return context();
    if (action === "list") return { tenant_id: "tenant", rows: [document()] };
    return document();
  });
});
it("inherits compatible sources, their common period and exact lot strings without manual codes", async () => {
  show(); fireEvent.click(await screen.findByRole("button", { name: "Nouvelle version productive" }));
  fireEvent.change(screen.getByLabelText("Nomenclature approuvÃ©e"), { target: { value: "bom" } });
  expect(screen.getByLabelText("Gamme approuvÃ©e")).toHaveValue("routing");
  expect(screen.getByLabelText("Valide Ã  partir du")).toHaveValue("2027-02-01");
  expect(screen.getByLabelText("Valide jusquâ€™au (exclu, facultatif)")).toHaveValue("2029-01-01");
  fireEvent.change(screen.getByLabelText("Lot maximum (facultatif)"), { target: { value: "9007199254740993,123456789" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer le brouillon" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "create", expect.objectContaining({
    bom_id: "bom", bom_version: 4, routing_id: "routing", routing_version: 3,
    valid_from: "2027-02-01", valid_until: "2029-01-01", lot_min: null, lot_max: "9007199254740993.123456789"
  })));
});
it("requires explicit confirmation if a selected source changes in the background", async () => {
  const { client } = show(); fireEvent.click(await screen.findByRole("button", { name: "Nouvelle version productive" }));
  fireEvent.change(screen.getByLabelText("Nomenclature approuvÃ©e"), { target: { value: "bom" } });
  expect(screen.getByLabelText("Gamme approuvÃ©e")).toHaveValue("routing");
  act(() => client.setQueryData([...productionKeys.scope("tenant"), "versions", "context"], { ...context(), boms: [{ ...bomSource, row_version: 5 }] }));
  expect(await screen.findByRole("button", { name: "Enregistrer le brouillon" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Confirmer les sources affichÃ©es" }));
  expect(screen.getByRole("button", { name: "Enregistrer le brouillon" })).toBeEnabled();
});
it("blocks review while draft edits are unsaved", async () => {
  backend.request.mockImplementation(async (_tenant, action) => action === "context" ? context()
    : action === "list" ? { tenant_id: "tenant", rows: [document({ state: "draft" })] } : document({ state: "draft" }));
  show(); fireEvent.click(await screen.findByRole("button", { name: /VER-000001 Â· Version/ }));
  fireEvent.change(await screen.findByLabelText("Nom (proposÃ© par les sources)"), { target: { value: "Changed" } });
  expect(screen.getByRole("button", { name: "Validation" })).toBeDisabled();
});
it("defaults review to submitted versions and prevents contributors from approving", async () => {
  show("review");
  expect(await screen.findByRole("combobox", { name: "Statut" })).toHaveValue("submitted");
  fireEvent.click(screen.getByRole("button", { name: "Validation" }));
  expect(await screen.findByRole("button", { name: "Approuver" })).toBeDisabled();
});
it("sends a versioned independent decision and restores focus when the dialog closes", async () => {
  backend.userId = "reviewer"; show("review");
  const trigger = await screen.findByRole("button", { name: "Validation" }); trigger.focus(); fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole("button", { name: "Fermer" }));
  await waitFor(() => expect(trigger).toHaveFocus());
  fireEvent.click(trigger); fireEvent.click(await screen.findByRole("button", { name: "Approuver" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "approve", expect.objectContaining({ id: "version", row_version: 2 })));
  await waitFor(() => expect(trigger).toHaveFocus());
});
it("keeps control and reporting read-only even for a preparer", async () => {
  show("history"); fireEvent.click(await screen.findByRole("button", { name: /VER-000001 Â· Version/ }));
  await screen.findByText("BOM-1 Â· RÃ©vision 2 + RTG-1 Â· RÃ©vision 1");
  expect(screen.queryByRole("button", { name: "Enregistrer le brouillon" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Validation" })).not.toBeInTheDocument();
  expect(backend.request.mock.calls.every(call => ["context", "list", "read"].includes(call[1]))).toBe(true);
});
it("shows the decision period, exact lots and both captured and current BOM periods before approval", async () => {
  const v = document({ lot_min: "0.000000001", lot_max: "9007199254740993.123456789", bom: { ...bomSource, row_version: 5, valid_until: "2029-06-15" } });
  backend.userId = "reviewer";
  backend.request.mockImplementation(async (_tenant, action) => action === "context" ? context() : action === "list" ? { rows: [v] } : v);
  show("review"); fireEvent.click(await screen.findByRole("button", { name: "Validation" }));
  expect(await screen.findByText(/ValiditÃ© de la version Â· 01\/02\/2027 â†’ 01\/01\/2029/)).toBeInTheDocument();
  expect(screen.getByText(/0\.000000001 â†’ 9007199254740993\.123456789/)).toBeInTheDocument();
  fireEvent.click(screen.getByText("DÃ©tail des sources enregistrÃ©es"));
  expect(screen.getByText(/Ã€ lâ€™enregistrement Â· v4 .*01\/01\/2030/)).toBeVisible();
  expect(screen.getByText(/Source actuelle Â· v5 .*15\/06\/2029/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Approuver" })).toBeEnabled();
  expect(backend.request.mock.calls.every(call => ["context", "list", "read"].includes(call[1]))).toBe(true);
});
it("exposes query failures with one request and explicit recovery", async () => {
  backend.request.mockRejectedValue(new Error("Unavailable")); show();
  await screen.findByRole("alert");
  expect(backend.request.mock.calls.filter(call => call[1] === "context")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "RÃ©essayer" })).toBeEnabled();
});
it("shows the exact operation fraction and discards it when nested materials concern another lot", async () => {
  const v = document({ state: "approved", check: { consistent: true, selectable: true, reasons: [] } });
  const source = { ...v.source_snapshot.routing, base_quantity: "3", operations: [
    { position: 10, name: "Assemblage", setup_minutes: "10", run_minutes: "2", resource_snapshot: { code: "AS-01", name: "Poste A" } }
  ] };
  const report = { version: { ...v, source_snapshot: { ...v.source_snapshot, routing: source } }, quantity: "1", date: v.valid_from,
    times: { tenant_id: "tenant", routing_id: v.routing_id, row_version: v.routing.row_version, quantity: "1.0",
      operations: [{ position: 10, name: "Assemblage", minutes: { numerator: "32", denominator: "3" } }], total_minutes: { numerator: "32", denominator: "3" } },
    requirements: { tenant_id: "tenant", bom_id: v.bom_id, row_version: v.bom.row_version, date: v.valid_from, quantity: "1",
      totals: [{ item_id: "c", unit_id: "unit", item_code: "C", item_name: "Component", numerator: "1", denominator: "1", unit_name: "Unit" }],
      path_codes: { product: "P", sub: "S", c: "C" }, contributions: [
        { item_id: "c", unit_id: "unit", path: ["product","c"], numerator: "1", denominator: "3" },
        { item_id: "c", unit_id: "unit", path: ["product","sub","c"], numerator: "2", denominator: "3" }
      ] } };
  backend.request.mockImplementation(async (_tenant, action) => action === "context" ? context()
    : action === "list" ? { rows: [v] } : action === "calculate" ? report : v);
  show("report"); fireEvent.click(await screen.findByRole("button", { name: /VER-000001 Â· Version/ }));
  await screen.findByRole("heading", { name: "VER-000001 Â· Version" });
  fireEvent.change(screen.getByLabelText("QuantitÃ©"), { target: { value: "1" } });
  const calculate = screen.getByRole("button", { name: "Calculer les composants et les temps" });
  fireEvent.click(calculate); fireEvent.click(await screen.findByText("Temps par opÃ©ration"));
  expect(screen.getByText("AS-01 Â· Poste A")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "C Â· 2 chemins" }));
  expect(screen.getByText("P â†’ C Â· 1 / 3 Unit")).toBeVisible();
  expect(screen.getByText("P â†’ S â†’ C Â· 2 / 3 Unit")).toBeVisible();
  expect(screen.getByText("PrÃ©paration 10 min + exÃ©cution 2 min Ã— (1 Unit / 3 Unit) = 32 / 3 min")).toBeVisible();
  report.requirements.quantity = "10";
  fireEvent.click(calculate);
  await screen.findByRole("alert");
  expect(screen.queryByText("Temps par opÃ©ration")).not.toBeInTheDocument();
});
it("refuses a calculation response from a different version", async () => {
  const approved = document({ state: "approved", check: { consistent: true, selectable: true, reasons: [] } });
  backend.request.mockImplementation(async (_tenant, action) => action === "context" ? context() : action === "list" ? { tenant_id: "tenant", rows: [approved] }
    : action === "calculate" ? { version: { ...approved, id: "other" }, date: "2027-02-01", quantity: "1" } : approved);
  show("report"); fireEvent.click(await screen.findByRole("button", { name: /VER-000001 Â· Version/ }));
  await screen.findByRole("heading", { name: "VER-000001 Â· Version" });
  fireEvent.change(await screen.findByLabelText("QuantitÃ©"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Calculer les composants et les temps" }));
  await screen.findByRole("alert"); expect(screen.queryByText("Composants nÃ©cessaires")).not.toBeInTheDocument();
});

it("keeps all applicable choices and carries the exact demand into the selected calculation", async () => {
  const first = document({ state: "approved", check: { selectable: true, consistent: true, reasons: [] },
    lot_max: "9007199254740993.000000001" });
  const second = { ...first, id: "alternative", code: "VER-000002", lot_min: first.lot_max, lot_max: null };
  backend.request.mockImplementation(async (_tenant, action, data) => {
    if (action === "context") return context();
    if (action === "list") return { rows: [first, second, document({ id: "draft", code: "VER-000003", state: "draft" })] };
    if (action === "read") return second;
    throw new Error("Unexpected request " + action + JSON.stringify(data));
  });
  show("report");
  const date = await screen.findByLabelText("Date du besoin");
  fireEvent.change(date, { target: { value: first.valid_until } });
  expect(screen.queryByRole("button", { name: /VER-000/ })).not.toBeInTheDocument();
  fireEvent.change(date, { target: { value: "2028-01-15" } });
  const quantity = screen.getByLabelText("QuantitÃ©");
  fireEvent.change(quantity, { target: { value: "9007199254740993,000000002" } });
  expect(screen.queryByRole("button", { name: /VER-000001/ })).not.toBeInTheDocument();
  fireEvent.change(quantity, { target: { value: "9007199254740993,000000001" } });
  expect(screen.getAllByRole("button", { name: /VER-000/ })).toHaveLength(2);
  fireEvent.click(screen.getByRole("button", { name: /VER-000002/ }));
  await screen.findByRole("button", { name: "Calculer les composants et les temps" });
  expect(screen.getByLabelText("Date du besoin")).toHaveValue("2028-01-15");
  expect(screen.getByLabelText("QuantitÃ©")).toHaveValue("9007199254740993,000000001");
});

it("narrows products by site and preserves compatible demand filters when returning to the list", async () => {
  const first = document({ state: "approved", check: { consistent: true, selectable: true, reasons: [] } });
  const otherSite = { ...first, site_id: "second", site_name: "Factory 2", id: "v2", code: "VER-000002" };
  const otherProduct = { ...otherSite, item_id: "q", item_code: "Q", item_name: "Product", id: "v3", code: "VER-000003" };
  const draft = document({ id: "draft", site_id: "draft-site", site_name: "Draft site" });
  backend.request.mockImplementation(async (_tenant, action) => action === "context" ? context()
    : action === "list" ? { rows: [first, otherSite, otherProduct, draft] } : otherSite);
  show("report");
  const site = await screen.findByRole("combobox", { name: "Site" });
  const product = screen.getByRole("combobox", { name: "Produit" });
  expect(screen.queryByRole("option", { name: "Draft site" })).not.toBeInTheDocument();
  expect(screen.getAllByRole("option", { name: "P Â· Product" })).toHaveLength(1);
  fireEvent.change(product, { target: { value: "q" } });
  expect(screen.getAllByRole("button", { name: /VER-/ })).toHaveLength(1);
  fireEvent.change(site, { target: { value: "site" } });
  expect(product).toHaveValue("");
  expect(screen.queryByRole("option", { name: "Q Â· Product" })).not.toBeInTheDocument();
  fireEvent.change(product, { target: { value: "product" } });
  fireEvent.change(site, { target: { value: "second" } });
  expect(product).toHaveValue("product");
  expect(screen.getAllByRole("button", { name: /VER-/ })).toHaveLength(1);
  expect(screen.getByText("BOM-1 Â· RÃ©vision 2 + RTG-1 Â· RÃ©vision 1")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /VER-000002/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Retour Ã  la liste" }));
  expect(screen.getByRole("combobox", { name: "Site" })).toHaveValue("second");
  expect(screen.getByRole("combobox", { name: "Produit" })).toHaveValue("product");
});
