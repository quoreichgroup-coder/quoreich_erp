import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useGrid, type Grid, type GridColumn } from "@/components/maintenance/common/grid";
import { SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { AccountTotals, amount, ClearGrid, day, LedgerTable, RIGHT, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { EntryLines, pieceLabel } from "@/components/EntryLines";
import { GlEntryBulkBar } from "@/components/GlEntryBulkBar";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import type { ManualPosting } from "@/hooks/use-post-manual-entries";
import { countedOnce, entryAmount, entryLabel, type GlEntry } from "@/lib/gl-entries";
import { entryLineLabel, entryTotals, totalsByAccount, type EntryLine } from "@/lib/entry-lines";
import { entryStatusLabel, sourceLabel } from "@/lib/gl-labels";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const idOf = (e: GlEntry) => e.id;
const badge = (e: GlEntry) => e.status === "posted" ? "success" as const : e.status === "draft" || e.status === "consolidated" ? "info" as const : "warning" as const;
const nature = (t: { gap: number }) => (t.gap ? tr("documents:entry.unbalanced", { gap: fmt(t.gap) }) : tr("documents:entry.balanced"));

type Props = {
  /** Identifiant stable de la liste : l'ordre et le tri choisis par l'utilisateur y sont rattachés. */
  id: string; rows: GlEntry[]; label: string; currency: string; empty: ReactNode; scope?: string;
  /** Dans un lot ouvert, le numéro de lot et le journal ne se répètent pas à chaque ligne. */
  inLot?: boolean;
  /** Un panneau de détail est ouvert à côté : la liste se limite à l'essentiel. */
  compact?: boolean;
  /** Colonne « Lot » ; absente quand la lecture ne rapporte pas le lot. */
  withLot?: boolean; rowTestId?: string; activeId?: string;
  onOpen: (e: GlEntry) => void;
  /** Refus d'une action lancée hors de la liste (comptabiliser tout un lot). */
  refusals?: readonly ManualPosting[];
  /** Impression et export : ils portent sur les lignes filtrées, toutes pages confondues. */
  tools?: (grid: Grid<GlEntry>, chosen: GlEntry[]) => ReactNode;
};

/** Écritures : une ligne par pièce, comptes débités et crédités sous la ligne, actions groupées, total des lignes filtrées. */
export function GlEntryList({ id, rows, label, currency, empty, scope = "", inLot, compact, withLot = true, rowTestId = "gl-entry-row", activeId, onOpen, tools, refusals = [] }: Props) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<ManualPosting[]>([]);
  const reasons = new Map([...refusals, ...refused].map((r) => [r.entry_id, r.message]));
  const unfold = (key: string) => setUnfolded((old) => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next; });
  const sel = useSelection<GlEntry>(rows, idOf);
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const columns: GridColumn<GlEntry>[] = [
    { key: "select", label: "", kind: "selection", pin: "start", render: (e) => <SelectCell sel={sel} id={e.id} label={tr("gl:transactions.selectionner_v0", { v0: entryLabel(e) })} /> },
    { key: "piece", label: tr("gl:transactions.n_piece"), kind: "primary", text: entryLabel,
      cell: (e) => <Button type="button" variant="link" title={e.entry_number} className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap" onClick={(event) => { stop(event); onOpen(e); }}>{entryLabel(e)}</Button> },
    day("date", tr("gl:transactions.date"), (e) => e.entry_date),
    ...(inLot || compact ? [] : [{ key: "journal", label: tr("gl:transactions.journal"), filter: "values", text: (e: GlEntry) => e.journal_code, cell: (e: GlEntry) => e.journal_code ?? "—" } as GridColumn<GlEntry>]),
    { key: "origin", label: tr("gl:transactions.origine"), filter: "values", text: (e) => sourceLabel(e.source), cell: (e) => sourceLabel(e.source) },
    { key: "label", label: tr("gl:transactions.libelle"), wide: true, cellClassName: "md:max-w-[22rem]", text: (e) => e.description, cell: (e) => <span className="line-clamp-2" title={e.description ?? undefined}>{e.description ?? "—"}</span> },
    amount("debit", tr("gl:transactions.debit"), (e) => entryAmount(e, "debit")),
    amount("credit", tr("gl:transactions.credit"), (e) => entryAmount(e, "credit")),
    { key: "status", label: tr("gl:transactions.statut"), filter: "values", text: entryStatusLabel,
      cell: (e) => <><StatusBadge status={reasons.has(e.id) ? "error" : badge(e)} label={entryStatusLabel(e)} />{reasons.has(e.id) && <p role="alert" className="mt-1 max-w-xs text-xs text-destructive">{reasons.get(e.id)}</p>}</> },
    ...(inLot || compact || !withLot ? [] : [{ key: "lot", label: tr("gl:transactions.lot"), text: (e: GlEntry) => e.batch?.batch_number, cell: (e: GlEntry) => e.batch
      ? <Link className="inline-flex min-h-11 items-center whitespace-nowrap font-mono text-primary underline-offset-2 hover:underline md:min-h-0" aria-label={tr("gl:batches.open_batch", { batch: e.batch.batch_number })}
        to={`/journal/transactions?lot=${encodeURIComponent(e.batch.batch_number)}`} onClick={stop}>{e.batch.batch_number}</Link> : "—" } as GridColumn<GlEntry>]),
    ...(compact ? [] : [{ key: "accounts", label: tr("gl:entries.accounts"), kind: "actions", pin: "end", cell: (e: GlEntry) => {
      const open = unfolded.has(e.id), action = tr(open ? "gl:entries.hide_accounts" : "gl:entries.show_accounts");
      return <Button size="sm" variant="outline" className="gap-1 text-xs" aria-expanded={open} aria-label={tr("gl:entries.accounts_of", { action, number: entryLabel(e) })} onClick={(event) => { stop(event); unfold(e.id); }}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{action}</Button>;
    } } as GridColumn<GlEntry>]),
  ];
  const grid = useGrid<GlEntry>(id, columns, rows);
  const page = useLedgerPage(grid, scope);
  // Une écriture masquée par un filtre ne reste pas dans une action groupée.
  const { clear } = sel, view = `${grid.filterKey}|${scope}`;
  useEffect(() => { clear(); setRefused([]); }, [view, clear]);
  const counted = countedOnce(grid.rows);
  const total = entryTotals(counted.map((e) => ({ debit: entryAmount(e, "debit"), credit: entryAmount(e, "credit") })));
  return (
    <div className="card-elevated min-w-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-2 empty:hidden"><ClearGrid grid={grid} />{tools?.(grid, sel.chosen)}</div>
      <GlEntryBulkBar sel={sel} onRefusals={setRefused} />
      <LedgerTable grid={grid} page={page} label={label} empty={empty} rowKey={idOf} rowTestId={rowTestId} onRow={onOpen} rowClass={(e) => (e.id === activeId ? "bg-muted/40" : undefined)}
        heads={{ select: <SelectAllHead sel={sel} pageIds={page.rows.map(idOf)} label={tr("gl:transactions.selectionner_toutes_les_ecritures")} /> }}
        detail={(e) => unfolded.has(e.id) && <EntryLines entry={{ piece: entryLabel(e), journal: e.journal_code ?? null, date: e.entry_date, status: e.status, glBatch: inLot ? null : e.batch?.batch_number, lines: e.lines }} />} />
      {counted.length > 0 && <TotalBar testId="gl-entries-total" label={tr("gl:entries.total", { count: counted.length, currency })}
        values={[[tr("gl:transactions.debit"), fmt(total.debit)], [tr("gl:transactions.credit"), fmt(total.credit)]]} note={nature(total)} />}
    </div>
  );
}

type LineRow = EntryLine & { key: string; entry: GlEntry };

/** Contenu comptable d'un lot : une ligne par compte mouvementé, puis un total par compte. */
export function GlLotLines({ lot, rows, currency, tools }: { lot: string; rows: GlEntry[]; currency: string; tools?: (lines: LineRow[]) => ReactNode }) {
  const lines: LineRow[] = countedOnce(rows).flatMap((entry) => entry.lines.map((l, n) => ({ ...l, key: `${entry.id}-${n}`, entry })));
  const piece = (l: LineRow) => pieceLabel({ piece: entryLabel(l.entry), status: l.entry.status });
  const grid = useGrid<LineRow>("gl-lot-lines", [
    { key: "piece", label: tr("gl:transactions.n_piece"), kind: "primary", cellClassName: "font-mono md:whitespace-nowrap", text: piece, cell: piece },
    day("date", tr("gl:transactions.date"), (l) => l.entry.entry_date),
    { key: "account", label: tr("gl:transactions.compte"), filter: "values", cellClassName: "font-mono", text: (l) => l.account?.code, cell: (l) => l.account?.code ?? "—" },
    { key: "name", label: tr("gl:transactions.intitule"), wide: true, text: (l) => l.account?.name, cell: (l) => l.account?.name },
    { key: "debit", label: tr("gl:transactions.debit"), ...RIGHT, sort: (l) => Number(l.debit), text: (l) => fmt(Number(l.debit)), cell: (l) => (Number(l.debit) ? fmt(Number(l.debit)) : "") },
    { key: "credit", label: tr("gl:transactions.credit"), ...RIGHT, sort: (l) => Number(l.credit), text: (l) => fmt(Number(l.credit)), cell: (l) => (Number(l.credit) ? fmt(Number(l.credit)) : "") },
    { key: "label", label: tr("gl:transactions.libelle"), wide: true, text: (l) => entryLineLabel(l.description) || l.entry.description, cell: (l) => entryLineLabel(l.description) || l.entry.description },
    { key: "origin", label: tr("gl:transactions.origine"), filter: "values", text: (l) => sourceLabel(l.entry.source), cell: (l) => sourceLabel(l.entry.source) },
    { key: "status", label: tr("gl:transactions.statut"), filter: "values", text: (l) => entryStatusLabel(l.entry), cell: (l) => <StatusBadge status={badge(l.entry)} label={entryStatusLabel(l.entry)} /> },
  ], lines);
  const page = useLedgerPage(grid, lot);
  const shown = entryTotals(grid.rows), all = entryTotals(lines);
  return (
    <div className="space-y-3">
      <div className="card-elevated min-w-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-2 empty:hidden"><ClearGrid grid={grid} />{tools?.(grid.rows)}</div>
        <LedgerTable grid={grid} page={page} label={tr("gl:entries.lines_of", { lot })} empty={tr("gl:transactions.aucune_ecriture_pour_ces_criteres")} rowKey={(l) => l.key} rowTestId="gl-lot-line" />
        {grid.rows.length > 0 && <TotalBar testId="gl-lot-lines-total" label={tr("gl:entries.lines_total", { count: grid.rows.length, currency })}
          values={[[tr("gl:transactions.debit"), fmt(shown.debit)], [tr("gl:transactions.credit"), fmt(shown.credit)]]} note={grid.activeFilters > 0 ? undefined : nature(shown)} />}
      </div>
      <AccountTotals accounts={totalsByAccount(lines)} total={all} note={nature(all)} testId="gl-lot-accounts" />
    </div>
  );
}
