import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, Download } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportMenu } from "@/components/ExportMenu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { amount, LedgerList, RIGHT, TotalBar } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
import { useARAgingAt, useARLedgerAt } from "@/hooks/use-ar-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { agingLabels, DEFAULT_AGING_LIMITS, parseAgingLimits } from "@/lib/ap-aging";
import { agingByCustomer, agingCustomerTotals, ledgerGap, receivablesSummary, type ARAgingCustomerRow, type ARAgingDocument } from "@/lib/ar-aging";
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

const kind = (k: string) => tr(`receivables:common.kind_${k}`);

/** Pièces ouvertes d'un client, sous sa ligne ; en fiches au téléphone. */
function CustomerDocuments({ name, docs }: { name: string | null; docs: ARAgingDocument[] }) {
  const columns = ["col_type", "col_document", "col_date", "col_due", "col_total", "col_settled", "col_outstanding", "col_days"].map((c) => tr(`receivables:aging.${c}`));
  const number = "px-2 py-1 text-right tabular-nums";
  return (
    <Table aria-label={tr("receivables:aging.open_customer", { name })} className="text-xs" mobileColumns={columns.map((label, i) => ({ label, kind: i === 1 ? "primary" as const : undefined }))}>
      <TableHeader><TableRow>{columns.map((c, i) => <TableHead key={c} className={cn("h-8 px-2", i > 3 && "text-right")}>{c}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{docs.map((d) => (
        <TableRow key={d.document_id}>
          <TableCell className="px-2 py-1">{kind(d.kind)}</TableCell><TableCell className="px-2 py-1 font-medium">{d.document_number}</TableCell>
          <TableCell className="px-2 py-1">{formatDate(d.document_date)}</TableCell><TableCell className="px-2 py-1">{d.kind === "invoice" ? formatDate(d.due_date) : "—"}</TableCell>
          <TableCell className={number}>{fmt(d.total)}</TableCell><TableCell className={number}>{fmt(d.settled)}</TableCell>
          <TableCell className={cn(number, "font-medium")}>{fmt(d.outstanding)}</TableCell><TableCell className={number}>{d.days_overdue || "—"}</TableCell>
        </TableRow>))}</TableBody>
    </Table>
  );
}

export default function ARAgingAnalysis() {
  const { i18n } = useTranslation(["receivables", "maintenance"]);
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
  const sum = useMemo(() => receivablesSummary(docs), [docs]);
  const balance = tr("receivables:aging.col_balance", { currency }), maxDays = tr("receivables:aging.col_max_days");
  const toggle = (id: string) => setOpen((current) => (current === id ? null : id));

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
        <h3 className="border-b border-border p-3 text-sm font-semibold text-foreground">{tr("receivables:aging.export_title", { date: formatDate(asOf) })}</h3>
        {/* Cinquante clients par page : la balance se lit d'un bloc. */}
        <LedgerList<ARAgingCustomerRow> id="ar-aging" label={tr("receivables:aging.by_customer")} rows={rows} rowKey={(r) => r.customer_id} rowTestId="ar-aging-row" pageSize={50}
          onRow={(r) => toggle(r.customer_id)}
          empty={<ARListState loading={isPending && !error} error={error}>{tr("receivables:aging.none")}</ARListState>}
          columns={[
            { key: "client", label: tr("receivables:common.client"), kind: "primary", cellClassName: "font-medium", text: (r) => r.customer_name, cell: (r) => (
              <Button variant="ghost" size="sm" className="h-auto min-h-11 max-w-full justify-start gap-1 whitespace-normal px-1 text-left md:min-h-7" aria-expanded={open === r.customer_id} aria-label={tr("receivables:aging.open_customer", { name: r.customer_name })}
                onClick={(event) => { event.stopPropagation(); toggle(r.customer_id); }}>
                {open === r.customer_id ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}{r.customer_name}
              </Button>) },
            ...labels.map((label, i) => ({ ...amount<ARAgingCustomerRow>(`b${i}`, label, (r) => r.buckets[i]),
              cell: (r: ARAgingCustomerRow) => <span className={cn(i === labels.length - 1 && r.buckets[i] > 0 && "text-destructive")}>{fmt(r.buckets[i])}</span> })),
            { ...amount<ARAgingCustomerRow>("total", balance, (r) => r.total), cellClassName: cn(RIGHT.cellClassName, "font-semibold") },
            { key: "days", label: maxDays, ...RIGHT, text: (r) => String(r.max_days_overdue), sort: (r) => r.max_days_overdue },
          ]}
          tools={(shown) => <div className="flex flex-wrap gap-2 p-3">
            <ExportMenu size="sm" variant="outline" className="h-11 gap-1 text-xs sm:h-7" disabled={shown.length === 0}
              onPick={(f) => { const totals = agingCustomerTotals(shown, limits); exportTable(f, [...shown.map((r) => ({ client: r.customer_name, ...Object.fromEntries(r.buckets.map((v, i) => [`b${i}`, v])), total: r.total, days: r.max_days_overdue })),
                { client: tr("receivables:common.total"), ...Object.fromEntries(totals.buckets.map((v, i) => [`b${i}`, v])), total: totals.total, days: "" }] as Record<string, unknown>[],
                [{ key: "client", header: tr("receivables:common.client") }, ...labels.map((l, i) => ({ key: `b${i}`, header: l })), { key: "total", header: balance }, { key: "days", header: maxDays }],
                `balance-agee-clients-${asOf}`, tr("receivables:aging.export_title", { date: formatDate(asOf) })); }}><Download className="h-3 w-3" />{tr("receivables:aging.export")}</ExportMenu>
            <ExportMenu size="sm" variant="outline" className="h-11 gap-1 text-xs sm:h-7" disabled={shown.length === 0}
              onPick={(f) => { const ids = new Set(shown.map((r) => r.customer_id)); exportTable(f, docs.filter((d) => ids.has(d.customer_id)).map((d) => ({ ...d, kind: kind(d.kind) })) as unknown as Record<string, unknown>[],
                [{ key: "customer_name", header: tr("receivables:common.client") }, { key: "kind", header: tr("receivables:aging.col_type") }, { key: "document_number", header: tr("receivables:aging.col_document") }, { key: "document_date", header: tr("receivables:aging.col_date") },
                  { key: "due_date", header: tr("receivables:aging.col_due") }, { key: "total", header: tr("receivables:aging.col_total") }, { key: "settled", header: tr("receivables:aging.col_settled") }, { key: "outstanding", header: tr("receivables:aging.col_outstanding") }, { key: "days_overdue", header: tr("receivables:aging.col_days") }],
                `pieces-ouvertes-clients-${asOf}`, tr("receivables:aging.export_detail_title", { date: formatDate(asOf) })); }}><Download className="h-3 w-3" />{tr("receivables:aging.export_detail")}</ExportMenu>
          </div>}
          total={(shown) => { const totals = agingCustomerTotals(shown, limits); return <TotalBar testId="ar-aging-total" label={tr("receivables:common.total")} values={[...labels.map((l, i): [string, string] => [l, fmt(totals.buckets[i])]), [balance, fmt(totals.total)]]} />; }}
          detail={(r) => open === r.customer_id && <CustomerDocuments name={r.customer_name} docs={docs.filter((d) => d.customer_id === r.customer_id)} />} />
      </div>
    </PageShell>
  );
}
