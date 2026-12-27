import { journalKpis, type JournalKpis, type KpiEntry, type KpiPeriod } from "@/lib/gl-dashboard-kpis";

/**
 * Portée d'une lecture d'écritures. Sans critère, l'écran charge les plus récentes et tout ce qui reste à traiter.
 * Attention aux adresses : `?lot=` y porte le NUMÉRO du lot du journal (ici `batch`) et `?batch=` l'IDENTIFIANT du lot
 * de saisie (ici `lot`). La traduction se fait une seule fois, dans `scopeFromUrl`.
 */
export interface EntryScope {
  /** Mois AAAA-MM. */
  period?: string;
  /** Lot de saisie (identifiant). */
  lot?: string;
  /** Lot du journal (numéro, LOT-VT-2026-12). */
  batch?: string;
  /** Une écriture (identifiant). */
  entry?: string;
  /** Texte cherché : numéro, pièce, libellé. */
  q?: string;
  limit?: number;
}

/** Liste ouverte sans critère. */
export const RECENT_LIMIT = 1000;
/** Un mois ou un lot se lit en entier (livre journal, totaux par compte), sauf volume hors norme. */
export const SCOPED_LIMIT = 20000;
export const SEARCH_LIMIT = 500;
export const SEARCH_MIN = 3;
/** Écritures à traiter : toujours chargées, même anciennes. */
export const OPEN_STATUSES = ["draft", "validated", "pending"];

/** Un mois en cours de frappe (« 2026- ») ne part pas au serveur. */
export const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

/** Portée de la liste des transactions, d'après l'adresse et le mois choisi. Un lot ouvert l'emporte sur le mois. */
export function scopeFromUrl({ tab, lot, batch, period }: { tab: string; lot: string | null; batch: string | null; period: string }): EntryScope {
  if (tab === "entry-batches") return batch ? { lot: batch, limit: SCOPED_LIMIT } : { limit: RECENT_LIMIT };
  if (lot) return { batch: lot, limit: SCOPED_LIMIT };
  return periodScope(period);
}
export const periodScope = (period: string): EntryScope => isMonth(period) ? { period, limit: SCOPED_LIMIT } : { limit: RECENT_LIMIT };

/** Paramètres de l'API, dans un ordre fixe. */
export function scopeQuery(scope: EntryScope): string {
  const p = new URLSearchParams();
  for (const k of ["period", "lot", "batch", "entry", "q", "limit"] as const) if (scope[k]) p.set(k, String(scope[k]));
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Premier et dernier jour d'un mois AAAA-MM. */
export function monthBounds(period: string): { from: string; to: string } {
  const [y, m] = period.split("-").map(Number);
  return { from: `${period}-01`, to: `${period}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}` };
}

/** Filtre PostgREST « contient » sur les trois textes : `%`, `_`, virgules, parenthèses et guillemets se cherchent tels quels. */
export function searchFilter(q: string): string {
  const like = q.trim().replace(/[\\%_]/g, "\\$&");
  const quoted = `"%${like.replace(/[\\"]/g, "\\$&")}%"`;
  return ["entry_number", "piece_number", "description"].map((c) => `${c}.ilike.${quoted}`).join(",");
}

type Dated = { id: string; entry_date: string; piece_number?: string | null };
/** Réunit plusieurs lectures sans doublon, de la plus récente à la plus ancienne. */
export function mergeEntries<T extends Dated>(...lists: readonly (readonly T[])[]): T[] {
  const byId = new Map<string, T>();
  for (const list of lists) for (const e of list) if (!byId.has(e.id)) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.entry_date.localeCompare(a.entry_date) || (b.piece_number ?? "").localeCompare(a.piece_number ?? ""));
}

/** La lecture a rendu moins que la limite : rien ne manque. */
export const isTruncated = (count: number, scope: EntryScope) => !!scope.limit && count >= scope.limit;

/** Une ligne de gl_entry_summary (V499). */
export interface EntrySummaryRow {
  source: string; status: string; approval_status: string | null;
  entry_count: number; total_debit: number; total_credit: number;
  period_count: number; period_debit: number; period_credit: number;
}

export type EntryTab = "auto" | "manual" | "reversal";
export const tabOf = (source: string): EntryTab => source === "manual" || source === "reversal" ? source : "auto";

/** Compteurs des onglets sur toute la société ; à défaut de résumé, sur une liste complète ; sinon inconnus (null). */
export function tabCounts(summary: readonly EntrySummaryRow[] | null | undefined, complete: readonly { source: string }[] | null): Record<EntryTab, number> | null {
  if (!summary && !complete) return null;
  const counts = { auto: 0, manual: 0, reversal: 0 };
  if (summary) for (const r of summary) counts[tabOf(r.source)] += Number(r.entry_count);
  else for (const e of complete!) counts[tabOf(e.source)] += 1;
  return counts;
}

/** Écritures manuelles soumises, à approuver. */
export function toApproveCount(summary: readonly EntrySummaryRow[] | null | undefined, loaded: readonly { source: string; status: string; approval_status?: string | null }[]): number {
  const waits = (r: { source: string; status: string; approval_status?: string | null }) => r.source === "manual" && r.status === "draft" && r.approval_status === "submitted";
  // Sans résumé, la liste chargée suffit : les brouillons y sont tous.
  return summary ? summary.filter(waits).reduce((t, r) => t + Number(r.entry_count), 0) : loaded.filter(waits).length;
}

export interface ScopeTotal { count: number; debit: number; credit: number }
/** Nombre d'écritures et totaux (sans les annulées ni les regroupées, déjà comptées par leur regroupement), sur la plage ou toutes dates. */
export function summaryTotal(summary: readonly EntrySummaryRow[], inPeriod: boolean, keep: (r: EntrySummaryRow) => boolean = () => true): ScopeTotal {
  const total = { count: 0, debit: 0, credit: 0 };
  for (const r of summary) {
    if (!keep(r)) continue;
    total.count += Number(inPeriod ? r.period_count : r.entry_count);
    if (r.status === "cancelled" || r.status === "consolidated") continue;
    total.debit += Number(inPeriod ? r.period_debit : r.total_debit);
    total.credit += Number(inPeriod ? r.period_credit : r.total_credit);
  }
  return total;
}

/**
 * Indicateurs du tableau de bord, mêmes règles que journalKpis. Le résumé doit avoir été lu sur la période
 * (sans exercice : sans bornes, la plage couvre alors toutes les dates).
 */
export function summaryKpis(summary: readonly EntrySummaryRow[]): JournalKpis {
  const kpis: JournalKpis = { posted: 0, drafts: 0, movements: 0, reversed: 0 };
  for (const r of summary) {
    if (r.status === "draft") kpis.drafts += Number(r.entry_count);
    if (r.status === "reversed") kpis.reversed += Number(r.period_count);
    if (r.status !== "posted") continue;
    kpis.posted += Number(r.period_count);
    if (r.source !== "year_end_result") kpis.movements += Number(r.period_debit);
  }
  kpis.movements = Math.round(kpis.movements * 100) / 100;
  return kpis;
}

/** Indicateurs du résumé, sinon d'une liste complète ; null quand rien d'exact n'est disponible. */
export const exactKpis = (summary: readonly EntrySummaryRow[] | null | undefined, complete: KpiEntry[] | null, period: KpiPeriod | null): JournalKpis | null =>
  summary ? summaryKpis(summary) : complete ? journalKpis(complete, period) : null;
