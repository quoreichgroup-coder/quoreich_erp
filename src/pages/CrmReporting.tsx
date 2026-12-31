import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Download, FileDown } from "lucide-react";
import { useCrmLists, useCrmOpportunities, useMyCrmRoles } from "@/hooks/use-crm-data";
import { actionTooltip, pipelineTotals } from "@/lib/crm-roles";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { formatNumber } from "@/lib/locale-format";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export default function CrmReporting() {
  const { t } = useTranslation("crm");
  const perms = useMyCrmRoles();
  const { label, stageColumns } = useCrmLists();
  const base = useTenantCurrency();
  const { data: all } = useCrmOpportunities();
  const opps = useMemo(() => (all ?? []).filter((o) => o.status !== "archived"), [all]);
  const amount = (n: number) => formatNumber(Math.round(n));

  const funnel = useMemo(() => stageColumns(opps.map((o) => o.stage)).map((s) => {
    const rows = opps.filter((o) => o.stage === s);
    const sums = pipelineTotals(rows);
    return { code: s, stage: label("stage", s), count: rows.length, value: sums.total, weighted: sums.weighted, sums };
  }), [opps, label, stageColumns]);
  const totals = useMemo(() => ({ count: opps.length, ...pipelineTotals(opps) }), [opps]);
  // Un export dit aussi ce qui manque à ses totaux.
  const missing = [
    totals.hidden > 0 ? t("totals.hidden", { count: totals.hidden }) : "",
    totals.withoutRate > 0 ? t("totals.without_rate", { count: totals.withoutRate }) : "",
  ].filter(Boolean).join(" · ");

  function exportCsv() {
    if (!perms.canExport) return;
    exportToCSV(
      funnel.map((f) => ({ stage: f.stage, count: f.count, value: Math.round(f.value), weighted: Math.round(f.weighted), currency: base, missing: f.sums.hidden + f.sums.withoutRate })),
      [
        { key: "stage", header: tr("crm:shared.stage") }, { key: "count", header: tr("crm:reporting.count") },
        { key: "value", header: tr("crm:reporting.total_value") }, { key: "weighted", header: tr("crm:reporting.weighted_value") },
        { key: "currency", header: tr("crm:shared.currency") }, { key: "missing", header: tr("crm:totals.not_counted") },
      ],
      `crm-funnel-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function exportPdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-funnel-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:reporting.pdf_title"),
      subtitle: [tr("crm:reporting.pdf_subtitle", { count: totals.count, amount: amount(totals.total), currency: base }), missing].filter(Boolean).join(" · "),
      columns: [
        { key: "stage", header: tr("crm:shared.stage") }, { key: "count", header: tr("crm:reporting.count") },
        { key: "value", header: tr("crm:reporting.value"), format: (r) => amount(Number((r as { value: number }).value)) },
        { key: "weighted", header: tr("crm:reporting.weighted"), format: (r) => amount(Number((r as { weighted: number }).weighted)) },
      ],
      rows: funnel as unknown as Record<string, unknown>[],
    });
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("common:workspace.reports") }]} />
        <PageHeader title={tr("crm:reporting.title")} />
      <GuidanceBanner title={tr("crm:reporting.title")} description={tr("crm:reporting.description")} />

        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport} title={actionTooltip(perms, "export", tr("crm:shared.export_csv"))} onClick={exportCsv}>
            <Download className="w-3.5 h-3.5 mr-1" /> CSV
          </Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport} title={actionTooltip(perms, "export", tr("crm:shared.export_pdf"))} onClick={exportPdf}>
            <FileDown className="w-3.5 h-3.5 mr-1" /> PDF
          </Button>
        </div>

        <Card>
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("crm:reporting.funnel")}</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
            <Table aria-label={tr("crm:reporting.funnel")} className="min-w-[560px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[11px]">{tr("crm:shared.stage")}</TableHead>
                  <TableHead className="text-[11px] text-right">{tr("crm:reporting.count")}</TableHead>
                  <TableHead className="text-[11px] text-right">{tr("crm:reporting.total_value")}</TableHead>
                  <TableHead className="text-[11px] text-right">{tr("crm:reporting.weighted_value")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {funnel.map((f) => (
                  <TableRow key={f.code} className="text-xs">
                    <TableCell>{f.stage}</TableCell>
                    <TableCell className="text-right">{f.count}</TableCell>
                    <TableCell className="text-right font-mono"><PipelineAmount totals={f.sums} amount={f.value} currency={base} /></TableCell>
                    <TableCell className="text-right font-mono">{amount(f.weighted)} {base}</TableCell>
                  </TableRow>
                ))}
                <TableRow className="text-xs font-semibold border-t-2">
                  <TableCell>{tr("crm:shared.total")}</TableCell>
                  <TableCell className="text-right">{totals.count}</TableCell>
                  <TableCell className="text-right font-mono"><PipelineAmount totals={totals} amount={totals.total} currency={base} /></TableCell>
                  <TableCell className="text-right font-mono">{amount(totals.weighted)} {base}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
