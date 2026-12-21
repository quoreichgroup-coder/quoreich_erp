import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import { FiscalCalendarPanel } from "@/components/FiscalCalendarPanel";

const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const calendar = {
  years: [{ id: "fy1", code: "2025", start_date: "2025-01-01", end_date: "2025-12-31", status: "open" }],
  periods: [{ code: "2025-01", period_no: 1, fiscal_year_id: "fy1" }],
  modules: [{ code: "GL", label: "Grand livre", is_ledger: true }],
  locks: [],
};
vi.mock("@/hooks/use-fiscal-calendar", () => ({
  useFiscalCalendar: () => ({ data: calendar, isLoading: false, isError: false, refetch: vi.fn() }),
  useFiscalCalendarAudit: () => ({ data: [], isLoading: false, isError: false }),
  useCreateFiscalYear: () => mutation, useOpenFiscalYear: () => mutation, useCloseFiscalYear: () => mutation,
  useSetPeriodStatus: () => mutation,
  useFiscalClosePreview: () => ({ data: null, isLoading: false }),
  useOpeningBalances: () => ({ data: [], isLoading: false }),
  useFiscalCloseSettings: () => ({ query: { data: { post_result_entry: true }, isLoading: false }, save: mutation }),
}));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: ["admin"], permissions: ["periods.close", "periods.reopen"] } }) }));
vi.mock("@/hooks/use-gl-books", () => ({ useGlDocumentSettings: () => ({ data: null }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));

afterEach(async () => { await i18n.changeLanguage("fr"); });

describe("FiscalCalendarPanel (anomalie A3)", () => {
  it("garde exactement les libellés français", () => {
    render(<FiscalCalendarPanel />);
    expect(screen.getByRole("heading", { name: "Exercices et périodes" })).toBeInTheDocument();
    expect(screen.getByText("Exercice 2025")).toBeInTheDocument();
    expect(screen.getByText("janv. 2025")).toBeInTheDocument();
    expect(screen.getByTestId("fiscal-close-all-2025-01")).toHaveTextContent("Clôturer la période");
    expect(screen.getByTestId("fiscal-preview-2025")).toHaveTextContent("Aperçu de clôture");
  });

  it("s'affiche en anglais dans l'interface anglaise", async () => {
    await i18n.changeLanguage("en");
    render(<FiscalCalendarPanel />);
    expect(screen.getByRole("heading", { name: "Fiscal years and periods" })).toBeInTheDocument();
    expect(screen.getByText("Fiscal year 2025")).toBeInTheDocument();
    expect(screen.getByText("Jan 2025")).toBeInTheDocument();
    expect(screen.getByTestId("fiscal-close-all-2025-01")).toHaveTextContent("Close the period");
    expect(screen.getByTestId("fiscal-preview-2025")).toHaveTextContent("Closing preview");
    expect(screen.queryByText(/Exercices et périodes|Clôturer la période/)).toBeNull();
  });
});
