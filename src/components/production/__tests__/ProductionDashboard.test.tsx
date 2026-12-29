import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionDashboard } from "../ProductionDashboard";

const backend = vi.hoisted(() => ({ request: vi.fn(), permissions: ["production.read", "production.export"] as string[] }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionOrderRequest: backend.request }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: backend.permissions }, isSuccess: true }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));
vi.mock("../ProductionTrend", () => ({ default: () => <p>Graphe</p> }));

const data = { tenant_id: "t", today: "2026-12-29", orders: { created: 4, released: 2, completed: 1, late: 1, missing: 3 },
  wip: { value: 125000, month_end: "2026-11-30", month_total: 80000, month_state: "to_post" }, reviews: { boms: 2, routings: 0, versions: 1 }, months: [] };
const order = { id: "o1", number: "OF-000012", status: "released", item_code: "SAVON", item_name: "Savon 200 g", quantity: 100, received_quantity: 40, unit_name: "pièce",
  start_date: "2026-12-20", due_date: "2026-12-26", row_version: 2, site_name: "Bobo" };
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><ProductionDashboard tenant="t" /></MemoryRouter></QueryClientProvider>);

beforeEach(() => { backend.permissions = ["production.read", "production.export"];
  backend.request.mockReset().mockImplementation(async (_t: string, action: string) => action === "dashboard" ? data : { total: 1, rows: [order] }); });

it("mène chaque chiffre à la liste filtrée de la même façon", async () => {
  show();
  expect(await screen.findByRole("link", { name: "Ordres à lancer : 4" })).toHaveAttribute("href", "/production/transactions?tab=orders&status=created");
  expect(screen.getByRole("link", { name: "Ordres en retard : 1" })).toHaveAttribute("href", "/production/transactions?tab=orders&late=1");
  expect(screen.getByRole("link", { name: "Composants manquants : 3" })).toHaveAttribute("href", "/production/transactions?tab=orders&missing=1");
  expect(screen.getByRole("link", { name: "Nomenclatures à valider : 2" })).toHaveAttribute("href", "/production/transactions?tab=reviews&state=submitted");
  expect(screen.getByTestId("kpi-production-wip")).toHaveTextContent(/À comptabiliser au 30\/11\/2026/);
});

it("montre le retard de chaque ordre et ouvre sa fiche", async () => {
  show();
  const link = await screen.findByRole("link", { name: "OF-000012" });
  expect(link).toHaveAttribute("href", "/production/transactions?tab=orders&order=o1");
  const row = link.closest("tr")!;
  expect(within(row).getByText("60 pièce")).toBeInTheDocument();
  expect(await within(row).findByText("3 jours")).toBeInTheDocument();
  expect(screen.getAllByRole("button", { name: /Exporter les retards/ }).length).toBeGreaterThan(0);
});

it("sans droit de lecture ni d'export : ni montants, ni validations, ni export", async () => {
  backend.permissions = ["production.execute"];
  backend.request.mockImplementation(async (_t: string, action: string) => action === "dashboard" ? { ...data, wip: null, reviews: null } : { total: 1, rows: [order] });
  show();
  await screen.findByRole("link", { name: "Ordres à lancer : 4" });
  expect(screen.queryByTestId("kpi-production-wip")).not.toBeInTheDocument();
  expect(screen.queryByText("Nomenclatures à valider")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Exporter les retards/ })).not.toBeInTheDocument();
});
