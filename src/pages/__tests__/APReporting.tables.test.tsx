import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const q = <T,>(data: T) => ({ data, isPending: false, isError: false });
const NONE = vi.hoisted(() => [] as unknown[]);
const state = vi.hoisted(() => ({
  aging: [
    { kind: "invoice", supplier_id: "s1", supplier_name: "Garage du Faso", outstanding: 40000, days_overdue: 0 },
    { kind: "invoice", supplier_id: "s2", supplier_name: "Transit Abidjan", outstanding: 120000, days_overdue: 45 },
  ],
  invoices: [
    { id: "i1", supplier_id: "s1", supplier: { name: "Garage du Faso" }, invoice_number: "FF-1", invoice_date: "2026-03-01", due_date: "2026-03-31", approval_status: "approved", status: "open", subtotal: 1000, total: 1000, amount_paid: 0 },
    { id: "i2", supplier_id: "s2", supplier: { name: "Transit Abidjan" }, invoice_number: "FF-2", invoice_date: "2026-03-02", due_date: "2026-03-31", approval_status: "approved", status: "open", subtotal: 3000, total: 3000, amount_paid: 0 },
  ],
  lines: [{ invoice_id: "i1", expense_account_id: "a1", net_amount: 1000 }, { invoice_id: "i2", expense_account_id: "a2", net_amount: 3000 }],
  accounts: [{ id: "a1", code: "6241", name: "Entretien" }, { id: "a2", code: "6011", name: "Achats" }],
}));

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock("@/components/Withholding", () => ({ WithholdingStatement: () => null }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1" }), fetchTenantId: async () => "t-1" }));
vi.mock("@/hooks/use-gl-data", () => ({ useGLAccounts: () => q(state.accounts) }));
vi.mock("@/hooks/use-ap-payments", () => ({ useOpenInstallments: () => q([]) }));
vi.mock("@/hooks/use-ap-data", () => ({
  useAPAging: () => q(state.aging), useAPLedgerAt: () => q({ payable: 100000, payable_pending: 60000 }), useAPInvoices: () => q(state.invoices), useAPInvoiceLinesForAnalysis: () => q(state.lines), useSuppliers: () => q(NONE), useAPGeneralSettings: () => q(undefined),
}));
vi.mock("@/hooks/use-ar-data", () => ({ useReportTemplates: () => q(NONE), useSaveReportTemplate: () => ({ mutate: vi.fn() }), useDeleteReportTemplate: () => ({ mutate: vi.fn() }) }));

import APReporting from "@/pages/APReporting";

const digits = (e: Element | null) => (e?.textContent ?? "").replace(/\D/g, "");
beforeEach(() => { localStorage.clear(); render(<MemoryRouter><APReporting /></MemoryRouter>); });

describe("rapports fournisseurs : le total suit les lignes filtrées", () => {
  it("balance âgée : total du pied égal à la somme des tranches, puis au seul fournisseur filtré", async () => {
    const table = screen.getByRole("table", { name: "Balance âgée par fournisseur" });
    expect(digits(screen.getByTestId("ap-aging-total"))).toBe("160000");
    const foot = [...table.querySelectorAll("tfoot td")];
    expect(foot.slice(1, -2).reduce((s, c) => s + Number(digits(c)), 0)).toBe(160000);
    fireEvent.click(screen.getByTestId("grid-head-ap-aging-supplier"));
    fireEvent.change(document.getElementById("grid-filter-ap-aging-supplier")!, { target: { value: "garage" } });
    expect(digits(screen.getByTestId("ap-aging-total"))).toBe("40000");
    expect(table.querySelectorAll("tbody tr")).toHaveLength(1);
  });

  it("analyse par compte : une cellule de compte sans libellé ajouté, total en dernière ligne du corps", () => {
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Analyse par poste" }), { button: 0 });
    fireEvent.change(screen.getByLabelText("Début de la période"), { target: { value: "2026-01-01" } });
    fireEvent.change(screen.getByLabelText("Fin de la période"), { target: { value: "2026-12-31" } });
    const table = screen.getByRole("table", { name: "Analyse par compte de charge" });
    const rows = [...table.querySelectorAll("tbody tr")].map((r) => [...r.querySelectorAll("td")]);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r[0].textContent).slice(0, 2).every((t) => /^6(241|011)/.test(t ?? ""))).toBe(true);
    expect(rows[2][0].textContent).toBe("Total");
    expect(digits(rows[2][1])).toBe("4000");
    expect(within(table).getByRole("row", { name: /^Total/ })).toBeTruthy();
  });
});
