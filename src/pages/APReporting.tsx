import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { WithholdingStatement } from "@/components/Withholding";
import { PageShell } from "@/components/PageShell";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { BarChart3, FileText, Clock, Download, Calendar, Layers, Trash2, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from "recharts";
import { useAPAging, useAPPayableLedger, useAPInvoices, useAPInvoiceLinesForAnalysis, useSuppliers } from "@/hooks/use-ap-data";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { expenseAnalysis, weeklyPaymentForecast } from "@/lib/ap-reporting";
import { Input } from "@/components/ui/input";
import { payableInvoices } from "@/lib/ap-payment-planning";
import { supplierPaymentPerformance } from "@/lib/ap-supplier-performance";
import { agingBySupplier, agingLabels, agingTotals, DEFAULT_AGING_LIMITS, parseAgingLimits } from "@/lib/ap-aging";
import { useReportTemplates, useSaveReportTemplate, useDeleteReportTemplate } from "@/hooks/use-ar-data";

const tabs = [
  { id: "aging", label: "Balance âgée", icon: Clock },
  { id: "supplier", label: "Performance fournisseurs", icon: BarChart3 },
  { id: "category", label: "Analyse par poste", icon: Layers },
  { id: "forecast", label: "Prévision paiements", icon: Calendar },
  { id: "withholding", label: "Retenues à la source", icon: FileText },
  { id: "templates", label: "Modèles sauvegardés", icon: FileText },
];

const compact = new Intl.NumberFormat("fr-FR", { notation: "compact", maximumFractionDigits: 1 });
const fmtM = (n: number) => compact.format(n);
const fmt = (n: number) => Number(n || 0).toLocaleString("fr-FR");
const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

export default function APReporting() {
  const base = useBaseCurrency();
  const [activeTab, setActiveTab] = useState("aging");

  const [asOf, setAsOf] = useState(() => new Date().toISOString().slice(0, 10));
  const [limitsText, setLimitsText] = useState(DEFAULT_AGING_LIMITS.join(" "));
  const limits = useMemo(() => parseAgingLimits(limitsText), [limitsText]);
  const agingQuery = useAPAging(asOf);
  const aging = agingQuery.data ?? [];
  const ledgerQuery = useAPPayableLedger(asOf);
  const { data: invoices = [] } = useAPInvoices();
  const { data: suppliers = [] } = useSuppliers();
  const { data: templates = [] } = useReportTemplates("ap");
  const saveTemplate = useSaveReportTemplate();
  const deleteTemplate = useDeleteReportTemplate();

  const agingRows = useMemo(() => agingBySupplier(aging, limits), [aging, limits]);
  const agingSum = useMemo(() => agingTotals(agingRows, limits), [agingRows, limits]);
  const labels = useMemo(() => agingLabels(limits), [limits]);
  const agingData = useMemo(() => labels.map((bucket, i) => ({ bucket, amount: agingSum.buckets[i] })), [labels, agingSum]);
  const ledger = ledgerQuery.data;
  const ecart = ledger === undefined ? undefined : Math.round((agingSum.total - ledger) * 100) / 100;

  // GAP-019 : date de règlement (V392) contre échéance enregistrée (V390), pas « aujourd'hui ».
  const supplierStats = useMemo(() => supplierPaymentPerformance(invoices), [invoices]);

  // GAP-020 : semaine repérée par son lundi et son année (factures approuvées restant dues seulement).
  const forecastData = useMemo(() => weeklyPaymentForecast(payableInvoices(invoices as any[])), [invoices]);

  // A9 : hors taxes des factures approuvées, par compte de charge des lignes, sur la période choisie.
  const [catFrom, setCatFrom] = useState(() => `${new Date().getFullYear()}-01-01`);
  const [catTo, setCatTo] = useState(() => new Date().toISOString().slice(0, 10));
  const linesQuery = useAPInvoiceLinesForAnalysis();
  const { data: glAccounts = [] } = useGLAccounts();
  const analysis = useMemo(() => expenseAnalysis({
    invoices: invoices as any[], lines: linesQuery.data ?? [], accounts: glAccounts as any[], from: catFrom || null, to: catTo || null,
  }), [invoices, linesQuery.data, glAccounts, catFrom, catTo]);

  const handleSaveTemplate = async () => {
    const name = (await appPrompt("Nom du modèle ?"));
    if (!name) return;
    saveTemplate.mutate({ module: "ap", name, data_source: activeTab, columns: [] as any, filters: {} as any, group_by: null });
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Comptes Fournisseurs", href: "/payables" }, { label: "Rapports" }]} />
      <PageHeader title="Rapports fournisseurs" />
      <GuidanceBanner title="Rapports fournisseurs" description="Balance âgée, performance fournisseurs, analyse par poste, prévision de paiements — données live depuis la base." />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label="Vues du module" className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="aging">{activeTab === "aging" && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="lg:col-span-2 bg-card border border-border rounded-lg p-3 flex flex-wrap items-end gap-4">
            <label className="text-xs text-muted-foreground flex flex-col gap-1">Date de la balance
              <Input type="date" value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value)} className="h-8 w-40" aria-label="Date de la balance" />
            </label>
            <label className="text-xs text-muted-foreground flex flex-col gap-1">Tranches de retard (jours)
              <Input value={limitsText} onChange={(e) => setLimitsText(e.target.value)} className="h-8 w-40" aria-label="Tranches de retard (jours)" placeholder="30 60 90" />
            </label>
            <div className="text-xs flex flex-col gap-0.5 min-w-0" data-testid="ap-aging-reconciliation">
              <span className="text-muted-foreground">Rapprochement avec les comptes fournisseurs (401) à la même date</span>
              {ledgerQuery.isError ? (
                <span className="text-destructive">Solde des comptes indisponible : {(ledgerQuery.error as Error)?.message}</span>
              ) : ecart === undefined ? (
                <span className="text-muted-foreground">Calcul…</span>
              ) : (
                <span className={cn("font-medium", ecart === 0 ? "text-success" : "text-destructive")}>
                  Balance âgée {fmt(agingSum.total)} · Comptes {fmt(ledger ?? 0)} · Écart {fmt(ecart)} {base}{ecart === 0 ? " (concordant)" : ""}
                </span>
              )}
            </div>
          </div>
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-sm font-semibold text-foreground mb-3">Distribution de la balance âgée</h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={agingData}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={(v) => fmtM(v)} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
                <Bar dataKey="amount" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="bg-card border border-border rounded-lg p-4">
            <h3 className="text-sm font-semibold text-foreground mb-3">Répartition par tranche</h3>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie data={agingData} dataKey="amount" nameKey="bucket" cx="50%" cy="50%" outerRadius={90}
                  label={({ bucket, percent }) => `${bucket} ${((percent ?? 0) * 100).toFixed(0)}%`}>
                  {agingData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="lg:col-span-2 bg-card border border-border rounded-lg overflow-x-auto">
            <div className="p-3 border-b border-border flex flex-wrap justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Balance âgée par fournisseur au {asOf.split("-").reverse().join("/")}</h3>
              <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={agingRows.length === 0}
                onPick={(f) => exportTable(f, agingRows.map((r) => ({ supplier: r.supplier_name, ...Object.fromEntries(r.buckets.map((v, i) => [`b${i}`, v])), total: r.total, days: r.max_days_overdue })) as any[],
                  [{ key: "supplier", header: "Fournisseur" }, ...labels.map((l, i) => ({ key: `b${i}`, header: l })), { key: "total", header: `Solde dû (${base})` }, { key: "days", header: "Retard max (jours)" }],
                  `balance-agee-fournisseurs-${asOf}`, `Balance âgée fournisseurs au ${asOf}`)}><Download className="w-3 h-3" />Exporter</ExportMenu>
            </div>
            <Table aria-label="Balance âgée par fournisseur" className="w-full text-xs">
              <thead><tr className="border-b border-border bg-muted/30">
                {["Fournisseur", ...labels, `Solde dû (${base})`, "Retard max (j)"].map((h) => (
                  <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground whitespace-nowrap">{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {agingRows.map((r) => (
                  <tr key={r.supplier_id} className="border-b border-border hover:bg-muted/20">
                    <td className="px-3 py-2 font-medium">{r.supplier_name}</td>
                    {r.buckets.map((v, i) => (
                      <td key={i} className={cn("px-3 py-2 font-mono text-right", i === r.buckets.length - 1 && v > 0 && "text-destructive")}>{fmt(v)}</td>
                    ))}
                    <td className="px-3 py-2 font-mono text-right font-semibold">{fmt(r.total)}</td>
                    <td className="px-3 py-2 text-center">{r.max_days_overdue}</td>
                  </tr>
                ))}
                {agingRows.length === 0 && (
                  <tr><td colSpan={labels.length + 3} className="text-center text-muted-foreground py-6">
                    {agingQuery.isError ? `Balance âgée indisponible : ${(agingQuery.error as Error)?.message ?? "erreur"}` : agingQuery.isPending ? "Chargement…" : "Aucune dette ouverte à cette date"}
                  </td></tr>
                )}
              </tbody>
              {agingRows.length > 0 && (
                <tfoot><tr className="border-t-2 border-border font-semibold">
                  <td className="px-3 py-2">Total</td>
                  {agingSum.buckets.map((v, i) => <td key={i} className="px-3 py-2 font-mono text-right">{fmt(v)}</td>)}
                  <td className="px-3 py-2 font-mono text-right" data-testid="ap-aging-total">{fmt(agingSum.total)}</td>
                  <td />
                </tr></tfoot>
              )}
            </Table>
          </div>
        </div>
      )}</TabsContent>

      <TabsContent value="supplier">{activeTab === "supplier" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">Performance fournisseurs</h3>
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={supplierStats.length === 0}
              onPick={(f) => exportTable(f, supplierStats as any[], [{ key: "supplier", header: "Fournisseur" }, { key: "total", header: `Total facturé (${base})` },
                { key: "invoices", header: "Factures" }, { key: "paidCount", header: "Soldées" }, { key: "avgDaysToPay", header: "Délai de paiement moyen (jours)" },
                { key: "paidLate", header: "Payées en retard" }, { key: "avgDaysLate", header: "Retard moyen (jours)" }, { key: "onTimeRate", header: "% à temps" }],
                "performance-fournisseurs", "Performance fournisseurs")}><Download className="w-3 h-3" />Exporter</ExportMenu>
          </div>
          <Table aria-label="Performance fournisseurs" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {["Fournisseur", `Total facturé (${base})`, "Factures", "Soldées", "Délai de paiement", "Retard moyen", "% à temps", "Statut"].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {supplierStats.map((s) => (
                <tr key={s.supplierId} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{s.supplier}</td>
                  <td className="px-3 py-2 font-mono text-right">{fmt(s.total)}</td>
                  <td className="px-3 py-2 text-center">{s.invoices}</td>
                  <td className="px-3 py-2 text-center" title={s.unknownDate > 0 ? `${s.unknownDate} facture(s) soldée(s) sans date de règlement connue, exclue(s) du calcul` : undefined}>
                    {s.paidCount}{s.unknownDate > 0 && <span className="text-muted-foreground"> (+{s.unknownDate})</span>}
                  </td>
                  <td className="px-3 py-2 text-center">{s.avgDaysToPay === null ? "—" : `${s.avgDaysToPay} j`}</td>
                  <td className="px-3 py-2 text-center">{s.avgDaysLate === null ? "—" : `${s.avgDaysLate} j (${s.paidLate})`}</td>
                  <td className="px-3 py-2 w-28">
                    {s.onTimeRate === null ? <span className="text-muted-foreground">—</span> : (
                      <div className="flex items-center gap-2">
                        <Progress value={s.onTimeRate} className={cn("h-1.5", s.onTimeRate < 70 ? "[&>div]:bg-destructive" : s.onTimeRate < 90 ? "[&>div]:bg-warning" : "")} />
                        <span className={cn("text-[10px] tabular-nums", s.onTimeRate < 70 ? "text-destructive" : "")}>{s.onTimeRate}%</span>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">{s.status === "none"
                    ? <span className="text-muted-foreground">Aucune facture soldée</span>
                    : <StatusBadge status={s.status === "overdue" ? "error" : s.status === "warning" ? "warning" : "success"}
                        label={s.status === "overdue" ? "Paiements en retard" : s.status === "warning" ? "À surveiller" : "À temps"} />}</td>
                </tr>
              ))}
              {supplierStats.length === 0 && (
                <tr><td colSpan={8} className="text-center text-muted-foreground py-6">Aucun fournisseur</td></tr>
              )}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      <TabsContent value="category">{activeTab === "category" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-muted-foreground flex flex-col gap-1">Du
                <Input type="date" value={catFrom} onChange={(e) => setCatFrom(e.target.value)} className="h-8 w-40" aria-label="Début de la période" />
              </label>
              <label className="text-xs text-muted-foreground flex flex-col gap-1">Au
                <Input type="date" value={catTo} onChange={(e) => setCatTo(e.target.value)} className="h-8 w-40" aria-label="Fin de la période" />
              </label>
            </div>
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" disabled={analysis.rows.length === 0}
              onPick={(f) => exportTable(f, analysis.rows as any[], [
                { key: "label", header: "Compte de charge" }, { key: "amount", header: `Montant HT (${base})` },
                { key: "invoices", header: "Factures" }, { key: "share", header: "Part (%)" },
              ], "analyse-par-compte-de-charge", "Analyse par compte de charge")}>Exporter</ExportMenu>
          </div>
          <Table aria-label="Analyse par compte de charge" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              <th className="text-left p-2">Compte de charge</th><th className="text-right p-2">Montant HT</th>
              <th className="text-right p-2">Factures</th><th className="text-right p-2">Part</th>
            </tr></thead>
            <tbody>
              {analysis.rows.map((r) => (
                <tr key={r.key} className="border-b border-border/50">
                  <td className="p-2">{r.label}</td><td className="p-2 text-right font-mono">{fmt(r.amount)} {base}</td>
                  <td className="p-2 text-right">{r.invoices}</td><td className="p-2 text-right">{r.share.toLocaleString("fr-FR")} %</td>
                </tr>
              ))}
              {analysis.rows.length > 0 && (
                <tr className="font-semibold"><td className="p-2">Total</td><td className="p-2 text-right font-mono">{fmt(analysis.total)} {base}</td><td /><td /></tr>
              )}
              {analysis.rows.length === 0 && (
                <tr><td colSpan={4} className="text-center text-muted-foreground py-6">
                  {linesQuery.isPending ? "Chargement…" : "Aucune facture fournisseur approuvée sur la période"}
                </td></tr>
              )}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      <TabsContent value="forecast">{activeTab === "forecast" && (
        <div className="bg-card border border-border rounded-lg p-4">
          <h3 className="text-sm font-semibold text-foreground mb-3">Prévision de paiements (factures ouvertes par échéance)</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={forecastData}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
              <XAxis dataKey="week" tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={(v) => fmtM(v)} tick={{ fontSize: 11 }} />
              <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="amount" name="Semaine" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
              <Bar dataKey="cumulative" name="Cumulé" fill="hsl(var(--muted-foreground))" radius={[3, 3, 0, 0]} opacity={0.3} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}</TabsContent>

      <TabsContent value="withholding">{activeTab === "withholding" && <WithholdingStatement />}</TabsContent>

      <TabsContent value="templates">{activeTab === "templates" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">Modèles sauvegardés</h3>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={handleSaveTemplate} disabled={saveTemplate.isPending}>+ Nouveau modèle</Button>
          </div>
          <Table aria-label="Modèles sauvegardés" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {["Nom", "Source", "Créé le", "Statut", "Actions"].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {templates.map((t: any) => (
                <tr key={t.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{t.name}</td>
                  <td className="px-3 py-2 text-muted-foreground">{t.data_source}</td>
                  <td className="px-3 py-2 text-muted-foreground">{new Date(t.created_at).toLocaleDateString("fr-FR")}</td>
                  <td className="px-3 py-2"><StatusBadge status={t.status === "active" ? "success" : "info"} label={t.status} /></td>
                  <td className="px-3 py-2 flex flex-wrap gap-1">
                    <Button aria-label="Voir le détail" size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => setActiveTab(t.data_source)}><Eye className="w-3 h-3" /></Button>
                    <Button aria-label="Supprimer" size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" onClick={() => deleteTemplate.mutate(t.id)}><Trash2 className="w-3 h-3" /></Button>
                  </td>
                </tr>
              ))}
              {templates.length === 0 && (
                <tr><td colSpan={5} className="text-center text-muted-foreground py-6">Aucun modèle</td></tr>
              )}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
