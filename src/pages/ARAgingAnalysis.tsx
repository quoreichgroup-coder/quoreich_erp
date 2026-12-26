import { Fragment, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { useARAgingAt, useARLedgerAt } from "@/hooks/use-ar-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { agingLabels, DEFAULT_AGING_LIMITS, parseAgingLimits } from "@/lib/ap-aging";
import { agingByCustomer, agingCustomerTotals, ledgerGap, receivablesSummary } from "@/lib/ar-aging";
import { exportTable } from "@/lib/table-export";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";

const fmt = (n: number) => formatNumber(Number(n || 0));

/** Rapprochement de la balance âgée avec les comptes 411 et 4191 à la même date (balance âgée et rapports). */
export function ARReconciliation({ asOf }: { asOf: string }) {
  const currency = useTenantCurrency();
  const aging = useARAgingAt(asOf);
  const ledger = useARLedgerAt(asOf);
  const error = (aging.error ?? ledger.error) as Error | null;
  const g = aging.data && ledger.data !== undefined ? ledgerGap(aging.data, ledger.data) : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs" data-testid="ar-aging-reconciliation">
      <span className="text-muted-foreground">{tr("receivables:aging.reconciliation")}</span>
      {error ? <span role="alert" className="text-destructive">{tr("receivables:common.unavailable", { message: error.message })}</span>
        : g === undefined ? <span className="text-muted-foreground">{tr("receivables:aging.computing")}</span>
        : g === null ? <span className="text-muted-foreground">{tr("receivables:aging.no_ledger")}</span>
        : <span className={cn("font-medium", g.gap === 0 ? "text-success" : "text-destructive")}>
            {tr("receivables:aging.reconciliation_line", { aging: fmt(g.aging), books: fmt(g.books), gap: fmt(g.gap), currency })}
            {g.gap === 0 && ` · ${tr("receivables:aging.agreed")}`}
            {g.pending !== 0 && <span className="font-normal text-muted-foreground"> · {tr("receivables:aging.pending", { amount: fmt(g.pending) })}</span>}
          </span>}
    </div>
  );
}

export default function ARAgingAnalysis() {
  const { i18n } = useTranslation("receivables");
  useTranslation("payables");
  const currency = useTenantCurrency();
  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [limitsText, setLimitsText] = useState(DEFAULT_AGING_LIMITS.join(" "));
  const [open, setOpen] = useState<string | null>(null);
  const limits = useMemo(() => parseAgingLimits(limitsText), [limitsText]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const labels = useMemo(() => agingLabels(limits), [limits, i18n.language]);
  const { data, isPending, error } = useARAgingAt(asOf);
  const docs = useMemo(() => data ?? [], [data]);
  const rows = useMemo(() => agingByCustomer(docs, limits), [docs, limits]);
  const totals = useMemo(() => agingCustomerTotals(rows, limits), [rows, limits]);
  const sum = useMemo(() => receivablesSummary(docs), [docs]);
  const kind = (k: string) => tr(`receivables:common.kind_${k}`);
  const columns = [tr("receivables:common.client"), ...labels, tr("receivables:aging.col_balance", { currency }), tr("receivables:aging.col_max_days")];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:common.finance"), href: "/" }, { label: tr("receivables:common.module"), href: "/receivables" }, { label: tr("receivables:aging.crumb") }]} />
      <PageHeader title={tr("receivables:aging.title")} />
      <GuidanceBanner title={tr("receivables:aging.title")} description={tr("receivables:aging.banner")} />

      <div className="flex flex-wrap items-end gap-4 rounded-lg border border-border bg-card p-3">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">{tr("receivables:aging.as_of")}
          <Input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} className="h-11 w-40 sm:h-8" />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">{tr("receivables:aging.limits")}
          <Input value={limitsText} onChange={(e) => setLimitsText(e.target.value)} className="h-11 w-40 sm:h-8" placeholder={DEFAULT_AGING_LIMITS.join(" ")} />
        </label>
        <ARReconciliation asOf={asOf} />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: tr("receivables:aging.kpi_invoices"), value: sum.invoices },
          { label: tr("receivables:aging.kpi_credits"), value: sum.credits },
          { label: tr("receivables:aging.kpi_net"), value: sum.net },
          { label: tr("receivables:aging.kpi_overdue"), value: sum.overdue, alert: sum.overdue > 0, note: sum.overdue > 0 ? tr("receivables:aging.kpi_delay", { count: sum.averageDelay }) : undefined },
        ].map((k) => (
          <div key={k.label} className="card-elevated p-4">
            <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{k.label}</p>
            <p className={cn("mt-2 text-xl font-semibold tabular-nums", k.alert ? "text-destructive" : "text-foreground")}>{data ? fmt(k.value) : "—"} <span className="text-xs font-normal text-muted-foreground">{currency}</span></p>
            {k.note && <p className="text-xs text-muted-foreground">{k.note}</p>}
          </div>
        ))}
      </div>

      <div className="card-elevated min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border p-3">
          <h3 className="text-sm font-semibold text-foreground">{tr("receivables:aging.export_title", { date: formatDate(asOf) })}</h3>
          <div className="flex flex-wrap gap-2">
            <ExportMenu size="sm" variant="outline" className="h-11 gap-1 text-xs sm:h-7" disabled={rows.length === 0}
              onPick={(f) => exportTable(f, [...rows.map((r) => ({ client: r.customer_name, ...Object.fromEntries(r.buckets.map((v, i) => [`b${i}`, v])), total: r.total, days: r.max_days_overdue })),
                { client: tr("receivables:common.total"), ...Object.fromEntries(totals.buckets.map((v, i) => [`b${i}`, v])), total: totals.total, days: "" }] as Record<string, unknown>[],
                [{ key: "client", header: columns[0] }, ...labels.map((l, i) => ({ key: `b${i}`, header: l })), { key: "total", header: tr("receivables:aging.col_balance", { currency }) }, { key: "days", header: tr("receivables:aging.col_max_days") }],
                `balance-agee-clients-${asOf}`, tr("receivables:aging.export_title", { date: formatDate(asOf) }))}><Download className="h-3 w-3" />{tr("receivables:aging.export")}</ExportMenu>
            <ExportMenu size="sm" variant="outline" className="h-11 gap-1 text-xs sm:h-7" disabled={docs.length === 0}
              onPick={(f) => exportTable(f, docs.map((d) => ({ ...d, kind: kind(d.kind) })) as unknown as Record<string, unknown>[],
                [{ key: "customer_name", header: tr("receivables:common.client") }, { key: "kind", header: tr("receivables:aging.col_type") }, { key: "document_number", header: tr("receivables:aging.col_document") }, { key: "document_date", header: tr("receivables:aging.col_date") },
                  { key: "due_date", header: tr("receivables:aging.col_due") }, { key: "total", header: tr("receivables:aging.col_total") }, { key: "settled", header: tr("receivables:aging.col_settled") }, { key: "outstanding", header: tr("receivables:aging.col_outstanding") }, { key: "days_overdue", header: tr("receivables:aging.col_days") }],
                `pieces-ouvertes-clients-${asOf}`, tr("receivables:aging.export_detail_title", { date: formatDate(asOf) }))}><Download className="h-3 w-3" />{tr("receivables:aging.export_detail")}</ExportMenu>
          </div>
        </div>
        <div className="overflow-x-auto">
          <Table aria-label={tr("receivables:aging.by_customer")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {columns.map((h, i) => <th key={h} className={cn("whitespace-nowrap px-3 py-2 font-medium text-muted-foreground", i === 0 ? "text-left" : "text-right")}>{h}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.customer_id}>
                  <tr className="border-b border-border hover:bg-muted/20">
                    <td className="px-1 py-1 font-medium">
                      <Button variant="ghost" size="sm" className="h-11 justify-start gap-1 px-2 text-xs sm:h-7" aria-expanded={open === r.customer_id} aria-label={tr("receivables:aging.open_customer", { name: r.customer_name })}
                        onClick={() => setOpen(open === r.customer_id ? null : r.customer_id)}>
                        {open === r.customer_id ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{r.customer_name}
                      </Button>
                    </td>
                    {r.buckets.map((v, i) => <td key={i} className={cn("px-3 py-2 text-right tabular-nums", i === r.buckets.length - 1 && v > 0 && "text-destructive")}>{fmt(v)}</td>)}
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(r.total)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.max_days_overdue}</td>
                  </tr>
                  {open === r.customer_id && (
                    <tr className="border-b border-border bg-muted/10"><td colSpan={columns.length} className="p-3">
                      <Table aria-label={tr("receivables:aging.open_customer", { name: r.customer_name })} className="w-full text-xs">
                        <thead><tr>{["col_type", "col_document", "col_date", "col_due", "col_total", "col_settled", "col_outstanding", "col_days"].map((c, i) =>
                          <th key={c} className={cn("px-2 py-1 font-medium text-muted-foreground", i > 3 ? "text-right" : "text-left")}>{tr(`receivables:aging.${c}`)}</th>)}</tr></thead>
                        <tbody>{docs.filter((d) => d.customer_id === r.customer_id).map((d) => (
                          <tr key={d.document_id} className="border-t border-border/50">
                            <td className="px-2 py-1">{kind(d.kind)}</td><td className="px-2 py-1 font-medium">{d.document_number}</td>
                            <td className="px-2 py-1">{formatDate(d.document_date)}</td><td className="px-2 py-1">{d.kind === "invoice" ? formatDate(d.due_date) : "—"}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{fmt(d.total)}</td><td className="px-2 py-1 text-right tabular-nums">{fmt(d.settled)}</td>
                            <td className="px-2 py-1 text-right font-medium tabular-nums">{fmt(d.outstanding)}</td><td className="px-2 py-1 text-right tabular-nums">{d.days_overdue || "—"}</td>
                          </tr>))}</tbody>
                      </Table>
                    </td></tr>
                  )}
                </Fragment>
              ))}
              {rows.length === 0 && <tr><td colSpan={columns.length} className="py-6 text-center text-muted-foreground">
                {error ? <span role="alert">{tr("receivables:common.unavailable", { message: (error as Error).message })}</span> : isPending ? tr("receivables:common.loading") : tr("receivables:aging.none")}
              </td></tr>}
            </tbody>
            {rows.length > 0 && <tfoot><tr className="border-t-2 border-border font-semibold">
              <td className="px-3 py-2">{tr("receivables:common.total")}</td>
              {totals.buckets.map((v, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{fmt(v)}</td>)}
              <td className="px-3 py-2 text-right tabular-nums" data-testid="ar-aging-total">{fmt(totals.total)}</td><td />
            </tr></tfoot>}
          </Table>
        </div>
      </div>
    </PageShell>
  );
}
