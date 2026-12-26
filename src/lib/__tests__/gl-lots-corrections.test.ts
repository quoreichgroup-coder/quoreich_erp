import { describe, expect, it } from "vitest";
import { emissionOrder } from "@/lib/ar-emission-order";
import { bookedEntries, lotSummary } from "@/lib/gl-lots";

describe("émission groupée des factures (audit 66, E2)", () => {
  it("suit la date de facture puis l'ordre de saisie, jamais l'ordre de la liste", () => {
    // Ordre de l'écran : la plus récente d'abord.
    const liste = [
      { id: "d", invoice_date: "2026-12-21", created_at: "2026-12-21T09:00:00Z" },
      { id: "c", invoice_date: "2026-12-03", created_at: "2026-12-20T09:00:00Z" },
      { id: "b", invoice_date: "2026-12-08", created_at: "2026-12-08T09:00:00Z" },
      { id: "a", invoice_date: "2026-12-03", created_at: "2026-12-03T09:00:00Z" },
    ];
    expect(emissionOrder(liste)).toEqual(["a", "c", "b", "d"]);
    expect(liste.map((i) => i.id)).toEqual(["d", "c", "b", "a"]);
  });
});

describe("écritures d'un lot du grand livre (audit 66, E4 et E5)", () => {
  const e = (status: string, debit: number) => ({ status, lines: [{ debit, credit: 0 }, { debit: 0, credit: debit }] });
  // Une écriture regroupée de 1 500, ses deux origines, une pièce en attente et une annulée.
  const lot = [e("posted", 1500), e("consolidated", 1000), e("consolidated", 500), e("pending", 700), e("cancelled", 90), e("reversed", 40)];

  it("ne compte pas deux fois une écriture regroupée et ses origines", () => {
    expect(lotSummary(lot)).toEqual({ booked: 2, debit: 1540, pending: 1, pendingDebit: 700, drafts: 0 });
  });
  it("n'imprime au journal que les écritures des livres et les brouillons signalés", () => {
    expect(bookedEntries([...lot, e("draft", 5)]).map((x) => x.status)).toEqual(["posted", "reversed", "draft"]);
  });
});
