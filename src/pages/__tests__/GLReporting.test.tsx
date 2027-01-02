import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BalanceRow } from "@/lib/gl-books";

const balance = vi.hoisted(() => ({ calls: [] as unknown[][], result: {} as Record<string, unknown> }));
const exported = vi.hoisted(() => vi.fn());

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/RequireModule", () => ({ RequireModule: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("@/components/GLBooks", () => ({ GeneralBalancePanel: () => <p>balance générale</p>, GeneralLedgerPanel: () => null }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));
vi.mock("@/lib/table-export", () => ({ exportTable: exported }));
vi.mock("@/hooks/use-gl-books", () => ({
  useCurrentExercise: () => ({ data: { start_date: "2025-07-01", end_date: "2026-06-30" }, isPending: false }),
  useGlBalance: (...args: unknown[]) => { balance.calls.push(args); return balance.result; },
}));
import GLReporting from "@/pages/GLReporting";

const row = (code: string, account_type: string, period_debit: number, period_credit: number, opening = 0): BalanceRow => {
  const closing = opening + period_debit - period_credit;
  return { account_id: code, code, name: `Compte ${code}`, account_type, opening_debit: Math.max(opening, 0), opening_credit: Math.max(-opening, 0),
    period_debit, period_credit, closing_debit: Math.max(closing, 0), closing_credit: Math.max(-closing, 0) };
};
const rows = [row("521", "asset", 500, 0, 1000), row("101", "equity", 0, 0, -1000), row("701", "revenue", 0, 500)];

const open = async (tab: string) => {
  render(<MemoryRouter><GLReporting /></MemoryRouter>);
  await userEvent.click(await screen.findByRole("tab", { name: tab }));
};

describe("rapports du grand livre : compte de résultat et bilan par période", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 1, 15) });
    balance.calls.length = 0;
    balance.result = { data: rows, isPending: false, error: null };
    exported.mockClear();
    return () => { vi.useRealTimers(); };
  });

  it("ne lit aucun solde avant l'ouverture d'un état", async () => {
    render(<MemoryRouter><GLReporting /></MemoryRouter>);
    expect(await screen.findByText("balance générale")).toBeInTheDocument();
    expect(balance.calls).toEqual([]);
  });

  it("compte de résultat : de l'ouverture de l'exercice à la fin du mois, sans la clôture, dates dans le titre et l'export", async () => {
    await open("Compte de résultat");
    expect(balance.calls.at(-1)).toEqual(["2025-07-01", "2026-02-28", false]);
    expect(screen.getByRole("table", { name: "Compte de résultat du 01/07/2025 au 28/02/2026" })).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("btn-export-gl-1"));
    expect(exported.mock.calls[0].slice(3)).toEqual(["compte-de-resultat-par-comptes-2025-07-01-2026-02-28", "Compte de résultat par comptes du 01/07/2025 au 28/02/2026"]);
  });

  it("bilan : clôture comprise, résultat non clôturé affiché et équilibre", async () => {
    await open("Bilan");
    expect(balance.calls.at(-1)).toEqual(["2025-07-01", "2026-02-28", true]);
    expect(screen.getByRole("heading", { name: "Bilan au 28/02/2026" })).toBeInTheDocument();
    expect(within(screen.getByTestId("gl-open-result")).getByText("500")).toBeInTheDocument();
    expect(screen.getByText(/✓ Équilibré/)).toBeInTheDocument();
  });

  it("période inversée ou vide : message clair, puis Réinitialiser rétablit l'exercice en cours", async () => {
    await open("Bilan");
    const debut = screen.getByLabelText("Période début");
    fireEvent.change(debut, { target: { value: "2026-05" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Le mois de début est après le mois de fin");
    fireEvent.change(debut, { target: { value: "" } });
    expect(screen.getByRole("alert")).toHaveTextContent("Choisissez le mois de début");
    expect(balance.calls.at(-1)).toEqual(["", "", true]);
    await userEvent.click(screen.getByRole("button", { name: "Réinitialiser" }));
    expect(debut).toHaveValue("2025-07");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("chargement et erreur restent dans l'onglet", async () => {
    balance.result = { data: undefined, isPending: true, error: null };
    await open("Bilan");
    expect(screen.getByRole("status")).toHaveTextContent("Chargement des soldes");
    balance.result = { data: undefined, isPending: false, error: new Error("délai dépassé") };
    await userEvent.click(screen.getByRole("tab", { name: "Compte de résultat" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Soldes non chargés : délai dépassé");
    expect(screen.getByLabelText("Période fin")).toBeInTheDocument();
  });
});
