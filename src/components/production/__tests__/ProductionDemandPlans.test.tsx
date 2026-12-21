import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { ProductionDemandPlans } from "../ProductionDemandPlans";

const plan = (n: number, forecast: string, version: number) => ({
  id: `p${n}`, forecast_id: forecast, version: n, forecast_version: version, forecast_filename: `${forecast}.csv`,
  site: "SITE", product: "P", date: "2027-03-01", forecast_quantity: "1", sales_quantity: "0", demand_quantity: "1",
  unit: "pièce", forecast_source_count: 1, sales_line_count: 0,
});
const backend = vi.hoisted(() => ({ forecast: vi.fn() }));
vi.mock("@/api/production", async (original) => ({
  ...(await original<typeof import("@/api/production")>()),
  productionBomRequest: async () => ({ can_manage: true }),
  productionForecastRequest: backend.forecast,
}));

it("offers every forecast with demand plans in the MPS choice, beyond the loaded page", async () => {
  // Page 1 : 50 plans de la prévision récente ; page 2 : la prévision ancienne, absente de la page affichée.
  backend.forecast.mockImplementation(async (_tenant: string, action: string, data: { after?: number }) => {
    if (action === "list_mps") return { rows: [] };
    if (action === "list_plans") return data.after === 50 ? { rows: [plan(51, "old", 1)] }
      : { rows: Array.from({ length: 50 }, (_, i) => plan(i + 1, "recent", 2)) };
    throw new Error(action);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ProductionDemandPlans tenant="tenant" /></MemoryRouter></QueryClientProvider>);
  const select = await screen.findByRole("combobox", { name: "Version de prévision" });
  expect(await within(select).findByRole("option", { name: "Prévision v1 · old.csv" })).toBeInTheDocument();
  expect(within(select).getByRole("option", { name: "Prévision v2 · recent.csv" })).toBeInTheDocument();
  // La liste affichée reste paginée : la prévision ancienne est choisie sans cliquer « Afficher la suite ».
  expect(screen.getByRole("button", { name: "Afficher la suite" })).toBeVisible();
});

it("announces loading of sources only once their section is opened", async () => {
  // Requête désactivée tant que la section est fermée : TanStack la garde « en attente », sans rien charger.
  backend.forecast.mockImplementation(async (_tenant: string, action: string) => {
    if (action === "list_mps") return { rows: [] };
    if (action === "list_plans") return { rows: [plan(1, "recent", 1)] };
    if (action === "read_plan") return new Promise(() => undefined);
    throw new Error(action);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const { container } = render(<QueryClientProvider client={client}><MemoryRouter><ProductionDemandPlans tenant="tenant" /></MemoryRouter></QueryClientProvider>);
  await screen.findByRole("table", { name: "Programme directeur publié" });
  expect(screen.queryByText("Chargement des références sources…")).toBeNull();
  const section = container.querySelector("details")!;
  section.open = true;
  section.dispatchEvent(new Event("toggle"));
  expect(await screen.findByText("Chargement des références sources…")).toBeInTheDocument();
});
