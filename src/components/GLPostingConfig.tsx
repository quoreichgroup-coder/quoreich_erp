import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BookOpen, FileText, Lock, type LucideIcon } from "lucide-react";
import { tr } from "@/i18n";
import { Table, TableCell } from "@/components/ui/table";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { amount, ClearGrid, LedgerTable, RIGHT, TotalBar, useLedgerPage } from "@/components/ledger-grid";
import { useGrid } from "@/components/maintenance/common/grid";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/StatusBadge";
import { formatNumber } from "@/lib/locale-format";

/**
 * Lot du grand livre : un par société, journal et mois. Un lot n'a pas de statut de validation
 * (décision du propriétaire) : ses écritures sont comptabilisées à la source. Seule la période
 * du grand livre est ouverte ou clôturée.
 */
export interface GLBatch {
  id: string;
  /** Identifiant technique du lot : `id` est son numéro. */
  uuid?: string;
  period: string;
  module: string;
  /** Libellé du journal, défini par la société. */
  journalLabel: string;
  pieces: string | null;
  entries: number;
  /** Écritures du module non encore transférées au grand livre (hors totaux). */
  pending: number;
  pendingDebit?: number;
  /** Brouillons rangés dans le lot (hors totaux). */
  drafts: number;
  totalDebit: number;
  totalCredit: number;
  journal: string;
  closed: boolean;
}

const sumDebit = (batches: GLBatch[]) => batches.reduce((s, b) => s + b.totalDebit, 0);
const sumEntries = (batches: GLBatch[]) => batches.reduce((s, b) => s + b.entries, 0);

const batchId = (b: GLBatch) => b.id;

/** `bulk` : action sur les lots cochés. Seuls les lots qui ont des écritures en attente se cochent ; sans action, pas de cases. */
export function GLBatchHistory({ batches, bulk }: { batches: GLBatch[]; bulk?: (chosen: GLBatch[], clear: () => void) => ReactNode }) {
  useTranslation(["gl", "maintenance"]);
  const [filter, setFilter] = useState<"all" | "open" | "closed">("all");
  const filtered = filter === "all" ? batches : batches.filter((b) => b.closed === (filter === "closed"));
  const sel = useSelection<GLBatch>(filtered, batchId);
  const state = (b: GLBatch) => (b.closed ? tr("gl:batches.closed") : tr("gl:batches.open"));
  const grid = useGrid<GLBatch>("gl-batches", [
    ...(bulk ? [{ key: "select", label: "", kind: "selection" as const, pin: "start" as const, render: (b: GLBatch) => b.pending > 0
      ? <SelectCell sel={sel} id={b.id} label={tr("gl:batches.select", { batch: b.id })} /> : <TableCell className="max-md:hidden" /> }] : []),
    { key: "number", label: tr("gl:batches.number"), kind: "primary", cellClassName: "whitespace-nowrap font-mono", text: batchId,
      cell: (b) => <Link className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline md:min-h-0" aria-label={tr("gl:batches.open_batch", { batch: b.id })} to={`/journal/transactions?lot=${encodeURIComponent(b.id)}`}>{b.id}</Link> },
    { key: "period", label: tr("gl:batches.period"), filter: "values", cellClassName: "whitespace-nowrap tabular-nums", text: (b) => b.period, cell: (b) => b.period },
    { key: "journal", label: tr("gl:batches.journal"), filter: "values", text: (b) => `${b.journal} · ${b.journalLabel}`, cell: (b) => <><span className="font-mono">{b.journal}</span> · {b.journalLabel}</> },
    { key: "pieces", label: tr("gl:batches.pieces"), wide: true, cellClassName: "font-mono", text: (b) => b.pieces, cell: (b) => b.pieces ?? "—" },
    amount("entries", tr("gl:batches.entries"), (b) => b.entries),
    { key: "pending", label: tr("gl:batches.pending"), ...RIGHT, text: (b) => String(b.pending), sort: (b) => b.pending,
      cell: (b) => <span data-testid="batch-pending" className={b.pending ? "font-medium text-warning" : "text-muted-foreground"}>{b.pending ? formatNumber(b.pending) : "—"}</span> },
    { key: "drafts", label: tr("gl:batches.drafts"), ...RIGHT, text: (b) => String(b.drafts), sort: (b) => b.drafts,
      cell: (b) => <span data-testid="batch-drafts" className={b.drafts ? "font-medium" : "text-muted-foreground"}>{b.drafts ? formatNumber(b.drafts) : "—"}</span> },
    amount("debit", tr("gl:batches.total_debit"), (b) => b.totalDebit),
    amount("credit", tr("gl:batches.total_credit"), (b) => b.totalCredit),
    { key: "state", label: tr("gl:batches.period_state"), filter: "values", text: state, cell: (b) => <StatusBadge status={b.closed ? "success" : "info"} label={state(b)} /> },
  ], filtered);
  const page = useLedgerPage(grid, filter);
  // Un lot masqué par un filtre ne reste pas dans une action groupée.
  const { clear } = sel, view = `${grid.filterKey}|${filter}`;
  useEffect(() => { clear(); }, [view, clear]);

  return (
    <Card className="border-border">
      <CardHeader className="p-4 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex min-w-0 items-center gap-2 text-sm">
            <BookOpen className="size-4 shrink-0 text-primary" />
            {tr("gl:batches.title")}
          </CardTitle>
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <ClearGrid grid={grid} />
            <select
              aria-label={tr("gl:batches.filter")}
              className="h-11 max-w-full rounded border border-input bg-background px-3 text-base sm:h-7 sm:px-2 sm:text-xs"
              value={filter}
              onChange={(e) => setFilter(e.target.value as typeof filter)}
            >
              <option value="all">{tr("gl:batches.all_periods")}</option>
              <option value="open">{tr("gl:batches.open")}</option>
              <option value="closed">{tr("gl:batches.closed")}</option>
            </select>
            <Badge variant="outline" className="text-xs">{tr("gl:batches.count", { count: grid.rows.length })}</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {bulk && <BulkBar count={sel.chosen.length} onClear={clear} testId="bulk-bar-gl-batches">{bulk(sel.chosen, clear)}</BulkBar>}
        <LedgerTable grid={grid} page={page} label={tr("gl:batches.title")} empty={tr("gl:batches.empty")} rowKey={batchId} rowTestId="gl-batch-row"
          heads={bulk && { select: <SelectAllHead sel={sel} pageIds={page.rows.filter((b) => b.pending > 0).map(batchId)} label={tr("gl:batches.select_all")} /> }} />
        {grid.rows.length > 0 && <TotalBar testId="gl-batches-total" label={tr("gl:batches.count", { count: grid.rows.length })}
          values={[[tr("gl:batches.total_debit"), formatNumber(sumDebit(grid.rows))], [tr("gl:batches.total_credit"), formatNumber(grid.rows.reduce((t, b) => t + b.totalCredit, 0))]]} />}
      </CardContent>
    </Card>
  );
}

export function GLPostingKPIs({ batches }: { batches: GLBatch[] }) {
  useTranslation("gl");
  const kpis: { label: string; value: number; icon: LucideIcon }[] = [
    { label: tr("gl:batches.kpi_batches"), value: batches.length, icon: BookOpen },
    { label: tr("gl:batches.kpi_entries"), value: sumEntries(batches), icon: FileText },
    { label: tr("gl:batches.kpi_closed"), value: batches.filter((b) => b.closed).length, icon: Lock },
    { label: tr("gl:batches.kpi_total"), value: sumDebit(batches), icon: BookOpen },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="gl-batch-kpis">
      {kpis.map((kpi) => (
        <div key={kpi.label} className="min-w-0 rounded-lg border border-border bg-card p-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">{kpi.label}</span>
            <kpi.icon className="size-3.5 shrink-0 text-primary" />
          </div>
          <div className="break-words text-lg font-semibold tabular-nums text-foreground">{formatNumber(kpi.value)}</div>
        </div>
      ))}
    </div>
  );
}

/** Synthèse du tableau de bord : lots, écritures et montants par module d'origine. */
export function GLBatchesByModule({ byModule }: { byModule: Record<string, GLBatch[]> }) {
  useTranslation("gl");
  const rows: [string, GLBatch[]][] = [...Object.entries(byModule), ["total", Object.values(byModule).flat()]];
  return (
    <Table aria-label={tr("gl:batches.overview")} className="w-full text-xs">
      <thead>
        <tr className="border-b border-border bg-muted/50 text-muted-foreground">
          <th className="px-4 py-2 text-left font-medium">{tr("gl:batches.module")}</th>
          <th className="px-4 py-2 text-right font-medium">{tr("gl:batches.kpi_batches")}</th>
          <th className="px-4 py-2 text-right font-medium">{tr("gl:batches.kpi_entries")}</th>
          <th className="px-4 py-2 text-right font-medium">{tr("gl:batches.kpi_total")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([module, batches]) => (
          <tr key={module} className={module === "total" ? "bg-muted/30 font-medium" : "border-b border-border/50"}>
            <td className="px-4 py-2 text-foreground">{tr(`gl:batches.modules.${module}`, { defaultValue: module })}</td>
            <td className="px-4 py-2 text-right tabular-nums">{formatNumber(batches.length)}</td>
            <td className="px-4 py-2 text-right tabular-nums">{formatNumber(sumEntries(batches))}</td>
            <td className="whitespace-nowrap px-4 py-2 text-right font-mono tabular-nums">{formatNumber(sumDebit(batches))}</td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
