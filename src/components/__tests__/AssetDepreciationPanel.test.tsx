import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssetPlanRow } from "@/hooks/use-asset-read";
import { AssetDepreciationPanel } from "../AssetDepreciationPanel";

const mocks = vi.hoisted(() => ({
  loading: false, error: false, fetching: false, refetch: vi.fn(), requestedAsset: undefined as string | undefined,
  rows: [] as AssetPlanRow[], adjustments: [] as unknown[],
}));

// The external read is replaced; the real panel, controls, error and table render normally.
vi.mock("@/hooks/use-asset-read", () => ({
  useAssetDepreciationPlan: (assetId?: string) => {
    mocks.requestedAsset = assetId;
    return { data: assetId ? mocks.rows : undefined, isLoading: mocks.loading, isError: mocks.error,
      error: mocks.error ? new Error("Plan serveur indisponible") : null,
      isFetching: mocks.fetching, refetch: mocks.refetch };
  },
}));

vi.mock("@/hooks/use-asset-accounting", () => ({ useAssetCostAdjustments: (id?: string) => ({ data: id ? mocks.adjustments : undefined }) }));

const asset = {
  id: "asset-1", asset_code: "IMM-001", acquisition_cost: 1200.5,
  accumulated_depreciation: 300.25, net_book_value: 900.25, useful_life_months: 48,
  in_service_date: "2026-01-15", depreciation_method: "straight_line",
};

function panel(canViewAmounts = true) {
  return render(<AssetDepreciationPanel asset={asset} currency="XOF" canViewAmounts={canViewAmounts} />);
}

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.loading = false; mocks.error = false; mocks.fetching = false; mocks.requestedAsset = undefined; mocks.adjustments = [];
  mocks.rows = [
    { period: "2026-11", openingNBV: 1000, depreciationCharge: 100.25, accumulatedDep: 300.25, closingNBV: 899.75, origin: "posted" },
    { period: "2026-12", openingNBV: 899.75, depreciationCharge: 100.25, accumulatedDep: 400.5, closingNBV: 799.5, origin: "posted" },
    { period: "2026-12", openingNBV: 799.5, depreciationCharge: 100.25, accumulatedDep: 500.75, closingNBV: 699.25, origin: "forecast" },
  ];
});

describe("Suivi individuel des immobilisations", () => {
  it("montre l'avoir qui a réduit le coût, seulement aux personnes habilitées", () => {
    mocks.adjustments = [{ id: "1", adjustment_date: "2026-11-15", amount: 240, depreciation_amount: 12, credit_note: { credit_note_number: "AVF-2026-0001" } }];
    panel();
    expect(screen.getByTestId("asset-cost-adjustments")).toHaveTextContent(/Avoir AVF-2026-0001 du 15\/11\/2026 : coût réduit de 240,00 XOF\. Amortissements repris : 12,00 XOF\./);
    cleanup();
    panel(false);
    expect(screen.queryByTestId("asset-cost-adjustments")).toBeNull();
  });

  it("affiche les valeurs du registre avec deux décimales et les paramètres explicatifs", () => {
    panel();
    expect(screen.getByText(/1\s200,50 XOF/)).toBeInTheDocument();
    expect(screen.getByText("900,25 XOF")).toBeInTheDocument();
    expect(screen.getByText(/VNC = coût d’acquisition − cumul des amortissements/)).toBeInTheDocument();
    expect(screen.getByText("48 mois")).toBeInTheDocument();
    expect(screen.getByText("Linéaire")).toBeInTheDocument();
    expect(screen.getByText("15/01/2026")).toBeInTheDocument();
  });

  it("passe de mois à année civile sans mélanger les dotations enregistrées et prévues", () => {
    panel();
    expect(screen.getByRole("radio", { name: "Mois" })).toBeChecked();
    expect(screen.getByText("2026-11")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Année civile" }));
    const table = screen.getByRole("table", { name: /Plan d’amortissement annuel/ });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent("Enregistrée");
    expect(rows[1]).toHaveTextContent("200,50");
    expect(rows[1]).toHaveTextContent("799,50");
    expect(rows[2]).toHaveTextContent("Prévision");
    expect(rows[2]).toHaveTextContent("100,25");
    expect(screen.queryByText("2026-11")).not.toBeInTheDocument();
    expect(screen.getByText(/consultation.*comptabilisation mensuelle/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Mois" }));
    expect(screen.getByText("2026-11")).toBeInTheDocument();
  });

  it("rend une erreur relançable sans afficher les lignes en cache comme un plan réussi", () => {
    mocks.error = true; panel();
    expect(screen.getByRole("alert")).toHaveTextContent("Plan serveur indisponible");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it("signale le chargement au lieu de présenter un plan vide", () => {
    mocks.loading = true; mocks.rows = []; panel();
    expect(screen.getByRole("status")).toHaveTextContent("Chargement du plan");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByText(/Aucune période/)).not.toBeInTheDocument();
  });

  it("distingue un plan chargé sans période d’un échec ou d’un chargement", () => {
    mocks.rows = []; panel();
    expect(screen.getByText(/Aucune période disponible/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("verrouille les montants et désactive la demande de plan sans droit financier", () => {
    panel(false);
    expect(mocks.requestedAsset).toBeUndefined();
    expect(screen.getByRole("alert")).toHaveTextContent(/montants.*réservé/i);
    expect(screen.queryByText(/1\s200,50/)).not.toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Année civile" })).not.toBeInTheDocument();
  });
});
