import { describe, expect, it } from "vitest";
import { exactKpis, isTruncated, mergeEntries, monthBounds, periodScope, RECENT_LIMIT, SCOPED_LIMIT, scopeFromUrl, scopeQuery, searchFilter, summaryKpis, summaryTotal, tabCounts, toApproveCount, type EntrySummaryRow } from "../gl-entry-scope";

const row = (source: string, status: string, n: number, debit: number, over: Partial<EntrySummaryRow> = {}): EntrySummaryRow => ({
  source, status, approval_status: null, entry_count: n, total_debit: debit, total_credit: debit, period_count: n, period_debit: debit, period_credit: debit, ...over });
const summary = [
  row("ar_invoice", "posted", 60_000, 900), row("ar_invoice", "pending", 9, 40), row("ar_invoice", "consolidated", 5, 30),
  row("manual", "posted", 40_000, 500, { period_count: 100, period_debit: 50.255 }),
  row("manual", "draft", 3, 10, { period_count: 0, period_debit: 0 }), row("manual", "draft", 2, 8, { approval_status: "submitted" }),
  row("reversal", "posted", 7, 20), row("manual", "reversed", 4, 6), row("year_end_result", "posted", 1, 9_999),
];

describe("portée d'une lecture d'écritures", () => {
  it("traduit l'adresse : ?lot= est un lot du journal, ?batch= un lot de saisie", () => {
    const url = { lot: null, batch: null, period: "" };
    expect(scopeFromUrl({ ...url, tab: "auto" })).toEqual({ limit: RECENT_LIMIT });
    expect(scopeFromUrl({ ...url, tab: "auto", lot: "LOT-VT-2026-12", period: "2026-01" })).toEqual({ batch: "LOT-VT-2026-12", limit: SCOPED_LIMIT });
    expect(scopeFromUrl({ ...url, tab: "entry-batches", batch: "b1" })).toEqual({ lot: "b1", limit: SCOPED_LIMIT });
    expect(scopeFromUrl({ ...url, tab: "manual", batch: "b1" })).toEqual({ limit: RECENT_LIMIT });
    expect(scopeFromUrl({ ...url, tab: "manual", period: "2026-05" })).toEqual({ period: "2026-05", limit: SCOPED_LIMIT });
  });
  it("un mois en cours de frappe ne filtre pas au serveur", () => {
    expect(periodScope("2026-")).toEqual({ limit: RECENT_LIMIT });
    expect(periodScope("2026-13")).toEqual({ limit: RECENT_LIMIT });
  });
  it("encode les paramètres de l'API et n'envoie pas les vides", () => {
    expect(scopeQuery({})).toBe("");
    expect(scopeQuery({ q: "a&b c", limit: 500 })).toBe("?q=a%26b+c&limit=500");
  });
  it("borne un mois, année bissextile comprise", () => {
    expect(monthBounds("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthBounds("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("cherche les caractères spéciaux tels quels", () => {
    expect(searchFilter(" a,b) ").split(",entry")[0]).toContain('entry_number.ilike."%a,b)%"');
    // « % » devient \% pour LIKE, puis \\% entre guillemets PostgREST.
    expect(searchFilter("5%_")).toContain('description.ilike."%5\\\\%\\\\_%"');
    expect(searchFilter('dit "x"')).toContain('piece_number.ilike."%dit \\"x\\"%"');
  });
  it("réunit sans doublon, de la plus récente à la plus ancienne", () => {
    const e = (id: string, entry_date: string, piece_number?: string) => ({ id, entry_date, piece_number });
    const recent = [e("a", "2026-05-02", "OD-2"), e("b", "2026-05-02", "OD-3")];
    expect(mergeEntries(recent, [e("old", "2020-01-01"), e("a", "2026-05-02", "OD-2")]).map((x) => x.id)).toEqual(["b", "a", "old"]);
  });
  it("une liste sous la limite est complète", () => {
    expect(isTruncated(999, { limit: 1000 })).toBe(false);
    expect(isTruncated(1000, { limit: 1000 })).toBe(true);
    expect(isTruncated(5000, { entry: "x" })).toBe(false);
  });
});

describe("nombres exacts tirés du résumé (V499)", () => {
  it("compte les onglets sur toute la société", () => {
    expect(tabCounts(summary, null)).toEqual({ auto: 60_015, manual: 40_009, reversal: 7 });
    expect(tabCounts(null, [{ source: "manual" }, { source: "ap_invoice" }])).toEqual({ auto: 1, manual: 1, reversal: 0 });
    // Ni résumé ni liste complète : aucun nombre plutôt qu'un faux.
    expect(tabCounts(null, null)).toBeNull();
  });
  it("compte les écritures à approuver", () => {
    expect(toApproveCount(summary, [])).toBe(2);
    expect(toApproveCount(null, [{ source: "manual", status: "draft", approval_status: "submitted" }, { source: "manual", status: "draft" }])).toBe(1);
  });
  it("totalise sans compter deux fois une écriture regroupée", () => {
    expect(summaryTotal(summary, false, (r) => r.source === "ar_invoice")).toEqual({ count: 60_014, debit: 940, credit: 940 });
    expect(summaryTotal(summary, true, (r) => r.source === "manual" && r.status === "posted").count).toBe(100);
  });
  it("donne les mêmes indicateurs que la liste complète", () => {
    expect(summaryKpis(summary)).toEqual({ posted: 60_108, drafts: 5, movements: 970.26, reversed: 4 });
    const entries = [{ entry_date: "2026-01-01", status: "posted", source: "manual", lines: [{ debit: 5 }] }, { entry_date: "2020-01-01", status: "draft", source: "manual", lines: [] }];
    expect(exactKpis(null, entries, { start_date: "2026-01-01", end_date: "2026-12-31" })).toEqual({ posted: 1, drafts: 1, movements: 5, reversed: 0 });
    expect(exactKpis(null, null, null)).toBeNull();
  });
});
