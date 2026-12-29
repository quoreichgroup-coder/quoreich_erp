import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FiscalCalendarPanel } from "@/components/FiscalCalendarPanel";

const { reopen, prompt, access } = vi.hoisted(() => ({ reopen: vi.fn(), prompt: vi.fn(), access: { permissions: [] as string[] } }));
const mutation = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const annee = (code: string, status: string) => ({ id: `fy${code}`, code, start_date: `${code}-01-01`, end_date: `${code}-12-31`, status });
const calendar = {
  years: [annee("2024", "closed"), annee("2025", "closed"), annee("2026", "open")], periods: [], locks: [],
  modules: [{ code: "GL", label: "Grand livre", is_ledger: true }],
};
vi.mock("@/hooks/use-fiscal-calendar", () => ({
  useFiscalCalendar: () => ({ data: calendar, isLoading: false, isError: false, refetch: vi.fn() }),
  useFiscalCalendarAudit: () => ({ data: [], isLoading: false, isError: false }),
  useCreateFiscalYear: () => mutation, useOpenFiscalYear: () => mutation, useCloseFiscalYear: () => mutation, useSetPeriodStatus: () => mutation,
  useReopenFiscalYear: () => ({ mutate: reopen, isPending: false }),
  useFiscalClosePreview: () => ({ data: null, isLoading: false }), useOpeningBalances: () => ({ data: [], isLoading: false }),
  useFiscalCloseSettings: () => ({ query: { data: { post_result_entry: true, reopen_second_person: true }, isLoading: false }, save: mutation }),
}));
vi.mock("@/lib/app-dialogs", async (original) => ({ ...(await original<object>()), appPrompt: prompt }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [], permissions: access.permissions } }) }));
vi.mock("@/hooks/use-gl-books", () => ({ useGlDocumentSettings: () => ({ data: null }) }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));

describe("réouverture d'un exercice clos (V541)", () => {
  beforeEach(() => { reopen.mockReset(); prompt.mockReset(); access.permissions = ["periods.close", "periods.reopen_year"]; });

  it("se propose sur le dernier exercice clos seulement, et avec le droit réservé", () => {
    const { unmount } = render(<FiscalCalendarPanel />);
    expect(screen.getByTestId("fiscal-reopen-2025")).toBeInTheDocument();
    expect(screen.queryByTestId("fiscal-reopen-2024")).toBeNull();
    expect(screen.queryByTestId("fiscal-reopen-2026")).toBeNull();
    unmount();
    access.permissions = ["periods.close", "periods.reopen"];
    render(<FiscalCalendarPanel />);
    expect(screen.queryByTestId("fiscal-reopen-2025")).toBeNull();
  });

  it("ne demande rien au serveur sans motif", async () => {
    prompt.mockResolvedValueOnce("   ").mockResolvedValueOnce(" Facture oubliée ");
    render(<FiscalCalendarPanel />);
    fireEvent.click(screen.getByTestId("fiscal-reopen-2025"));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(reopen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("fiscal-reopen-2025"));
    await waitFor(() => expect(reopen).toHaveBeenCalledWith({ id: "fy2025", reason: "Facture oubliée" }));
  });
});
