import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { GLBatchesByModule, GLBatchHistory, GLPostingKPIs, type GLBatch } from "@/components/GLPostingConfig";

const lot = (extra: Partial<GLBatch>): GLBatch => ({
  id: "LOT-VT-2025-03", period: "2025-03", module: "AR", journalLabel: "Ventes", pieces: "VT-2025-000001 → VT-2025-000002", entries: 2, pending: 0, drafts: 0,
  totalDebit: 1_180_000, totalCredit: 1_180_000, journal: "VT", closed: true, ...extra,
});
const lots = [lot({}), lot({ id: "LOT-BQ-2025-04", period: "2025-04", module: "Treasury", journal: "BQ", journalLabel: "Banque", entries: 3, totalDebit: 20_000, closed: false })];

describe("lots du grand livre", () => {
  it("montre la période et sa clôture, sans statut de validation", () => {
    render(<GLBatchHistory batches={lots} />, { wrapper: MemoryRouter });
    const table = screen.getByRole("table", { name: "Lots comptables" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent))
      .toEqual(["N° de lot", "Période", "Journal", "Pièces", "Écritures", "En attente", "Brouillons", "Total débit", "Total crédit", "Clôture"]);
    expect(screen.queryByText(/Validé|Rejeté|Contre-passer|Comptabiliser/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Filtrer les lots par état de la période"), { target: { value: "open" } });
    expect(within(table).queryByText("LOT-VT-2025-03")).toBeNull();
    expect(within(table).getByText("LOT-BQ-2025-04")).toBeInTheDocument();
  });

  it("additionne lots, écritures et montants, sans aucun bouton d'action", () => {
    render(<><GLPostingKPIs batches={lots} /><GLBatchesByModule byModule={{ AR: [lots[0]], Treasury: [lots[1]] }} /></>);
    expect(screen.getByTestId("gl-batch-kpis").textContent?.replace(/\s/g, "")).toContain("1200000");
    const total = screen.getByRole("row", { name: /^Total/ });
    expect(within(total).getAllByRole("cell").map((c) => c.textContent?.replace(/\s/g, ""))).toEqual(["Total", "2", "5", "1200000"]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("ouvre un lot par son numéro et montre ses écritures en attente de transfert", () => {
    render(<GLBatchHistory batches={[lot({ entries: 0, pending: 4, drafts: 2, pieces: null, totalDebit: 0, totalCredit: 0 })]} />, { wrapper: MemoryRouter });
    expect(screen.getByRole("link", { name: "Ouvrir le lot LOT-VT-2025-03" })).toHaveAttribute("href", "/journal/transactions?lot=LOT-VT-2025-03");
    const row = screen.getByRole("row", { name: /LOT-VT-2025-03/ });
    expect(within(row).getByTestId("batch-pending")).toHaveTextContent("4");
    // Un lot qui ne contient que des brouillons ne se lit plus comme vide.
    expect(within(row).getByTestId("batch-drafts")).toHaveTextContent("2");
  });
});
