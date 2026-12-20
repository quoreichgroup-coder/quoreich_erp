import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const glImports = vi.hoisted(() => ({ value: [] as unknown[] }));
const perms = vi.hoisted(() => ({ value: ["ap.opening_import", "accounting.import"] }));

vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: perms.value } }) }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-ap-data", () => ({ useAPAging: () => ({ data: [] }), useAPPayableLedger: () => ({ data: 0 }) }));
vi.mock("@/hooks/use-ap-opening", () => ({
  useAPOpeningBatches: () => ({ data: [], isPending: false }),
  useAPOpeningBatchInvoices: () => ({ data: [], isPending: false }),
  useCancelAPOpeningBatch: () => ({ mutate: vi.fn(), isPending: false }),
  useImportAPOpening: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-gl-opening", () => ({ useGlOpeningImports: () => ({ data: glImports.value }) }));
vi.mock("@/components/GlOpeningConcordance", () => ({
  GlOpeningConcordance: ({ balanceDate, importId }: { balanceDate: string; importId: string | null }) =>
    <div data-testid="concordance">{balanceDate}|{importId ?? "-"}</div>,
}));

import { APOpeningBalances } from "@/components/APOpeningBalances";

describe("reprise des dettes fournisseurs et reprise des soldes GL (C-1)", () => {
  it("propose la date des soldes repris au grand livre et lit la concordance de cette reprise", () => {
    glImports.value = [{ id: "imp-1", balance_date: "2026-12-31", status: "validated", created_at: "2027-01-02T00:00:00Z" }];
    render(<APOpeningBalances />);
    expect((screen.getByLabelText("Date de reprise") as HTMLInputElement).value).toBe("2026-12-31");
    expect(screen.getByTestId("concordance").textContent).toBe("2026-12-31|imp-1");
  });

  it("garde la date choisie par l'utilisateur et permet de revenir à celle du grand livre", () => {
    glImports.value = [{ id: "imp-1", balance_date: "2026-12-31", status: "validated", created_at: "2027-01-02T00:00:00Z" }];
    render(<APOpeningBalances />);
    const input = screen.getByLabelText("Date de reprise") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2027-01-01" } });
    expect(input.value).toBe("2027-01-01");
    fireEvent.click(screen.getByRole("button", { name: "reprendre cette date" }));
    expect(input.value).toBe("2026-12-31");
  });

  it("sans reprise GL, garde la date du jour et lit la concordance à cette date", () => {
    glImports.value = [];
    render(<APOpeningBalances />);
    const today = new Date().toISOString().slice(0, 10);
    expect((screen.getByLabelText("Date de reprise") as HTMLInputElement).value).toBe(today);
    expect(screen.getByTestId("concordance").textContent).toBe(`${today}|-`);
  });

  it("signale que la date GL n'est pas visible avec le seul droit de reprise des dettes", () => {
    glImports.value = [];
    perms.value = ["ap.opening_import"];
    render(<APOpeningBalances />);
    expect(screen.getByTestId("ap-opening-gl-date-hidden").textContent).toContain("non visible avec vos droits");
    perms.value = ["ap.opening_import", "accounting.import"];
  });
});
