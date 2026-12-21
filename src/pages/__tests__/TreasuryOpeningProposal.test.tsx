import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TreasuryMasterData from "@/pages/TreasuryMasterData";

const mutate = vi.fn();
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: any) => <div>{children}</div> }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["treasury.manage_accounts"], roles: [] } }) }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: [{ id: "g1", code: "521", name: "Banques", is_active: true, is_header: false }] }) }));
vi.mock("@/hooks/use-treasury-accounts", () => ({
  useTreasuryAccounts: () => ({ data: [], isPending: false, error: null }),
  useSetDefaultTreasuryAccount: () => ({ mutate: vi.fn() }),
  useSaveTreasuryAccount: () => ({ mutate, isPending: false }),
  useOpeningProposal: (_gl: string, _d: string, enabled: boolean) => ({ data: enabled ? -136800 : undefined, isLoading: false }),
  useTreasuryPrefixes: () => ({ data: { bank: ["52"], cash: ["57"], mobile_money: ["55"] }, isError: false }),
  setTreasuryAccountActive: vi.fn(),
}));

const ouvrir = () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><TreasuryMasterData /></MemoryRouter></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: /Ajouter un compte|Nouveau|Nouvelle|Créer/i }));
  fireEvent.change(screen.getByLabelText("Nom du compte *"), { target: { value: "BOA" } });
};

describe("ouverture d'un compte de trésorerie (V423)", () => {
  beforeEach(() => mutate.mockClear());

  it("reprend le solde du grand livre sans saisie", () => {
    ouvrir();
    expect(screen.getByLabelText("Solde d'ouverture")).toHaveValue(-136800);
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(mutate.mock.calls[0][0]).toMatchObject({ opening_balance: -136800, gl_account_id: "g1" });
  });

  it("garde le montant saisi, zéro compris, et signale la différence", () => {
    ouvrir();
    fireEvent.change(screen.getByLabelText("Solde d'ouverture"), { target: { value: "0" } });
    expect(screen.getByTestId("treasury-opening-proposal")).toHaveTextContent("concordance");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(mutate.mock.calls[0][0].opening_balance).toBe(0);
  });

  it("ne propose rien pour un compte en devise", () => {
    ouvrir();
    fireEvent.change(screen.getByLabelText("Devise"), { target: { value: "EUR" } });
    expect(screen.getByLabelText("Solde d'ouverture")).toHaveValue(0);
    expect(screen.queryByTestId("treasury-opening-proposal")).toBeNull();
  });
});
