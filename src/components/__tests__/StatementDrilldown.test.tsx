import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({ ledger: vi.fn(), exportTable: vi.fn() }));

vi.mock("@/lib/table-export", () => ({ exportTable: mocks.exportTable }));
vi.mock("@/hooks/use-statement-drilldown", () => ({
  useStatementAccounts: () => ({ isPending: false, isError: false, data: [
    { account_id: "a701", account_code: "701", account_name: "Ventes", side: null, amount: 100000 },
    { account_id: "a601", account_code: "601", account_name: "Achats", side: null, amount: -60000 },
  ] }),
}));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => ({ data: [] }) }));
vi.mock("@/hooks/use-gl-books", () => ({
  useGlLedger: (...a: unknown[]) => { mocks.ledger(...a); return { isLoading: false, error: null, data: [
    { account_id: "a701", code: "701", name: "Ventes", line_kind: "line", entry_id: "e-1", entry_date: "2044-03-10", piece_number: "VT-2044-000001",
      journal_code: "VT", source: "ar_invoice", label: "Facture F-1", debit: 0, credit: 100000, balance: -100000 },
  ] }; },
}));

import { StatementDrilldown } from "../StatementDrilldown";

afterEach(cleanup);

const open = () => render(<MemoryRouter><StatementDrilldown layout="CR_SYSCOHADA" layoutName="Compte de résultat SYSCOHADA"
  line={{ line_code: "XI", label: "RÉSULTAT NET", amount: 40000 }} from="2044-01-01" ledgerFrom="2044-01-01" to="2044-12-31" currency="XOF" onClose={() => undefined} /></MemoryRouter>);

describe("StatementDrilldown (V367)", () => {
  it("liste les comptes de la rubrique et leur total, égal au montant affiché", () => {
    open();
    expect(screen.getAllByTestId("drill-account")).toHaveLength(2);
    expect(screen.getByTestId("drill-total").textContent?.replace(/\s/g, "")).toBe("40000");
  });

  it("descend du compte à ses écritures puis à la pièce, et revient", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "701" }));
    expect(mocks.ledger).toHaveBeenLastCalledWith("2044-01-01", "2044-12-31", "a701", false);
    const line = screen.getByTestId("drill-ledger-line");
    expect(within(line).getByRole("link", { name: "VT-2044-000001" })).toHaveAttribute("href", "/journal/transactions?entry=e-1");
    fireEvent.click(screen.getByRole("button", { name: /Comptes de la rubrique/ }));
    expect(screen.getAllByTestId("drill-account")).toHaveLength(2);
  });

  it("exporte les comptes de la rubrique dans le format choisi", () => {
    open();
    fireEvent.click(screen.getByTestId("btn-export-drill-accounts-xlsx"));
    expect(mocks.exportTable.mock.calls[0][0]).toBe("xlsx");
    expect(mocks.exportTable.mock.calls[0][1]).toEqual([
      { compte: "701", intitule: "Ventes", sens: "", montant: 100000 }, { compte: "601", intitule: "Achats", sens: "", montant: -60000 }]);
  });
});
