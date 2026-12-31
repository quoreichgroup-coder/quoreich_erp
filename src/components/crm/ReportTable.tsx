import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useMyCrmRoles } from "@/hooks/use-crm-data";
import type { ReportRow } from "@/lib/crm-forecast";
import { actionTooltip } from "@/lib/crm-roles";
import { formatNumber, localIsoDate } from "@/lib/locale-format";
import { exportTable, type ExportFormat } from "@/lib/table-export";

export type ReportLine = { key: string; label: string; to?: string };
/** Un nombre d'affaires, un montant ou un texte déjà mis en forme (taux). */
export type ReportColumn<T> = { key: string; label: string; count?: (row: T) => number; amount?: (row: T) => { sums: ReportRow["sums"]; value: number }; text?: (row: T) => string };

/** Tableau d'un rapport : chaque ligne ouvre les affaires qu'elle compte ; l'export dit aussi ce qui n'est pas compté. */
export function ReportTable<T extends ReportLine>({ id, title, head, rows, columns, total, currency, empty, note }: {
  id: string; title: string; head: string; rows: T[]; columns: ReportColumn<T>[]; total: T; currency: string; empty: string; note?: ReactNode;
}) {
  const { t } = useTranslation("crm");
  const perms = useMyCrmRoles();
  const show = (c: ReportColumn<T>, row: T): ReactNode => {
    if (c.count) return formatNumber(c.count(row));
    if (c.text) return c.text(row);
    const { sums, value } = c.amount!(row);
    return <PipelineAmount totals={sums} amount={value} currency={currency} />;
  };
  function download(format: ExportFormat) {
    if (!perms.canExport) return;
    const amounts = columns.filter((c) => c.amount);
    exportTable(format, [...rows, total].map((row) => ({
      label: row.label, ...Object.fromEntries(columns.map((c) => [c.key, c.count ? c.count(row) : c.text ? c.text(row) : Math.round(c.amount!(row).value)])),
      currency, missing: Math.max(0, ...amounts.map((c) => { const { sums } = c.amount!(row); return sums.hidden + sums.withoutRate; })),
    })), [{ key: "label", header: head }, ...columns.map((c) => ({ key: c.key as "label", header: c.label })), { key: "currency", header: t("shared.currency") }, { key: "missing", header: t("totals.not_counted") }],
    `crm-${id}-${localIsoDate(new Date())}`, title);
  }
  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 py-2">
        <CardTitle className="text-sm">{title}</CardTitle>
        <ExportMenu size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport || rows.length === 0} title={actionTooltip(perms, "export", t("shared.export_csv"))} onPick={download}>CSV</ExportMenu>
      </CardHeader>
      <CardContent className="p-0">
        {note}
        <LedgerList<T> id={`crm-report-${id}`} rows={rows} rowKey={(row) => row.key} rowTestId={`crm-report-${id}`} label={title} empty={empty} sortable={false} pageSize={60}
          columns={[
            text("label", head, (row) => row.label, { plain: true, kind: "primary", cellClassName: "font-medium",
              cell: (row) => (row.to ? <Link to={row.to} className="text-primary hover:underline focus-visible:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">{row.label}</Link> : row.label) }),
            ...columns.map((c) => ({ key: c.key, label: c.label, ...RIGHT, plain: true, cell: (row: T) => show(c, row) })),
          ]}
          total={() => <dl data-testid={`crm-report-${id}-total`} className="flex flex-wrap items-start justify-end gap-x-6 gap-y-1 border-t border-border bg-muted/30 px-4 py-3 text-sm">
            <div className="mr-auto font-semibold"><dt className="sr-only">{head}</dt><dd>{total.label}</dd></div>
            {columns.map((c) => <div key={c.key} className="text-right"><dt className="text-xs text-muted-foreground">{c.label}</dt><dd className="font-semibold tabular-nums">{show(c, total)}</dd></div>)}
          </dl>} />
      </CardContent>
    </Card>
  );
}
