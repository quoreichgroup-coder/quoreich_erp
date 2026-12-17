import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import AssetsTransactions from "@/pages/AssetsTransactions";

vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "tenant-a" }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "EUR" }));
vi.mock("@/hooks/use-asset-locations", () => ({ useAssetMovements: () => ({ data: [], isLoading: false, isError: false }) }));
vi.mock("@/hooks/use-asset-data", () => ({
  useAssets: () => ({ data: [
    { id: "asset", name: "Ordinateur", asset_code: "IM-001", acquisition_date: "2026-01-15", acquisition_cost: 2500 },
    { id: "purchased", name: "Mobilier acheté", asset_code: "IM-002", acquisition_date: "2026-01-20", acquisition_cost: 1500,
      source_ap_invoice_line_id: "ap-line", source_posting: { piece_number: "GL-ACHAT", status: "posted" } },
  ] }),
}));
vi.mock("@/hooks/use-fixed-assets-data", () => ({
  useMyFixedAssetRoles: () => ({ canExport: true, canViewSensitive: true, canRunDepreciation: true }),
  useRunMonthlyDepreciation: () => ({ mutate: vi.fn(), isPending: false }),
  useAssetDisposals: () => ({ data: [{ id: "disposal", asset_id: "asset", disposal_date: "2026-04-15", sale_price: 1500, journal_entry_id: "entry-posted", entry: { piece_number: "GL-CESSION", status: "posted" } }] }),
}));
vi.mock("@/hooks/use-asset-accounting", () => ({
  useAssetDepreciationEntries: () => ({ data: [
    { id: "depdraft", asset_id: "asset", period_date: "2026-02-28", amount: 125, journal_entry_id: "entry-draft", asset: { name: "Ordinateur" }, entry: { piece_number: "GL-DOTATION", status: "draft" } },
    { id: "dephidden", asset_id: "asset", period_date: "2026-03-31", amount: 125, journal_entry_id: "entry-hidden", asset: { name: "Ordinateur" }, entry: null },
  ] }),
  useReverseLastDepreciation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-gl-batches", () => ({ GLPostingKPIsLive: () => null, GLBatchHistoryLive: () => null }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/GuidanceBanner", () => ({ GuidanceBanner: () => null }));

afterEach(cleanup);

it("présente un statut GL uniquement lorsque l’écriture liée le fournit", () => {
  render(<MemoryRouter><AssetsTransactions /></MemoryRouter>);
  const table = within(screen.getByRole("table", { name: /Mouvements d’immobilisations/ }));
  const rows = table.getAllByRole("row");
  const row = (reference: string) => rows.find(item => item.textContent?.includes(reference));
  expect(row("IM-001")).toHaveTextContent("Inscrite au registre");
  expect(row("IM-002")).toHaveTextContent("Comptabilisée");
  expect(row("IM-002")).toHaveTextContent("GL-ACHAT");
  expect(row("GL-DOTATION")).toHaveTextContent("Brouillon");
  expect(row("DEPHIDDE")).toHaveTextContent("Statut indisponible");
  expect(row("GL-CESSION")).toHaveTextContent("Comptabilisée");
});
