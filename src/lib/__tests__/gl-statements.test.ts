import { describe, expect, it } from "vitest";
import type { BalanceRow } from "@/lib/gl-books";
import { balanceSheet, incomeStatement, monthEnd, monthStart, periodIssue } from "@/lib/gl-statements";

interface Entry { date: string; source?: string; lines: [code: string, debit: number, credit: number][] }

const TYPES: Record<string, string> = { "101": "equity", "131": "equity", "401": "liability", "521": "asset", "601": "expense", "701": "revenue" };

/** Mêmes règles que gl_balance : l'ouverture contient toujours les clôtures passées, la période seulement sur demande. */
function glBalance(entries: Entry[], from: string, to: string, withClosing: boolean): BalanceRow[] {
  return Object.entries(TYPES).flatMap(([code, account_type]) => {
    let opening = 0, pd = 0, pc = 0;
    for (const e of entries) for (const [account, debit, credit] of e.lines) {
      if (account !== code || e.date > to) continue;
      if (e.date < from) opening += debit - credit;
      else if (withClosing || e.source !== "year_end_result") { pd += debit; pc += credit; }
    }
    const closing = opening + pd - pc;
    if (!opening && !pd && !pc) return [];
    return [{
      account_id: code, code, name: `Compte ${code}`, account_type,
      opening_debit: Math.max(opening, 0), opening_credit: Math.max(-opening, 0), period_debit: pd, period_credit: pc,
      closing_debit: Math.max(closing, 0), closing_credit: Math.max(-closing, 0),
    }];
  });
}

const ex2025: Entry[] = [
  { date: "2025-01-01", lines: [["521", 1000, 0], ["101", 0, 1000]] },
  { date: "2025-03-10", lines: [["521", 500, 0], ["701", 0, 500]] },
  { date: "2025-06-10", lines: [["601", 200, 0], ["401", 0, 200]] },
];
const cloture2025: Entry = { date: "2025-12-31", source: "year_end_result", lines: [["701", 500, 0], ["601", 0, 200], ["131", 0, 300]] };
const vente2026: Entry = { date: "2026-02-05", lines: [["521", 80, 0], ["701", 0, 80]] };

const income = (e: Entry[], from: string, to: string) => incomeStatement(glBalance(e, from, to, false));
const sheet = (e: Entry[], from: string, to: string) => balanceSheet(glBalance(e, from, to, true));

describe("compte de résultat et bilan par comptes", () => {
  it("exercice clôturé : le compte de résultat reste lisible et le résultat est en capitaux propres", () => {
    const entries = [...ex2025, cloture2025];
    const r = income(entries, "2025-01-01", "2025-12-31");
    expect([r.revenue.total, r.expense.total, r.net]).toEqual([500, 200, 300]);
    const b = sheet(entries, "2025-01-01", "2025-12-31");
    expect(b).toMatchObject({ openResult: 0, balanced: true, liabilitiesAndEquity: 1500 });
    expect(b.equity.lines).toEqual([{ code: "101", name: "Compte 101", amount: 1000 }, { code: "131", name: "Compte 131", amount: 300 }]);
  });

  it("exercice suivant une clôture : seul le résultat du nouvel exercice reste ouvert", () => {
    const entries = [...ex2025, cloture2025, vente2026];
    expect(income(entries, "2026-01-01", "2026-12-31").net).toBe(80);
    expect(sheet(entries, "2026-01-01", "2026-12-31")).toMatchObject({ openResult: 80, balanced: true });
  });

  it("exercice antérieur non clôturé : absent du compte de résultat, compris dans le résultat du bilan", () => {
    const entries = [...ex2025, vente2026];
    const r = income(entries, "2026-01-01", "2026-12-31");
    expect(r.net).toBe(80);
    expect(r.expense.lines).toEqual([]);
    expect(sheet(entries, "2026-01-01", "2026-12-31")).toMatchObject({ openResult: 380, balanced: true });
  });

  it("période partielle : mouvements des seuls mois choisis, bilan indépendant du mois de début", () => {
    const r = income(ex2025, "2025-04-01", "2025-06-30");
    expect([r.revenue.total, r.expense.total, r.net]).toEqual([0, 200, -200]);
    expect(sheet(ex2025, "2025-03-01", "2025-03-31")).toEqual(sheet(ex2025, "2025-01-01", "2025-03-31"));
    expect(sheet(ex2025, "2025-01-01", "2025-03-31")).toMatchObject({ openResult: 500, balanced: true });
  });

  it("contre-solde : une banque à découvert reste à l'actif, en négatif", () => {
    const b = sheet([{ date: "2026-01-05", lines: [["401", 50, 0], ["521", 0, 50]] }], "2026-01-01", "2026-01-31");
    expect(b.assets.lines[0].amount).toBe(-50);
    expect(b.liabilities.total).toBe(-50);
    expect(b.balanced).toBe(true);
  });

  it("centimes : les flottants ne créent pas d'écart, un vrai centime d'écart est signalé", () => {
    const entries: Entry[] = [{ date: "2026-01-05", lines: [["521", 0.1, 0], ["521", 0.2, 0], ["701", 0, 0.3]] }];
    expect(sheet(entries, "2026-01-01", "2026-01-31")).toMatchObject({ balanced: true, openResult: 0.3 });
    entries[0].lines.push(["101", 0, 0.01]);
    expect(sheet(entries, "2026-01-01", "2026-01-31").balanced).toBe(false);
  });

  it("un compte soldé n'apparaît pas", () => {
    expect(income([{ date: "2026-01-05", lines: [["601", 10, 10]] }], "2026-01-01", "2026-01-31").expense.lines).toEqual([]);
  });
});

describe("période en mois", () => {
  it("va du premier au dernier jour, années bissextiles comprises", () => {
    expect([monthStart("2028-02"), monthEnd("2028-02"), monthEnd("2026-02"), monthEnd("2026-12")])
      .toEqual(["2028-02-01", "2028-02-29", "2026-02-28", "2026-12-31"]);
  });
  it("signale les dates absentes, illisibles ou inversées", () => {
    expect([periodIssue("", "2026-01"), periodIssue("2026-01", ""), periodIssue("janvier", "2026-01"), periodIssue("2026-13", "2026-12")])
      .toEqual(Array(4).fill("missing"));
    expect(periodIssue("2026-02", "2026-01")).toBe("inverted");
    expect(periodIssue("2026-01", "2026-01")).toBeNull();
  });
});
