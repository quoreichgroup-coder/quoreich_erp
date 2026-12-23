import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { AssetDisposalsTable, AssetEntriesTable, AssetRunsTable, DepreciationRunConfirm } from "@/components/AssetLedgerTabs";

const cancel = vi.fn();
const state = { canDispose: true, gaps: [{ asset_id: "a1", asset_code: "IM-001", name: "Ordinateur", category: "Matériel", in_service_date: "2026-01-01", control: "warning" }] };

vi.mock("@/hooks/use-asset-read", () => ({
  useAssets: () => ({ data: [
    { id: "a1", asset_code: "IM-001", name: "Ordinateur", acquisition_date: "2026-01-15", acquisition_cost: 2500,
      source_posting: { journal_entry_id: "e-acq", piece_number: "AC-2026-000004", status: "posted" } },
    { id: "a2", asset_code: "IM-002", name: "Bureau", acquisition_date: "2026-01-20", acquisition_cost: 900 },
  ], isLoading: false, isError: false }),
}));
vi.mock("@/hooks/use-fixed-assets-data", () => ({
  useMyFixedAssetRoles: () => ({ canViewSensitive: true, canDispose: state.canDispose }),
  useAssetDisposals: () => ({ data: [
    { id: "d1", asset_id: "a1", disposal_date: "2026-04-15", disposal_type: "sale", sale_price: 1500, net_book_value_at_disposal: 2000, gain_loss: -500,
      journal_entry_id: "e-ces", entry: { piece_number: "OD-2026-000009", status: "posted" }, source_sale: null },
    { id: "d2", asset_id: "a2", disposal_date: "2026-05-02", disposal_type: "sale", sale_price: 1000, net_book_value_at_disposal: 800, gain_loss: 200,
      journal_entry_id: "e-ces2", entry: { piece_number: "VT-2026-000003", status: "posted" }, source_sale: { invoice_number: "FA-1" } },
  ], isLoading: false, isError: false }),
}));
vi.mock("@/hooks/use-asset-accounting", () => ({
  useAssetDepreciationEntries: () => ({ data: [
    { id: "x1", asset_id: "a1", period_date: "2026-02-01", amount: 100, kind: "monthly", journal_entry_id: "e-dot", entry: { piece_number: "OD-2026-000005", status: "posted" } },
    { id: "x2", asset_id: "a2", period_date: "2026-02-01", amount: 50, kind: "monthly", journal_entry_id: "e-dot", entry: { piece_number: "OD-2026-000005", status: "posted" } },
  ], isLoading: false, isError: false }),
  useDepreciationRuns: () => ({ data: [
    { id: "r1", period: "2026-02", assets_count: 2, total: 150, status: "posted", reversal_reason: null, journal_entry_id: "e-dot" },
    { id: "r0", period: "2026-01", assets_count: 1, total: 40, status: "reversed", reversal_reason: "Erreur de durée", journal_entry_id: "e-old" },
  ], isPending: false, isError: false }),
  useCancelAssetDisposal: () => ({ mutate: cancel, isPending: false }),
  useAssetDepreciationGaps: () => ({ data: state.gaps, isPending: false, isError: false }),
}));

beforeEach(() => { cancel.mockReset(); state.canDispose = true; });
afterEach(cleanup);
const page = (node: React.ReactNode) => render(<MemoryRouter>{node}</MemoryRouter>);

it("liste les calculs avec leur écriture et le motif de contre-passation", () => {
  page(<AssetRunsTable />);
  const rows = screen.getAllByTestId("asset-run-row");
  expect(rows[0]).toHaveTextContent("2026-02");
  expect(rows[0]).toHaveTextContent("Comptabilisé");
  expect(within(rows[0]).getByRole("link", { name: "Voir l'écriture" })).toHaveAttribute("href", "/journal/transactions?entry=e-dot");
  expect(rows[1]).toHaveTextContent("Contre-passé");
  expect(rows[1]).toHaveTextContent("Erreur de durée");
});

it("affiche le résultat de chaque cession et n'annule qu'avec un motif", () => {
  page(<AssetDisposalsTable />);
  const [vente, facture] = screen.getAllByTestId("asset-disposal-row");
  expect(vente).toHaveTextContent("IM-001");
  expect(vente).toHaveTextContent("-500");
  expect(within(vente).getByRole("link", { name: "OD-2026-000009" })).toHaveAttribute("href", "/journal/transactions?entry=e-ces");
  // Une cession issue d'une facture client suit la facture : pas d'annulation ici.
  expect(within(facture).queryByRole("button", { name: "Annuler la cession" })).toBeNull();
  expect(facture).toHaveTextContent("Facture client");
  expect(screen.getByTestId("asset-disposals-total")).toHaveTextContent("-300");

  fireEvent.click(within(vente).getByRole("button", { name: "Annuler la cession" }));
  const dialog = screen.getByRole("dialog");
  const confirm = within(dialog).getByRole("button", { name: "Annuler la cession" });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Motif (obligatoire)"), { target: { value: " Mauvaise fiche " } });
  fireEvent.click(confirm);
  expect(cancel).toHaveBeenCalledWith({ disposal: "d1", reason: "Mauvaise fiche" }, expect.anything());
});

it("ne propose pas l'annulation sans le droit de céder", () => {
  state.canDispose = false;
  page(<AssetDisposalsTable />);
  expect(screen.queryByRole("button", { name: "Annuler la cession" })).toBeNull();
});

it("regroupe les dotations d'un calcul en une écriture et ignore les fiches sans écriture", () => {
  page(<AssetEntriesTable />);
  const rows = screen.getAllByTestId("asset-entry-row");
  expect(rows).toHaveLength(4);
  const dotations = rows.find((r) => r.textContent?.includes("OD-2026-000005"))!;
  expect(dotations).toHaveTextContent("Dotations");
  expect(dotations).toHaveTextContent("150");
  expect(within(dotations).getByRole("link")).toHaveAttribute("href", "/journal/transactions?entry=e-dot");
  expect(screen.queryByText("IM-002")).toBeNull();
});

it("montre les immobilisations à doter avant de comptabiliser", () => {
  const onConfirm = vi.fn();
  page(<DepreciationRunConfirm period="2026-03-01" open pending={false} onClose={vi.fn()} onConfirm={onConfirm} />);
  expect(screen.getByTestId("depreciation-preview")).toHaveTextContent("IM-001");
  expect(screen.getByRole("dialog")).toHaveTextContent("2026-03");
  fireEvent.click(screen.getByRole("button", { name: "Comptabiliser les dotations" }));
  expect(onConfirm).toHaveBeenCalledTimes(1);
});
