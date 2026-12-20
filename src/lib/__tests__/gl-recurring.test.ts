import { describe, expect, it } from "vitest";
import { lineIssues, reversalDate, upcomingDates } from "@/lib/gl-recurring";

describe("gl-recurring", () => {
  it("ramène le jour au dernier jour du mois et commence au premier jour possible", () => {
    expect(upcomingDates("monthly", 31, "2043-01-15", null)).toEqual(["2043-01-31", "2043-02-28", "2043-03-31"]);
    expect(upcomingDates("monthly", 10, "2043-01-15", null, 2)).toEqual(["2043-02-10", "2043-03-10"]);
  });

  it("respecte la fréquence, la date de fin et l'unicité", () => {
    expect(upcomingDates("quarterly", 1, "2043-11-01", null)).toEqual(["2043-11-01", "2044-02-01", "2044-05-01"]);
    expect(upcomingDates("yearly", 31, "2043-12-31", "2044-12-31", 5)).toEqual(["2043-12-31", "2044-12-31"]);
    expect(upcomingDates("once", 31, "2043-01-01", null)).toEqual(["2043-01-31"]);
  });

  it("extourne au premier jour du mois suivant, y compris en décembre", () => {
    expect(reversalDate("2043-01-31")).toBe("2043-02-01");
    expect(reversalDate("2043-12-31")).toBe("2044-01-01");
  });

  it("signale lignes incomplètes et déséquilibre au centime", () => {
    expect(lineIssues([{ account_id: "a", debit: 0.1, credit: 0 }, { account_id: "b", debit: 0.2, credit: 0 }, { account_id: "c", debit: 0, credit: 0.3 }])).toEqual([]);
    expect(lineIssues([{ account_id: "a", debit: 10, credit: 0 }, { account_id: "b", debit: 0, credit: 9 }])).toContain("Débit et crédit doivent être égaux");
    expect(lineIssues([{ account_id: "a", debit: 10, credit: 0 }])).toContain("Au moins deux lignes avec un compte");
  });
});
