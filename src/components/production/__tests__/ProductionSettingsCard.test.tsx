import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ProductionSettingsCard, type ProductionSettings } from "../ProductionSettingsCard";

const backend = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/api/production", async original => ({ ...await original<typeof import("@/api/production")>(), productionSettingsRequest: backend.request }));
vi.mock("@/hooks/use-inventory-data", () => ({ useInventoryItemCatalog: () => ({ isError: false, data: [
  { id: "c1", code: "C-1", name: "Flour", item_type: "stock" }, { id: "s1", code: "S-1", name: "Cleaning", item_type: "service" }] }) }));
const dialogs = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: dialogs.confirm }));
let settings: ProductionSettings;
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><ProductionSettingsCard tenant="tenant" /></QueryClientProvider>);
}
beforeEach(() => {
  settings = { tenant_id: "tenant", approval_second_person: true, backflush_default: false, require_activity_rate: true,
    release_requires_availability: false, request_retention_days: 90, confirmation_times_required: false, over_receipt_pct: 0, check_confirmed_quantity: true, auto_receipt: false, allow_future_dates: false, close_control: "warning", missing_cost_control: "warning", updated_at: null, can_edit: true, events: [] };
  backend.request.mockReset();
  backend.request.mockImplementation(async (_tenant, action, data) => {
    if (action === "item_policy") settings = { ...settings, item_policies: [{ item_id: data.item_id, item_code: "C-1", item_name: "Flour", backflush: data.backflush }] };
    if (action === "save") settings = { ...settings, approval_second_person: data.approval_second_person,
      events: [{ seq: 1, before: { approval_second_person: true }, after: { approval_second_person: false }, reason: data.reason, occurred_at: "2026-12-19T10:00:00Z" }] };
    return settings;
  });
});
it("turns segregation off only with a reason and shows the change history", async () => {
  show();
  const toggle = await screen.findByRole("switch", { name: /Approbation par une autre personne/ });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  const save = screen.getByRole("button", { name: "Enregistrer" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motif du changement"), { target: { value: "Petite équipe" } });
  fireEvent.click(save);
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "save", { approval_second_person: false, reason: "Petite équipe" }));
  expect(await screen.findByText(/séparation désactivée · Petite équipe/)).toBeInTheDocument();
  expect(screen.getByRole("switch", { name: /Approbation par une autre personne/ })).not.toBeChecked();
});
it("saves the level of the production step in the ledger close", async () => {
  show();
  fireEvent.change(await screen.findByLabelText("Production dans la clôture du grand livre"), { target: { value: "block" } });
  fireEvent.change(screen.getByLabelText("Motif du changement"), { target: { value: "Clôture stricte" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "save", { close_control: "block", reason: "Clôture stricte" }));
});
it("is read-only without the production.settings right", async () => {
  settings = { ...settings, can_edit: false };
  show();
  expect(await screen.findByRole("switch", { name: /Approbation par une autre personne/ })).toBeDisabled();
  expect(screen.getByText(/Paramétrer la production/)).toBeInTheDocument();
});

it("sets automatic consumption for one stocked item with a reason", async () => {
  show();
  const item = await screen.findByLabelText("Article stocké");
  expect(screen.queryByRole("option", { name: /S-1/ })).not.toBeInTheDocument();
  fireEvent.change(item, { target: { value: "c1" } });
  const apply = screen.getByRole("button", { name: "Appliquer à l'article" });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motif du réglage de l'article"), { target: { value: "Vrac" } });
  fireEvent.click(apply);
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "item_policy", { item_id: "c1", backflush: true, reason: "Vrac" }));
  expect(await screen.findByText(/C-1 · Flour · consommé automatiquement/)).toBeInTheDocument();
});
it("saves what happens when a component has no average cost", async () => {
  show();
  const level = await screen.findByLabelText("Composant sans coût moyen au lancement");
  expect(level).toHaveValue("warning");
  fireEvent.change(level, { target: { value: "block" } });
  fireEvent.change(screen.getByLabelText("Motif du changement"), { target: { value: "Coûts exigés" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  await waitFor(() => expect(backend.request).toHaveBeenCalledWith("tenant", "save", { missing_cost_control: "block", reason: "Coûts exigés" }));
});
it("saves one card without losing what is typed in another one", async () => {
  show();
  fireEvent.change(await screen.findByLabelText("Conservation des réponses rejouables (jours)"), { target: { value: "120" } });
  fireEvent.click(screen.getByRole("switch", { name: /Approbation par une autre personne/ }));
  const card = within(screen.getByText("Approbation").closest(".h-full")! as HTMLElement);
  fireEvent.change(card.getByLabelText("Motif du changement"), { target: { value: "Petite équipe" } });
  fireEvent.click(card.getByRole("button", { name: "Enregistrer" }));
  expect(await screen.findByText("Paramètre enregistré.")).toBeInTheDocument();
  expect(backend.request).toHaveBeenCalledWith("tenant", "save", { approval_second_person: false, reason: "Petite équipe" });
  expect(await screen.findByText(/séparation désactivée · Petite équipe/)).toBeInTheDocument();
  expect(screen.getByLabelText("Conservation des réponses rejouables (jours)")).toHaveValue(120);
  const { confirmLeavePage } = await import("@/components/maintenance/common/unsaved");
  dialogs.confirm.mockResolvedValueOnce(false);
  expect(await confirmLeavePage()).toBe(false);
});
