import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GLBatchHistory, type GLBatch } from "@/components/GLPostingConfig";

const lot: GLBatch = {
  id: "LOT-VT-2025-03", date: "2025-03-31", module: "AR", type: "Ventes · VT-2025-000001 → VT-2025-000001", entries: 1,
  totalDebit: 1_180_000, totalCredit: 1_180_000, journal: "VT", status: "Posted", createdBy: "Système", approvedBy: "Période clôturée",
};

describe("GLBatchHistory (anomalie A5)", () => {
  it("affiche des en-têtes et un statut en français", () => {
    render(<GLBatchHistory batches={[lot]} readOnly />);
    const table = screen.getByRole("table", { name: "Lots comptables" });
    for (const header of ["N° de lot", "Écritures", "Total débit", "Total crédit", "Créé par", "Statut"]) {
      expect(within(table).getByRole("columnheader", { name: header })).toBeInTheDocument();
    }
    expect(within(table).queryByText(/Batch ID|Entries|Created By|^Posted$/)).toBeNull();
    expect(within(table).getByText("Comptabilisé")).toBeInTheDocument();
    expect(within(table).getByText("Période clôturée")).toBeInTheDocument();
  });
});
