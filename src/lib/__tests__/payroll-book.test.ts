import { describe, expect, it } from "vitest";
import { buildPayrollBook, postingByAccount } from "../payroll-book";

describe("livre de paie", () => {
  const lines = [
    { employee_id: "e1", code_snapshot: "BASE", label_snapshot: "Salaire de base", kind: "earning" as const, amount: 500000 },
    { employee_id: "e1", code_snapshot: "CNSS", label_snapshot: "CNSS salarié", kind: "deduction" as const, amount: 27500.5 },
    { employee_id: "e1", code_snapshot: "CNSS", label_snapshot: "CNSS employeur", kind: "employer_charge" as const, amount: 80000 },
    { employee_id: "e2", code_snapshot: "BASE", label_snapshot: "Salaire de base", kind: "earning" as const, amount: "300000" },
    { employee_id: "e2", code_snapshot: "PANIER", label_snapshot: "Prime de panier", kind: "earning" as const, amount: 15000 },
    { employee_id: "e2", code_snapshot: "PANIER", label_snapshot: "Prime de panier", kind: "earning" as const, amount: 5000 },
  ];

  it("met une ligne par salarié et une colonne par rubrique, gains puis retenues puis charges patronales", () => {
    const book = buildPayrollBook(lines);
    expect(book.columns.map((c) => c.key)).toEqual(["earning:BASE", "earning:PANIER", "deduction:CNSS", "employer_charge:CNSS"]);
    expect(book.rows.map((r) => r.employee_id)).toEqual(["e1", "e2"]);
    expect(book.rows[1].amounts["earning:PANIER"]).toBe(20000);
    expect(book.rows[1].amounts["deduction:CNSS"]).toBeUndefined();
  });

  it("totalise chaque rubrique sans perdre les centimes", () => {
    const book = buildPayrollBook(lines);
    expect(book.totals["earning:BASE"]).toBe(800000);
    expect(book.totals["deduction:CNSS"]).toBe(27500.5);
  });

  it("regroupe l'écriture du serveur par compte", () => {
    expect(postingByAccount([
      { account: "661", label: "Salaires", debit: 500000, credit: 0 },
      { account: "661", label: "Salaires", debit: "300000", credit: 0 },
      { account: "422", label: "Net à payer · Awa", debit: 0, credit: 500000 },
      { account: "422", label: "Net à payer · Issa", debit: 0, credit: 300000 },
    ])).toEqual([
      { account: "422", label: "", debit: 0, credit: 800000 },
      { account: "661", label: "Salaires", debit: 800000, credit: 0 },
    ]);
  });
});
