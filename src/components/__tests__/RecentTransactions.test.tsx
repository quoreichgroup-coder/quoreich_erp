import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const journal = vi.hoisted(() => ({ result: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-journal-data", () => ({ useJournalEntries: () => journal.result }));
vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));
import { RecentTransactions } from "@/components/RecentTransactions";
import { i18n } from "@/i18n";

const entry = { id: "e1", entry_number: "OD-2026-000001", entry_date: "2026-02-05", description: null, source: "manual", status: "draft",
  approval_status: "submitted", lines: [{ debit: 1500, credit: 0 }, { debit: 0, credit: 1500 }] };

describe("dernières écritures comptables", () => {
  afterEach(async () => { await act(async () => { await i18n.changeLanguage("fr"); }); });

  it("traduit statut et origine, et nomme la devise", async () => {
    journal.result = { data: [entry], isLoading: false, error: null };
    render(<RecentTransactions />);
    expect(await screen.findByRole("table", { name: "Dernières écritures comptables" })).toBeInTheDocument();
    expect(screen.getByText("05/02/2026")).toBeInTheDocument();
    expect(screen.getByText("Saisie manuelle")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Débit (XOF)" })).toBeInTheDocument();
    expect(screen.queryByText("draft")).toBeNull();
    await act(async () => { await i18n.changeLanguage("en"); });
    expect(await screen.findByRole("table", { name: "Latest journal entries" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Debit (XOF)" })).toBeInTheDocument();
  });

  it("un échec de lecture ne s'affiche pas comme « aucune écriture »", async () => {
    journal.result = { data: undefined, isLoading: false, error: new Error("x") };
    render(<RecentTransactions />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Écritures non chargées");
    expect(screen.queryByText("Aucune écriture")).toBeNull();
  });
});
