import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BookOpen, FileText, Lock, type LucideIcon } from "lucide-react";
import { tr } from "@/i18n";
import { Table } from "@/components/ui/table";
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
  period: string;
  module: string;
  /** Libellé du journal, défini par la société. */
  journalLabel: string;
  pieces: string | null;
  entries: number;
  /** Écritures du module non encore transférées au grand livre (hors totaux). */
  pending: number;
  totalDebit: number;
  totalCredit: number;
  journal: string;
  closed: boolean;
}

const sumDebit = (batches: GLBatch[]) => batches.reduce((s, b) => s + b.totalDebit, 0);
const sumEntries = (batches: GLBatch[]) => batches.reduce((s, b) => s + b.entries, 0);

export function GLBatchHistory({ batches }: { batches: GLBatch[] }) {
  useTranslation("gl");
  const [filter, setFilter] = useState<"all" | "open" | "closed">("all");
  const filtered = filter === "all" ? batches : batches.filter((b) => b.closed === (filter === "closed"));
  const headers: [string, boolean?][] = [
    [tr("gl:batches.number")], [tr("gl:batches.period")], [tr("gl:batches.journal")], [tr("gl:batches.pieces")],
    [tr("gl:batches.entries"), true], [tr("gl:batches.pending"), true], [tr("gl:batches.total_debit"), true], [tr("gl:batches.total_credit"), true], [tr("gl:batches.period_state")],
  ];

  return (
    <Card className="border-border">
      <CardHeader className="p-4 pb-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex min-w-0 items-center gap-2 text-sm">
            <BookOpen className="size-4 shrink-0 text-primary" />
            {tr("gl:batches.title")}
          </CardTitle>
          <div className="flex max-w-full flex-wrap items-center gap-2">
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
            <Badge variant="outline" className="text-xs">{tr("gl:batches.count", { count: filtered.length })}</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        <Table aria-label={tr("gl:batches.title")} className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/30">
              {headers.map(([label, right]) => (
                <th key={label} className={`px-3 py-2 font-medium text-muted-foreground ${right ? "text-right" : "text-left"}`}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((b) => (
              <tr key={b.id} className="border-b border-border hover:bg-muted/20">
                <td className="whitespace-nowrap px-3 py-2 font-mono"><Link className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline md:min-h-0" aria-label={tr("gl:batches.open_batch", { batch: b.id })} to={`/journal/transactions?lot=${encodeURIComponent(b.id)}`}>{b.id}</Link></td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{b.period}</td>
                <td className="px-3 py-2"><span className="font-mono">{b.journal}</span> · {b.journalLabel}</td>
                <td className="px-3 py-2 font-mono">{b.pieces ?? "—"}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNumber(b.entries)}</td>
                <td data-testid="batch-pending" className={`px-3 py-2 text-right tabular-nums ${b.pending ? "font-medium text-warning" : "text-muted-foreground"}`}>{b.pending ? formatNumber(b.pending) : "—"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">{formatNumber(b.totalDebit)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right font-mono tabular-nums">{formatNumber(b.totalCredit)}</td>
                <td className="px-3 py-2">
                  <StatusBadge status={b.closed ? "success" : "info"} label={b.closed ? tr("gl:batches.closed") : tr("gl:batches.open")} />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={headers.length} className="py-6 text-center text-muted-foreground">{tr("gl:batches.empty")}</td></tr>
            )}
          </tbody>
        </Table>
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
