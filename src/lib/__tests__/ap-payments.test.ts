import { describe, expect, it } from "vitest";
import { installmentDate, mayApproveProposal, missingFields, readBankAnswers, termPayload, termProblem, termSchedule, type TermDraft } from "@/lib/ap-payments";
import { payableInstallments } from "@/lib/ap-payment-planning";

const draft = (o: Partial<TermDraft> = {}): TermDraft => ({ code: "A", label: "A", is_active: true, discount_pct: "", discount_days: "", lines: [{ percentage: "30", days: "0", end_of_month: false }, { percentage: "70", days: "60", end_of_month: true }], ...o });

describe("conditions de paiement (V625, V626)", () => {
  it("mêmes dates que la base, la plus proche d'abord", () => {
    expect(installmentDate("2031-01-10", 60, true)).toBe("2031-03-31");
    expect(installmentDate("2028-01-31", 29, false)).toBe("2028-02-29");
    expect(termSchedule({ lines: [{ percentage: 70, days: 60, end_of_month: true }, { percentage: 30, days: 0, end_of_month: false }] }, "2031-01-10"))
      .toEqual([{ percentage: 30, due: "2031-01-10" }, { percentage: 70, due: "2031-03-31" }]);
    expect(termSchedule(undefined, "2031-01-10")).toEqual([]);
  });
  it("refuse une somme différente de 100 et un escompte incomplet ; accepte trois tiers et la virgule", () => {
    expect(termProblem(draft())).toBeNull();
    expect(termProblem(draft({ code: " " }))).toBe("name");
    expect(termProblem(draft({ lines: [{ percentage: "99", days: "0", end_of_month: false }] }))).toBe("total");
    expect(termProblem(draft({ lines: [{ percentage: "100", days: "", end_of_month: false }] }))).toBe("line");
    expect(termProblem(draft({ lines: ["33,3333", "33,3333", "33,3334"].map((percentage) => ({ percentage, days: "30", end_of_month: false })) }))).toBeNull();
    expect(termProblem(draft({ discount_pct: "2" }))).toBe("discount");
    expect(termPayload(draft({ discount_pct: "1,5", discount_days: "10" }))).toMatchObject({ discount_pct: 1.5, discount_days: 10 });
  });
});

describe("approbation d'un paiement groupé (V627)", () => {
  const p = { created_by: "a", edited_by: ["b"] };
  it("suit la règle de la société", () => {
    expect([mayApproveProposal(p, "a", undefined), mayApproveProposal(p, "b", undefined), mayApproveProposal(p, "c", undefined)]).toEqual([false, false, true]);
    expect([mayApproveProposal(p, "a", "author"), mayApproveProposal(p, "b", "author"), mayApproveProposal(p, "a", "none")]).toEqual([false, true, true]);
    expect(mayApproveProposal(p, undefined, "none")).toBe(false);
  });
});

describe("réponse de la banque lue dans un fichier (V628)", () => {
  const refs = ["PP-2026-0001-001", "PP-2026-0001-002", "PP-2026-0001-003"];
  it("trouve les colonnes, garde le motif, laisse sans réponse ce qui n'est pas compris", () => {
    const { answers, unknown } = readBankAnswers({ headers: ["Ref donneur", "Montant", "Statut", "Motif"], records: [
      { "Ref donneur": "pp-2026-0001-001 ", Montant: "10", Statut: "EXÉCUTÉ", Motif: "" },
      { "Ref donneur": refs[1], Montant: "20", Statut: "Rejeté", Motif: "Compte clos" },
      { "Ref donneur": refs[2], Montant: "30", Statut: "En cours", Motif: "" },
      { "Ref donneur": "AUTRE", Montant: "40", Statut: "Payé", Motif: "" }] }, refs);
    expect(answers).toEqual({ [refs[0]]: { status: "paid", reason: "" }, [refs[1]]: { status: "rejected", reason: "Compte clos" } });
    expect(unknown).toBe(2);
  });
  it("« non payé », « unpaid » et « not executed » sont des rejets", () => {
    for (const state of ["Non payé", "Unpaid", "Not executed", "Paiement rejeté"])
      expect(readBankAnswers({ headers: ["r", "status"], records: [{ r: refs[0], status: state }] }, refs).answers[refs[0]]).toEqual({ status: "rejected", reason: state });
  });
  it("sans colonne de références, rien n'est deviné", () => {
    expect(readBankAnswers({ headers: ["Nom", "Statut"], records: [{ Nom: "X", Statut: "Payé" }] }, refs)).toEqual({ answers: {}, unknown: 1 });
  });
  it("le modèle exige le compte, le montant et la référence", () => {
    expect(missingFields([{ header: "M", field: "amount" }, { header: "R", value: "reference" }])).toEqual(["bank_account", "reference"]);
  });
});

it("planification : une ligne par échéance, à sa date", () => {
  const n = { invoice_id: "i", invoice_number: "F1", supplier_id: "s", amount: 1, settled: 0, currency: null, status: "open", approval_status: "approved" };
  expect(payableInstallments([{ ...n, installment_no: 2, due_date: "2026-12-31", outstanding: 70 }, { ...n, installment_no: 1, due_date: "2026-12-01", outstanding: 30 }], [{ id: "i", supplier: { name: "S" } }])
    .map((r) => [r.due_date, r.outstanding, r.supplier_name])).toEqual([["2026-12-01", 30, "S"], ["2026-12-31", 70, "S"]]);
});
