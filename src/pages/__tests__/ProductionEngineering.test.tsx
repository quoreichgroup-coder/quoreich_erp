import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import ProductionEngineering, { type ProductionView } from "../ProductionEngineering";
import { bom, context } from "@/components/production/__tests__/fixtures";

const backend = vi.hoisted(() => ({ request: vi.fn(), structure: vi.fn(), resources: vi.fn(), routings: vi.fn(), forecasts: vi.fn() }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant", isError: false }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "author" } }), useOptionalAuth: () => ({ user: { id: "author" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: ["admin"], permissions: [] }, isSuccess: true }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(),
  productionBomRequest: backend.request, productionStructureRequest: backend.structure,
  productionResourceRequest: backend.resources, productionRoutingRequest: backend.routings, productionForecastRequest: backend.forecasts }));

beforeEach(() => {
  localStorage.clear(); backend.request.mockReset(); backend.structure.mockReset();
  backend.resources.mockReset(); backend.routings.mockReset();
  backend.forecasts.mockReset().mockResolvedValue({ rows: [] });
  backend.resources.mockResolvedValue({ tenant_id: "tenant", can_manage: true, maintenance_active: true, sites: [], bindings: [], work_centers: [] });
  backend.routings.mockImplementation(async (_tenant, action) => action === "list" ? { tenant_id: "tenant", rows: [] }
    : { tenant_id: "tenant", can_manage: true, sources: [], bindings: [] });
  backend.structure.mockResolvedValue({ tenant_id: "tenant", rows: [] });
  backend.request.mockImplementation(async (_tenant: string, action: string, data: { id?: string } = {}) => {
    if (action === "context") return context();
    if (action === "list") return { tenant_id: "tenant", rows: [
      bom({ id: "draft", code: "BOM-DRAFT" }), bom({ id: "submitted", code: "BOM-SUBMITTED", state: "submitted" }),
      bom({ id: "approved", code: "BOM-APPROVED", state: "approved" }),
    ] };
    if (action === "read") return bom({ id: data.id ?? "draft" });
    throw new Error("Unexpected mutation: " + action);
  });
});

it("opens routing reports through a standard URL tab without loading or mutating BOMs", async () => {
  show("reporting", "/production/reporting?tab=routing-times&retained=period");
  await screen.findByRole("region", { name: "Temps des gammes" });
  expect(screen.getByRole("tab", { name: "Temps des gammes" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("button", { name: "Nouvelle gamme" })).not.toBeInTheDocument();
  expect(backend.request).not.toHaveBeenCalled();
  expect(screen.getByLabelText("Adresse")).toHaveTextContent("retained=period");
});

it("opens resource history in Control without offering administrative binding actions", async () => {
  show("control", "/production/control?tab=resource-history");
  await screen.findByRole("region", { name: "Historique des postes" });
  expect(screen.getByRole("tab", { name: "Historique des postes" })).toHaveAttribute("aria-selected", "true");
  expect(screen.queryByRole("combobox", { name: "Poste Maintenance" })).not.toBeInTheDocument();
  expect(backend.request).not.toHaveBeenCalled();
  expect(backend.resources.mock.calls.every(call => call[1] === "context")).toBe(true);
});

function Location() { return <output aria-label="Adresse">{useLocation().search}</output>; }

it("opens the forecast preview from the planning tabs and reads the company catalog", async () => {
  show("transactions", "/production/transactions?tab=forecast-preview");
  expect(await screen.findByLabelText("Fichier de prévisions")).toHaveAttribute("type", "file");
  expect(screen.getByRole("tab", { name: "Prévisions de production" })).toHaveAttribute("aria-selected", "true");
  expect(backend.request.mock.calls.map(call => call[1])).toEqual(["context"]);
});
it("saves a checked forecast and reopens its exact sources after remounting", async () => {
  const doc = { id: "saved", version: 1, filename: "march.csv", demands: [{ site: "SITE", product: "P", date: "2027-03-01",
    quantity: "3.25", unit: "pièce", sources: [{ ref: "SRC-1", quantity: "3.25" }] }] };
  let exists = false;
  backend.forecasts.mockImplementation(async (_tenant, action) => {
    if (action === "list") return { rows: exists ? [doc] : [] };
    if (action === "save") exists = true;
    return doc;
  });
  const path = "/production/transactions?tab=forecast-preview";
  const view = show("transactions", path);
  const csv = "source_ref;site_code;item_code;need_date;quantity\nSRC-1;SITE;P;2027-03-01;3,25";
  const file = new File([csv], doc.filename, { type: "text/csv" });
  Object.defineProperty(file, "text", { value: async () => csv });
  await userEvent.upload(await screen.findByLabelText("Fichier de prévisions"), file);
  await userEvent.click(await screen.findByRole("button", { name: "Enregistrer une version" }));
  expect(await screen.findByRole("heading", { name: "Version 1 · march.csv" })).toBeVisible();
  expect(backend.forecasts).toHaveBeenCalledWith("tenant", "save", { filename: doc.filename, request_id: expect.any(String),
    lines: [{ ref: "SRC-1", date: "2027-03-01", quantity: "3.25", site: "SITE", site_id: "site", product: "P", item_id: "product", unit_id: "unit" }] });
  view.unmount(); show("transactions", path);
  await userEvent.click(await screen.findByRole("button", { name: "Version 1 · march.csv" }));
  expect(await screen.findByRole("heading", { name: "Version 1 · march.csv" })).toBeVisible();
  await userEvent.click(screen.getByText("Références sources (1)"));
  expect(screen.getByText("SRC-1 · 3,25 pièce")).toBeVisible();
});
it("simulates only explicitly selected order balances for the open forecast bucket", async () => {
  const doc = { id: "f", version: 3, filename: "plan.csv", demands: [{ site: "SITE", product: "P", date: "2027-03-01",
    quantity: "100", unit: "pièce", sources: [{ ref: "F", quantity: "100" }] }] };
  const row = { id: "l1", order_number: "SO-1", order_date: "2027-02-01", ordered: "80", delivered: "20", remaining: "60" };
  backend.forecasts.mockImplementation(async (_tenant, action) => {
    if (action === "list") return { rows: [doc] };
    if (action === "read") return doc;
    if (action === "sales_candidates") return { rows: [row] };
    if (action === "simulate_sales") return { sales: "60", residual: "40", consumed: "60", demand: "100", rows: [row] };
    throw new Error(action);
  });
  show("transactions", "/production/transactions?tab=forecast-preview");
  await userEvent.click(await screen.findByRole("button", { name: "Version 3 · plan.csv" }));
  await userEvent.click(await screen.findByRole("button", { name: "Rapprocher les commandes" }));
  const box = await screen.findByRole("checkbox", { name: /SO-1/ });
  const simulate = screen.getByRole("button", { name: "Simuler le besoin" });
  // Sans commande cochée, la simulation porte sur la seule prévision (simulate_forecast).
  expect(simulate).toBeEnabled();
  await userEvent.click(box);
  await userEvent.click(simulate);
  expect(await screen.findByText("Prévision résiduelle · 40 pièce")).toBeVisible();
  expect(screen.getByText("Besoin simulé · 100 pièce")).toBeVisible();
  expect(backend.forecasts).toHaveBeenCalledWith("tenant", "simulate_sales", { id: "f", date: "2027-03-01", site: "SITE", product: "P", lines: [{ id: "l1", remaining: "60" }] });
  await userEvent.click(box);
  expect(screen.queryByText("Besoin simulé · 100 pièce")).not.toBeInTheDocument();
});
it("explains an inactive Sales module instead of showing an error (V389)", async () => {
  const doc = { id: "f", version: 3, filename: "plan.csv", demands: [{ site: "SITE", product: "P", date: "2027-03-01",
    quantity: "100", unit: "pièce", sources: [{ ref: "F", quantity: "100" }] }] };
  backend.forecasts.mockImplementation(async (_tenant, action) => {
    if (action === "list") return { rows: [doc] };
    if (action === "read") return doc;
    if (action === "sales_candidates") return { rows: [], sales_module_active: false };
    throw new Error(action);
  });
  show("transactions", "/production/transactions?tab=forecast-preview");
  await userEvent.click(await screen.findByRole("button", { name: "Version 3 · plan.csv" }));
  await userEvent.click(await screen.findByRole("button", { name: "Rapprocher les commandes" }));
  expect(await screen.findByText(/Le module Ventes n'est pas actif/)).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Simuler le besoin" })).toBeEnabled();
});
function show(view: ProductionView, path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>
    <ProductionEngineering view={view} /><Location />
  </MemoryRouter></QueryClientProvider>);
}

it("uses URL-backed standard tabs and preserves the other query parameters", async () => {
  show("master-data", "/production/master-data?tab=sites&retained=x");
  await screen.findByRole("textbox", { name: "Nom du site" });
  expect(screen.getByRole("tab", { name: "Sites de production" })).toHaveAttribute("aria-selected", "true");
  await userEvent.click(screen.getByRole("tab", { name: "Nomenclatures" }));
  await screen.findByRole("button", { name: "Nouvelle nomenclature" });
  expect(screen.getByLabelText("Adresse")).toHaveTextContent("retained=x");
  expect(screen.getByLabelText("Adresse")).toHaveTextContent("tab=boms");
});

it("keeps preparation in master data and reviews only submitted documents in Transactions", async () => {
  show("transactions", "/production/transactions?tab=reviews");
  await screen.findByRole("button", { name: /BOM-SUBMITTED/ });
  expect(screen.queryByRole("button", { name: /BOM-DRAFT/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Nouvelle nomenclature" })).not.toBeInTheDocument();
  expect(screen.getByRole("tab", { name: "Validation des nomenclatures" })).toHaveAttribute("aria-selected", "true");
});

it("offers current rules and permissions without fake editable settings", async () => {
  show("settings", "/production/settings?tab=access");
  await screen.findByRole("link", { name: "Gérer les rôles" });
  expect(screen.getByRole("tab", { name: "Autorisations" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("Rattachement des postes").parentElement).toHaveTextContent("Non autorisé");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(backend.request.mock.calls.every(call => ["context", "list"].includes(call[1]))).toBe(true);
});

it("loads every ordered server page rather than reporting only the first hundred records", async () => {
  backend.request.mockImplementation(async (_tenant: string, action: string, data: { after?: { id: string } } = {}) => {
    if (action === "context") return context();
    if (action === "list") return { tenant_id: "tenant", rows: data.after ? [bom({ id: "last", code: "BOM-LAST" })]
      : Array.from({ length: 100 }, (_, index) => bom({ id: String(index), code: `BOM-${index.toString().padStart(6, "0")}` })) };
  });
  show("master-data", "/production/master-data");
  await waitFor(() => expect(screen.getByText("101 nomenclatures sur 101")).toBeInTheDocument());
  expect(backend.request).toHaveBeenCalledWith("tenant", "list", { after: { code: "BOM-000099", revision: 2, id: "99" } });
  // La plus récente d'abord ; la plus ancienne reste accessible à la dernière page.
  expect(screen.getByRole("button", { name: /BOM-LAST/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /BOM-000000/ })).not.toBeInTheDocument();
  for (let page = 1; page < 7; page++) fireEvent.click(screen.getByRole("button", { name: "Page suivante" }));
  expect(screen.getByRole("button", { name: /BOM-000000/ })).toBeInTheDocument();
});

it("groups Transactions and keeps every former tab address", async () => {
  show("transactions", "/production/transactions?tab=reviews&state=submitted");
  await screen.findByRole("button", { name: /BOM-SUBMITTED/ });
  expect(screen.getAllByRole("tab").map(tab => tab.textContent)).toEqual(["Ordres", "Planification", "Approbations", "Comptabilisation",
    "Validation des nomenclatures", "Validation des gammes", "Validation des versions"]);
  await userEvent.click(screen.getByRole("tab", { name: "Planification" }));
  expect(await screen.findByLabelText("Fichier de prévisions")).toBeInTheDocument();
  expect(screen.getByLabelText("Adresse")).toHaveTextContent("?tab=forecast-preview");
  expect(screen.getByLabelText("Adresse")).not.toHaveTextContent("state=");
});

it("sends an old report address of the forecasts to Transactions", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={["/production/reporting?tab=forecast-preview&retained=x"]}><Routes>
    <Route path="/production/reporting" element={<ProductionEngineering view="reporting" />} />
    <Route path="/production/transactions" element={<><ProductionEngineering view="transactions" /><Location /></>} />
  </Routes></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByLabelText("Fichier de prévisions")).toBeInTheDocument();
  expect(screen.getByLabelText("Adresse")).toHaveTextContent("retained=x");
});
