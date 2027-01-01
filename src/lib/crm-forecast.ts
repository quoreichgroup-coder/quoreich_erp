import { inState, type OpportunityState } from "@/lib/crm-lists";
import { pipelineTotals } from "@/lib/crm-roles";
import { formatDate, localIsoDate } from "@/lib/locale-format";
import { tr } from "@/i18n";

/*
 * Prévisions et résultats du CRM. Le rapport et la liste des affaires passent par la même règle (`matchesScope`) :
 * ouvrir la liste depuis une ligne du rapport montre donc exactement les affaires comptées.
 */
export type ReportOpportunity = {
  stage: string; status: string; owner_id: string | null; owner_name?: string | null; lost_reason_code: string | null;
  expected_close_date: string | null; closed_at: string | null; created_at: string;
  base_amount: number | null; probability: number | null; amount_visible: boolean; rate_missing: boolean;
};
/** Filtres portés par l'adresse. `close` : « late », « none » ou un mois AAAA-MM. `none` = valeur absente. */
export type ReportScope = { close?: string | null; owner?: string | null; reason?: string | null; from?: string | null; to?: string | null };

const today = () => localIsoDate(new Date());
/** Jour de clôture à l'heure du poste ; une affaire close avant V620 peut ne pas en avoir. */
const closedDay = (o: ReportOpportunity) => (o.closed_at ? localIsoDate(new Date(o.closed_at)) : null);

/** Une date de clôture passée n'annonce plus rien : l'affaire est à revoir, pas à compter dans un mois. */
export const closeBucket = (o: Pick<ReportOpportunity, "expected_close_date">, now = today()): string =>
  !o.expected_close_date ? "none" : o.expected_close_date.slice(0, 10) < now ? "late" : o.expected_close_date.slice(0, 7);

/** « Janvier 2027 », « Date dépassée » ou « Sans date ». */
export const monthLabel = (key: string): string =>
  key === "late" || key === "none" ? tr(`crm:reporting.close_${key}`) : formatDate(`${key}-01`, undefined, { month: "long", year: "numeric" });

const same = (wanted: string | null | undefined, value: string | null) => !wanted || (wanted === "none" ? !value : value === wanted);

export function matchesScope(o: ReportOpportunity, scope: ReportScope, now = today()): boolean {
  if (scope.close && closeBucket(o, now) !== scope.close) return false;
  if (!same(scope.owner, o.owner_id) || !same(scope.reason, o.lost_reason_code)) return false;
  if (!scope.from && !scope.to) return true;
  const day = closedDay(o);
  return !!day && (!scope.from || day >= scope.from) && (!scope.to || day <= scope.to);
}

export type ReportRow = { key: string; count: number; sums: ReturnType<typeof pipelineTotals> };

function groupBy<T extends ReportOpportunity>(rows: readonly T[], keyOf: (o: T) => string): ReportRow[] {
  const groups = new Map<string, T[]>();
  for (const o of rows) { const key = keyOf(o); groups.set(key, [...(groups.get(key) ?? []), o]); }
  return [...groups].map(([key, list]) => ({ key, count: list.length, sums: pipelineTotals(list) }));
}

const live = <T extends ReportOpportunity>(rows: readonly T[], state: OpportunityState, scope: ReportScope, now: string) =>
  rows.filter((o) => inState(o, state) && matchesScope(o, scope, now));

/** Affaires en cours par mois de clôture prévue : en retard d'abord, puis les mois, puis sans date. */
export function forecastByMonth<T extends ReportOpportunity>(rows: readonly T[], scope: ReportScope = {}, now = today()): ReportRow[] {
  const rank = (key: string) => (key === "late" ? "0" : key === "none" ? "2" : `1${key}`);
  return groupBy(live(rows, "open", scope, now), (o) => closeBucket(o, now)).sort((a, b) => rank(a.key).localeCompare(rank(b.key)));
}

export const forecastByOwner = <T extends ReportOpportunity>(rows: readonly T[], scope: ReportScope = {}, now = today()): ReportRow[] =>
  groupBy(live(rows, "open", scope, now), (o) => o.owner_id ?? "none").sort((a, b) => b.sums.weighted - a.sums.weighted || b.count - a.count);

export type OwnerResult = { key: string; won: ReportRow; lost: ReportRow; rate: number | null };
const row = (key: string, list: readonly ReportOpportunity[]): ReportRow => ({ key, count: list.length, sums: pipelineTotals(list) });
/** Part des affaires gagnées, en pourcentage ; absent quand rien n'est clos (0 % voudrait dire « tout perdu »). */
export const winRate = (won: number, lost: number): number | null => (won + lost === 0 ? null : (won / (won + lost)) * 100);

/** Affaires closes sur la période : gains, pertes, motifs, et durée moyenne d'une affaire gagnée. */
export function closedResults<T extends ReportOpportunity>(rows: readonly T[], scope: ReportScope, now = today()) {
  const closed = live(rows, "closed", scope, now);
  const won = closed.filter((o) => o.stage === "won"), lost = closed.filter((o) => o.stage === "lost");
  const days = won.filter((o) => o.closed_at).map((o) => Math.max(0, (Date.parse(o.closed_at!) - Date.parse(o.created_at)) / 86_400_000));
  const owners = [...new Set(closed.map((o) => o.owner_id ?? "none"))];
  return {
    won: row("won", won), lost: row("lost", lost), rate: winRate(won.length, lost.length),
    days: days.length ? Math.round(days.reduce((s, d) => s + d, 0) / days.length) : null,
    reasons: groupBy(lost, (o) => o.lost_reason_code ?? "none").sort((a, b) => b.count - a.count),
    owners: owners.map((key): OwnerResult => {
      const mine = (list: readonly T[]) => list.filter((o) => (o.owner_id ?? "none") === key);
      const w = mine(won), l = mine(lost);
      return { key, won: row(key, w), lost: row(key, l), rate: winRate(w.length, l.length) };
    }).sort((a, b) => b.won.sums.total - a.won.sums.total || b.won.count - a.won.count),
    /** Closes sans date : hors de toute période, donc annoncées plutôt qu'oubliées. */
    undated: scope.from || scope.to ? rows.filter((o) => inState(o, "closed") && !o.closed_at && matchesScope(o, { ...scope, from: null, to: null }, now)).length : 0,
  };
}

/** Adresse de la liste des affaires limitée à une ligne du rapport. */
export function listAddress(state: OpportunityState, scope: ReportScope, stage?: string): string {
  const params = new URLSearchParams({ view: "list", state });
  if (stage) params.set("stage", stage);
  for (const [key, value] of Object.entries(scope)) if (value) params.set(key, value);
  return `/crm/opportunities?${params}`;
}
