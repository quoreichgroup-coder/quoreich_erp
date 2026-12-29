import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: ["ar.opening_import"] } }) }));
vi.mock("@/hooks/use-exchange-rates", () => ({ useBaseCurrency: () => "XOF" }));
vi.mock("@/hooks/use-ar-data", () => ({
  useARAgingAt: () => ({ data: [{ kind: "invoice", outstanding: 300 }, { kind: "advance", outstanding: -50 }] }),
  useARLedgerAt: () => ({ data: { receivable: 300, receivable_pending: 0, advances: 50, advances_pending: 0 } }),
  useARGeneralSettings: () => ({ data: {} }),
}));
vi.mock("@/hooks/use-ap-opening", () => ({
  useAROpeningBatches: () => ({ data: [], isPending: false }),
  useAROpeningBatchInvoices: () => ({ data: [], isPending: false }),
  useCancelAROpeningBatch: () => ({ mutate: vi.fn(), isPending: false }),
  useImportAROpening: () => ({ mutate: vi.fn(), isPending: false }),
  useGlOpeningReference: () => ({ data: { balanceDate: "2026-12-31", importId: "imp-1" }, isError: false }),
}));
vi.mock("@/components/GlOpeningConcordance", () => ({
  GlOpeningConcordance: ({ kind }: { kind: string }) => <div data-testid="concordance">{kind}</div>,
}));

import { AROpeningBalances } from "@/components/AROpeningBalances";

it("reprise des créances : date du grand livre, concordance clients et acomptes comptés des deux côtés (V543)", () => {
  render(<AROpeningBalances />);
  expect(screen.getByRole("heading", { name: "Reprise des créances clients" })).toBeInTheDocument();
  expect((screen.getByLabelText("Date de reprise") as HTMLInputElement).value).toBe("2026-12-31");
  expect(screen.getByTestId("concordance").textContent).toBe("ar");
  expect(screen.getByTestId("ar-opening-reconciliation").querySelector(".text-success")).not.toBeNull();
});
