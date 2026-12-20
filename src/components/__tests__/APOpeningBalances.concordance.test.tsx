import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const glRef = vi.hoisted(() => ({ value: null as unknown, isError: false }));

vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["ap.opening_import"] } }) }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
const apGeneral = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/hooks/use-ap-data", () => ({ useAPAging: () => ({ data: [] }), useAPPayableLedger: () => ({ data: 0 }), useAPGeneralSettings: () => ({ data: apGeneral.value }) }));
vi.mock("@/hooks/use-ap-opening", () => ({
  useAPOpeningBatches: () => ({ data: [], isPending: false }),
  useAPOpeningBatchInvoices: () => ({ data: [], isPending: false }),
  useCancelAPOpeningBatch: () => ({ mutate: vi.fn(), isPending: false }),
  useImportAPOpening: () => ({ mutate: vi.fn(), isPending: false }),
  useGlOpeningReference: () => ({ data: glRef.value, isError: glRef.isError }),
}));
vi.mock("@/components/GlOpeningConcordance", () => ({
  GlOpeningConcordance: ({ balanceDate, importId }: { balanceDate: string; importId: string | null }) =>
    <div data-testid="concordance">{balanceDate}|{importId ?? "-"}</div>,
}));

import { APOpeningBalances } from "@/components/APOpeningBalances";

describe("reprise des dettes fournisseurs et reprise des soldes GL (C-1)", () => {
  it("propose la date des soldes repris au grand livre et lit la concordance de cette reprise", () => {
    glRef.value = { balanceDate: "2026-12-31", importId: "imp-1" }; glRef.isError = false;
    render(<APOpeningBalances />);
    expect((screen.getByLabelText("Date de reprise") as HTMLInputElement).value).toBe("2026-12-31");
    expect(screen.getByTestId("concordance").textContent).toBe("2026-12-31|imp-1");
  });

  it("garde la date choisie par l'utilisateur et permet de revenir à celle du grand livre", () => {
    glRef.value = { balanceDate: "2026-12-31", importId: "imp-1" }; glRef.isError = false;
    render(<APOpeningBalances />);
    const input = screen.getByLabelText("Date de reprise") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2027-01-01" } });
    expect(input.value).toBe("2027-01-01");
    fireEvent.click(screen.getByRole("button", { name: "reprendre cette date" }));
    expect(input.value).toBe("2026-12-31");
  });

  it("sans reprise GL (ou sans module GL), garde la date du jour, sans concordance ni alerte", () => {
    glRef.value = null; glRef.isError = false;
    render(<APOpeningBalances />);
    const today = new Date().toISOString().slice(0, 10);
    expect((screen.getByLabelText("Date de reprise") as HTMLInputElement).value).toBe(today);
    expect(screen.queryByTestId("concordance")).toBeNull();
    expect(screen.queryByTestId("ap-opening-gl-date-hidden")).toBeNull();
  });

  it("signale une date GL illisible au lieu de proposer aujourd'hui en silence", () => {
    glRef.value = null; glRef.isError = true;
    render(<APOpeningBalances />);
    expect(screen.getByTestId("ap-opening-gl-date-hidden").textContent).toContain("illisible");
  });

  it("signale une date différente de celle du grand livre, sauf si le paramètre la laisse libre", () => {
    glRef.value = { balanceDate: "2026-12-31", importId: "imp-1" }; glRef.isError = false;
    apGeneral.value = {};
    const { unmount } = render(<APOpeningBalances />);
    const input = screen.getByLabelText("Date de reprise") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "2027-01-01" } });
    expect(screen.queryByTestId("ap-opening-date-refused")).toBeNull();
    fireEvent.change(input, { target: { value: "2027-01-05" } });
    expect(screen.getByTestId("ap-opening-date-refused")).toBeTruthy();
    unmount();
    apGeneral.value = { opening_date_from_gl: false };
    render(<APOpeningBalances />);
    fireEvent.change(screen.getByLabelText("Date de reprise"), { target: { value: "2027-01-05" } });
    expect(screen.queryByTestId("ap-opening-date-refused")).toBeNull();
    apGeneral.value = {};
  });
});
