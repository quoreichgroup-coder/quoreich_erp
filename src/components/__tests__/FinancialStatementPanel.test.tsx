import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ apiGet: vi.fn() }));
vi.mock("@/api/client", () => ({ apiGet: mocks.apiGet, isApiEnabled: () => true }));
vi.mock("@/integrations/supabase/client", () => {
  const q: any = { select: () => q, eq: () => q, in: () => q, gte: () => q, lte: () => q };
  return { supabase: { from: () => q } };
});
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1" }) }));
vi.mock("@/hooks/use-gl-books", () => ({ useCurrentExercise: () => ({ data: { start_date: "2026-01-01", end_date: "2026-12-31" } }), useGlDocumentSettings: () => ({ data: null }) }));

import { FinancialStatementPanel } from "@/components/FinancialStatementPanel";

// Un modèle d'un autre référentiel : ni ses codes ni ceux de ses rubriques de contrôle n'existent dans l'écran (V422).
const layouts = [
  { code: "FLUX_AUTRE", name: "Flux d'un autre référentiel", kind: "cashflow", controls: { cash: "K0", non_cash: "K7", unclassified: "K8", gap: "K9" } },
  { code: "CR_SYSCOHADA", name: "Compte de résultat", kind: "income", controls: {} },
];

describe("états financiers sans code en dur (V422)", () => {
  beforeEach(() => {
    mocks.apiGet.mockImplementation(async (url: string) => {
      if (url.endsWith("/report-layouts")) return layouts;
      if (url.endsWith("/company")) return { currency: "XOF" };
      if (url.includes("/count")) return 0;
      if (url.includes("/cash-flow-details")) return [{ line_code: "K8", account_code: "9999", account_name: "Compte non classé", side: "debit", amount: -40 }];
      if (url.includes("layout=FLUX_AUTRE")) return [{ line_code: "K8", label: "Non classé", line_order: 1, kind: "detail", amount: -40 }];
      return [{ line_code: "TA", label: "Ventes", line_order: 1, kind: "detail", amount: 10 }];
    });
  });

  it("ouvre le compte de résultat, puis reconnaît les contrôles d'un tableau des flux par leur rôle", async () => {
    render(<MemoryRouter><QueryClientProvider client={new QueryClient()}><FinancialStatementPanel /></QueryClientProvider></MemoryRouter>);
    expect(await screen.findByText("Ventes")).toBeInTheDocument();
    fireEvent.change(document.getElementById("fs-layout")!, { target: { value: "FLUX_AUTRE" } });
    expect(await screen.findByTestId("cash-flow-controls")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/9999 — Compte non classé/)).toBeInTheDocument());
    expect(mocks.apiGet).toHaveBeenCalledWith(expect.stringContaining("cash-flow-details?layout=FLUX_AUTRE"));
  });
});
