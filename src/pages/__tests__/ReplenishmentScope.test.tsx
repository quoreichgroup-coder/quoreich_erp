import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReplenishmentProposalsPanel, ReplenishmentRulesPanel, SupplierCatalogPanel } from "@/components/Replenishment";

const state = vi.hoisted(() => ({ convert: vi.fn(), resolve: vi.fn(), supplierSave: vi.fn() }));
const item = { code: "STK", name: "Article", unit: "kg" };
const historicalSupplierItem = { id: "catalogue", item_id: "item", item, supplier_id: "supplier", supplier: { name: "Fournisseur" },
  unit_price: 0, unit_price_text: "0.0000", currency: "XOF", price_needs_confirmation: true };
const rules = [
  { id: "a", item_id: "item", item, warehouse: { code: "A" }, active: true, method: "reorder_point", reorder_point: 1 },
  { id: "b", item_id: "item", item, warehouse: { code: "B" }, active: true, method: "reorder_point", reorder_point: 1 },
  { id: "c", item_id: "made", item: { ...item, code: "FAB" }, active: true, method: "reorder_point", reorder_point: 1 },
  { id: "d", item_id: "mixed", item: { ...item, code: "MIX" }, active: true, method: "reorder_point", reorder_point: 1 },
];
const scope = [
  { rule_id: "a", item_id: "item", projected: 0, available_on_hand: 0, on_hand: 0, available_scope: true },
  { rule_id: "b", item_id: "item", projected: 12, available_on_hand: 10, on_hand: 10, available_scope: true, overdue_on_order: 2, on_order: 9, on_order_production: 7 },
  { rule_id: "c", item_id: "made", projected: 0, available_scope: true, procurement_mode: "manufactured" },
  { rule_id: "d", item_id: "mixed", projected: 0, available_scope: true, scope_conflict: true },
];
const proposals = [
  { id: "zero", status: "proposed", item, quantity: 1, price_amount: "0", unit_price: 0, currency: "EUR", price_source: "manual" },
  { id: "missing", status: "proposed", item: { ...item, code: "IMP" }, quantity: 1, price_amount: null, unit_price: null,
    currency: "EUR", price_issue: "currency_mismatch", offered_price_amount: "12345678901234.9876", offered_currency: "USD" },
  { id: "archive", status: "converted", item, quantity: 1, price_amount: null, unit_price: 13.875,
    unit_price_text: "13.8750", currency: "EUR" },
];
const data = <T,>(value: T) => ({ data: value, isSuccess: true });
vi.mock("@/hooks/use-replenishment", () => ({
  useReplenishmentRules: () => data(rules), useStockProjection: () => data(scope),
  useReplenishmentProposals: () => data(proposals),
  useConvertReplenishment: () => ({ mutate: state.convert }), useResolveReplenishmentPrice: () => ({ mutate: state.resolve }),
  useGenerateReplenishment: () => ({}), useDismissReplenishment: () => ({}),
  useSaveReplenishmentRule: () => ({}), useDeleteReplenishmentRule: () => ({}),
  useDeleteSupplierItem: () => ({}), useSaveSupplierItem: () => ({ mutate: state.supplierSave }), useSupplierItems: () => data([historicalSupplierItem]),
}));
vi.mock("@/hooks/use-inventory-data", () => ({ useItems: () => data([{ id: "item", ...item }]), useWarehouses: () => data([]) }));
vi.mock("@/hooks/use-ap-data", () => ({ useSuppliers: () => data([{ id: "supplier", name: "Fournisseur" }]) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => data("tenant") }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantInfo: () => data({ currency: "EUR" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => data({ permissions: ["procurement.replenish"] }) }));

function show(panel: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}>{panel}</QueryClientProvider>);
}

describe("warehouse replenishment", () => {
  it("keeps depot projections and blocking states specific to each rule", () => {
    show(<ReplenishmentRulesPanel />);
    const [a, b, manufacture, conflict] = screen.getAllByTestId("replenishment-rule-row");
    expect(within(a).getByText("À commander")).toBeInTheDocument();
    expect(within(b).getByText("Couvert")).toBeInTheDocument();
    expect(within(b).getByText(/retard/)).toBeInTheDocument();
    expect(within(b).getByText(/dont 7.* en fabrication/)).toBeInTheDocument();
    expect(within(a).queryByText(/en fabrication/)).toBeNull();
    expect(screen.getByText(/achats ouverts \+ fabrication lancée/)).toBeInTheDocument();
    expect(within(manufacture).getByText("Besoin de production")).toBeInTheDocument();
    expect(within(conflict).getByText("Conflit de portée")).toBeInTheDocument();
  });

  it("selects explicit zero, keeps the foreign offer exact and resolves missing price manually", async () => {
    show(<ReplenishmentProposalsPanel />);
    const [zero, missing] = screen.getAllByTestId("replenishment-proposal-row");
    expect(within(zero).getByText("0 EUR")).toBeInTheDocument();
    // Exact à la française (aucun arrondi flottant) : espaces fines insécables entre les milliers.
    expect(missing).toHaveTextContent("Offre fournisseur 12 345 678 901 234,9876 USD"); // jest-dom ramène les espaces fines à « »
    expect(within(missing).getByText("Prix à confirmer")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Tout sélectionner"));
    fireEvent.click(screen.getByRole("button", { name: "Convertir en demandes d'achat (1)" }));
    expect(state.convert.mock.calls[0][0]).toEqual(["zero"]);
    const edit = within(missing).getByRole("button", { name: "Confirmer un prix" });
    edit.focus();
    fireEvent.click(edit);
    fireEvent.change(screen.getByLabelText("Prix unitaire (EUR)"), { target: { value: "0,0000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer le prix" }));
    expect(state.resolve.mock.calls[0][0]).toEqual({ id: "missing", amount: "0", currency: "EUR" });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(edit).toHaveFocus());
  });

  it("shows the original terminal price as historical without offering conversion", () => {
    show(<ReplenishmentProposalsPanel />);
    const archive = screen.getAllByTestId("replenishment-proposal-row")[2];
    expect(within(archive).getByText("13,875 EUR")).toBeInTheDocument();
    expect(within(archive).getByText("Prix historique")).toBeInTheDocument();
    expect(within(archive).queryByRole("checkbox")).toBeNull();
  });

  it("confirms an ambiguous catalogue zero only when the user enters a price", () => {
    show(<SupplierCatalogPanel />);
    fireEvent.click(screen.getByRole("button", { name: /^Modifier STK/ }));
    expect(screen.getByLabelText("Prix unitaire")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Référence fournisseur"), { target: { value: "REF" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(state.supplierSave.mock.calls[0][0]).not.toHaveProperty("unit_price");
    expect(state.supplierSave.mock.calls[0][0]).not.toHaveProperty("price_needs_confirmation");
    fireEvent.change(screen.getByLabelText("Prix unitaire"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(state.supplierSave.mock.calls[1][0]).toMatchObject({ unit_price: "0", price_needs_confirmation: false });
  });
});

it("keeps invalid supplier terms open and sends fractional ordering quantities as exact text", () => {
  state.supplierSave.mockClear();
  show(<SupplierCatalogPanel />);
  fireEvent.click(screen.getByRole("button", { name: /^Modifier STK/ }));
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  for (const [label, invalid] of [["Minimum de commande","12x"],["Multiple de commande","-0.1"],["Délai (jours)","2.7"]]) {
    change(label, invalid);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    change(label, "");
  }
  change("Minimum de commande","9007199254740993,1234567");
  change("Multiple de commande","0,0000001");
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(state.supplierSave.mock.calls[0][0]).toMatchObject({
    min_order_qty: "9007199254740993.1234567", order_multiple: "0.0000001", lead_time_days: 0,
  });
});
