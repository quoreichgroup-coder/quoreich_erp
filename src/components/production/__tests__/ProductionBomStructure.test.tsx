import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionBomStructure } from "../ProductionBomStructure";
import type { ProductionCalculation } from "@/lib/production";
import { bom, context } from "./fixtures";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionStructureRequest: backend.request }));
const calculation = (): ProductionCalculation => ({ tenant_id: "tenant", bom_id: "bom", row_version: 3, date: "2027-06-01", quantity: "100",
  totals: [{ item_id: "part", unit_id: "unit", numerator: "1400", denominator: "1" }],
  contributions: [{ item_id: "part", unit_id: "unit", numerator: "1400", denominator: "1", path: ["product", "part"] }] });
beforeEach(() => {
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant: string, action: string) => action === "options" ? { tenant_id: "tenant", rows: [] } : calculation());
});
function show(extra: Partial<React.ComponentProps<typeof ProductionBomStructure>> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const refresh = vi.fn();
  const content = (changes = extra) => <QueryClientProvider client={client}><ProductionBomStructure tenant="tenant" bom={bom()} context={context()} hasUnsavedChanges={false}
    onChange={vi.fn()} onRefresh={refresh} {...changes} /></QueryClientProvider>;
  const view = render(content());
  return { refresh, rerender: (changes: Partial<React.ComponentProps<typeof ProductionBomStructure>>) => view.rerender(content({ ...extra, ...changes })) };
}
async function calculate() {
  fireEvent.change(screen.getByLabelText("Date du besoin"), { target: { value: "2027-06-01" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Quantité à produire" }), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "Calculer les composants" }));
  return screen.findByRole("region", { name: "Besoins totaux" });
}

it("binds a displayed exact result to the version and clears it when the date changes", async () => {
  show();
  const result = await calculate();
  expect(backend.request).toHaveBeenCalledWith("tenant", "explode", { id: "bom", row_version: 3, date: "2027-06-01", quantity: "100" });
  expect(within(result).getByRole("cell", { name: /1.400/ })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Date du besoin"), { target: { value: "2027-06-02" } });
  expect(screen.queryByRole("region", { name: "Besoins totaux" })).not.toBeInTheDocument();
});

it("does not show a response calculated from another document version", async () => {
  backend.request.mockImplementation(async (_tenant: string, action: string) => action === "options" ? { tenant_id: "tenant", rows: [] } : { ...calculation(), row_version: 4 });
  const { refresh } = show();
  fireEvent.click(screen.getByRole("button", { name: "Calculer les composants" }));
  await screen.findByRole("alert");
  expect(screen.queryByRole("region", { name: "Besoins totaux" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Recharger la nomenclature" }));
  expect(refresh).toHaveBeenCalledOnce();
});

it("keeps unsaved editor changes out of calculation and link requests", async () => {
  show({ hasUnsavedChanges: true });
  expect(screen.getByRole("button", { name: "Calculer les composants" })).toBeDisabled();
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "options", { site_id: "site" }));
  expect(backend.request.mock.calls.some(call => call[1] === "explode" || call[1] === "link")).toBe(false);
});

it("removes a previous calculation as soon as the editor contains unsaved changes", async () => {
  const view = show(); await calculate();
  view.rerender({ hasUnsavedChanges: true });
  await waitFor(() => expect(screen.queryByRole("region", { name: "Besoins totaux" })).not.toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Calculer les composants" })).toBeDisabled();
});

it("does not display a late response after the surrounding editor becomes dirty", async () => {
  let resolve!: (value: ProductionCalculation) => void;
  backend.request.mockImplementation(async (_tenant: string, action: string) => action === "options" ? { tenant_id: "tenant", rows: [] }
    : new Promise<ProductionCalculation>(done => { resolve = done; }));
  const busy = vi.fn();
  const view = show({ onBusyChange: busy });
  fireEvent.click(screen.getByRole("button", { name: "Calculer les composants" }));
  expect(busy).toHaveBeenLastCalledWith(true);
  view.rerender({ hasUnsavedChanges: true });
  await act(async () => { resolve(calculation()); });
  expect(screen.queryByRole("region", { name: "Besoins totaux" })).not.toBeInTheDocument();
  expect(busy).toHaveBeenLastCalledWith(false);
});

it("renders path details only on request and pages them in groups of 100", async () => {
  backend.request.mockImplementation(async (_tenant: string, action: string) => action === "options" ? { tenant_id: "tenant", rows: [] } : {
    ...calculation(), contributions: Array.from({ length: 101 }, () => ({ item_id: "part", unit_id: "unit", numerator: "1", denominator: "1", path: ["product", "part"] })),
  });
  show(); await calculate();
  expect(screen.queryByText("P → A : 1 pièce")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Afficher le détail des chemins/ }));
  expect(screen.getAllByRole("listitem")).toHaveLength(100);
  fireEvent.click(screen.getByRole("button", { name: "Afficher le chemin suivant" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(101);
});
