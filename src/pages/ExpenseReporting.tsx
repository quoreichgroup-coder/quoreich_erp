import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Loader2 } from "lucide-react";
import { useExpenseCategories, useExpenseReports } from "@/hooks/use-expenses";
import { sumBy } from "@/lib/expenses";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { monthNames } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";

/*
 * Notes de frais → Rapports : dépenses approuvées (approuvées, comptabilisées, remboursées) de l'exercice
 * par catégorie, par salarié et par mois, HT / TVA / TTC ; reste à rembourser.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

export default function ExpenseReporting() {
  // Les mois suivent la langue de l'interface (janvier… / January…).
  const { i18n: { language } } = useTranslation("expenses");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const { data: reports = [], isLoading } = useExpenseReports();
  const { data: categories = [] } = useExpenseCategories();
  const r = useMemo(() => {
    const catName = new Map(categories.map((c) => [c.id, c.name]));
    const kept = reports.filter((x) => ["approved", "posted", "paid"].includes(x.status));
    const lines = kept.flatMap((x) => x.lines.filter((l) => l.expense_date.startsWith(year)).map((l) => ({ ...l, who: x.employee ? `${x.employee.last_name} ${x.employee.first_name}` : "—" })));
    return {
      byCategory: sumBy(lines, (l) => (l.category_id && catName.get(l.category_id)) || l.category || "", (l) => l.amount),
      byEmployee: sumBy(lines, (l) => l.who, (l) => l.amount),
      byMonth: monthNames(language).map((m, i) => { const k = `${year}-${String(i + 1).padStart(2, "0")}`; const l = lines.filter((x) => x.expense_date.startsWith(k));
        return { label: m, amount: l.reduce((s, x) => s + x.amount, 0), count: l.length }; }),
      ht: lines.reduce((s, l) => s + (l.net_amount ?? 0), 0), tva: lines.reduce((s, l) => s + (l.tax_amount ?? 0), 0), ttc: lines.reduce((s, l) => s + l.amount, 0),
      toPay: kept.filter((x) => x.status !== "paid").reduce((s, x) => s + x.total, 0),
    };
  }, [reports, categories, year, language]);
  const table = (title: string, rows: { label: string; amount: number; count: number }[], head: string, file: string) => (
    <Card className="border-border">
      <CardHeader className="p-4 pb-2 flex-row items-center justify-between space-y-0"><CardTitle className="text-sm">{title}</CardTitle>
        <ExportButtons label={title} rows={rows.map((x) => ({ libelle: x.label, depenses: x.count, ttc: x.amount }))}
          columns={[{ key: "libelle", header: head }, { key: "depenses", header: tr("expenses:reporting.expenses_count") }, { key: "ttc", header: tr("expenses:reporting.amount_ttc") }]} filename={`${file}-${year}`} /></CardHeader>
      <CardContent className="p-0">
        <Table aria-label={tr("expenses:reporting.breakdown_aria")} className="w-full text-xs"><thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">{head}</th><th className="text-right">{tr("expenses:reporting.expenses_count")}</th><th className="text-right pr-3">{tr("expenses:shared.ttc")}</th></tr></thead>
          <tbody>{rows.length === 0 ? <tr><td colSpan={3} className="p-6 text-center text-muted-foreground">{tr("expenses:reporting.none")}</td></tr>
            : rows.map((x) => <tr key={x.label} className="border-t border-border/50"><td className="px-3 py-1.5">{x.label}</td><td className="text-right tabular-nums">{x.count}</td><td className="text-right tabular-nums pr-3">{fmt(x.amount)}</td></tr>)}</tbody></Table>
      </CardContent>
    </Card>
  );
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("expenses:shared.purchases") }, { label: tr("expenses:shared.module"), href: "/expenses" }, { label: tr("expenses:reporting.breadcrumb") }]} />
      <GuidanceBanner title={tr("expenses:reporting.guidance_title")} description={tr("expenses:reporting.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("expenses:reporting.title")}</span>} />
        <div className="flex items-center gap-2"><label htmlFor="exp-year" className="text-xs text-muted-foreground">{tr("expenses:reporting.fiscal_year")}</label>
          <Input id="exp-year" className="h-8 w-24 text-xs max-w-full" value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, "").slice(0, 4))} /></div>
      </div>
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="expense-report-kpis">
            {[[tr("expenses:shared.total_ht"), r.ht], [tr("expenses:shared.vat_recoverable"), r.tva], [tr("expenses:shared.total_ttc"), r.ttc], [tr("expenses:reporting.remaining"), r.toPay]].map(([l, v]) => (
              <div key={l as string} className="bg-card border border-border rounded-lg p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div><div className="text-lg font-semibold">{fmt(v as number)}</div></div>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {table(tr("expenses:reporting.by_category"), r.byCategory, tr("expenses:shared.category"), "frais-par-categorie")}
            {table(tr("expenses:reporting.by_employee"), r.byEmployee, tr("expenses:shared.employee"), "frais-par-salarie")}
          </div>
          {table(tr("expenses:reporting.by_month"), r.byMonth.filter((m) => m.count > 0), tr("expenses:reporting.month"), "frais-par-mois")}
        </>
      )}
    </PageShell>
  );
}
