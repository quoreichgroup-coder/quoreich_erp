import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { CommercialLinesEditor, CommercialTotals } from "../CommercialLinesEditor";

vi.mock("@/hooks/use-tenant-currency", () => ({ useTenantCurrency: () => "XOF" }));

it("renders the exact line, subtotal, VAT and tax-inclusive total", () => {
  const taxCodes = [{ id: "t18", code: "TVA18", name: "TVA 18 %", rate: 18, active: true }];
  const lines = [
    { description: "Grand prix", quantity: "1", unitPrice: "90071992547409.91", discountPct: "", taxCodeId: "t18" },
    { description: "Petits prix", quantity: "8", unitPrice: "0.125", discountPct: "", taxCodeId: "" },
  ];
  render(<>
    <CommercialLinesEditor lines={lines} taxCodes={taxCodes} onChange={() => {}} />
    <CommercialTotals lines={lines} taxCodes={taxCodes} testId="commercial-totals" currency="EUR" />
  </>);
  // « HT » : libellé de la fiche sur téléphone, masqué à l'écran sur ordinateur.
  expect(within(screen.getByTestId("invoice-line-1")).getAllByRole("cell")[5].textContent?.replace(/\s/g, "")).toBe("HT90071992547409,91");
  const totals = screen.getByTestId("commercial-totals").textContent?.replace(/\s/g, "");
  expect(totals).toContain("90071992547410,91EUR");
  expect(totals).toContain("16212958658533,78EUR");
  expect(totals).toContain("106284951205944,69EUR");
});
