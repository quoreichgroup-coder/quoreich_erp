/**
 * Indicateurs du tableau de bord du grand livre (WP23, D-GL-SF-001).
 *
 * Avant : « Total débit (période) » et « Total crédit (période) » additionnaient TOUTES les écritures jamais
 * comptabilisées, sans borne de date ; débit = crédit par construction, les deux tuiles étaient identiques.
 * Ici, la période est l'exercice en cours (calendrier fiscal) ; sans exercice, toutes les dates.
 * Les écritures de détermination du résultat (`year_end_result`, V121) sont exclues des mouvements, comme dans
 * tous les calculs de période ; les brouillons sont comptés quelle que soit leur date (ils restent à traiter).
 */
export interface KpiEntry {
  entry_date: string;
  status: string;
  source: string;
  lines?: { debit?: number | null }[] | null;
}

export interface KpiPeriod { start_date: string; end_date: string }

export interface JournalKpis {
  /** Écritures comptabilisées datées dans la période. */
  posted: number;
  /** Brouillons, toutes dates. */
  drafts: number;
  /** Mouvements de la période : somme des débits des écritures comptabilisées (hors détermination du résultat). */
  movements: number;
  /** Écritures contre-passées datées dans la période. */
  reversed: number;
}

export function journalKpis(entries: KpiEntry[], period: KpiPeriod | null): JournalKpis {
  const inPeriod = (d: string) => !period || (period.start_date <= d && d <= period.end_date);
  const kpis: JournalKpis = { posted: 0, drafts: 0, movements: 0, reversed: 0 };
  for (const e of entries) {
    if (e.status === "draft") { kpis.drafts += 1; continue; }
    if (!inPeriod(e.entry_date)) continue;
    if (e.status === "reversed") kpis.reversed += 1;
    if (e.status !== "posted") continue;
    kpis.posted += 1;
    if (e.source === "year_end_result") continue;
    kpis.movements += (e.lines ?? []).reduce((s, l) => s + (Number(l.debit) || 0), 0);
  }
  kpis.movements = Math.round(kpis.movements * 100) / 100;
  return kpis;
}
