import { describe, expect, it } from "vitest";
import { describeComponentChanges, formatComponentValue, type PayrollComponentHistoryRow } from "@/lib/payroll-component-history";

const row = (action: "created" | "updated", changes: PayrollComponentHistoryRow["changes"]): PayrollComponentHistoryRow =>
  ({ seq: 1, component_id: "c", component_code: "PRIME", action, changes, changed_by: null, changed_at: "2026-12-03T10:00:00Z" });

describe("V179 : historique des rubriques", () => {
  it("met en français les valeurs codées, les dates et les booléens", () => {
    expect(formatComponentValue("kind", "deduction")).toBe("Retenue");
    expect(formatComponentValue("calculation_method", "percent_base")).toBe("Pourcentage d'une base");
    expect(formatComponentValue("effective_from", "2026-01-31")).toBe("31/01/2026");
    expect(formatComponentValue("taxable", true)).toBe("Oui");
    expect(formatComponentValue("cap", null)).toBe("—");
  });

  it("une modification liste chaque champ changé avec son avant et son après, dans l'ordre du formulaire", () => {
    const lines = describeComponentChanges(row("updated", { amount: { before: 15000, after: 20000 }, label: { before: "Prime", after: "Prime transport" } }));
    expect(lines.map((l) => l.label)).toEqual(["Libellé", "Montant / taux"]);
    expect(lines[1]).toMatchObject({ before: (15000).toLocaleString("fr-FR"), after: (20000).toLocaleString("fr-FR") });
  });

  it("une création ne montre que les champs renseignés", () => {
    const lines = describeComponentChanges(row("created", { code: { before: null, after: "PRIME" }, cap: { before: null, after: null } }));
    expect(lines.map((l) => l.field)).toEqual(["code"]);
  });
});
