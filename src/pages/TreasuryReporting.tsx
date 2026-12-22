import { useTranslation } from "react-i18next";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { BarChart3, TrendingUp, Building2, Download } from "lucide-react";
import { cn } from "@/lib/utils";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { useBankAccounts, useBankTransactions } from "@/hooks/use-treasury-data";
import { buildCompanyCashFlow } from "@/lib/treasury-cashflow";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";

const tabs = lazyValue(() => [
  { id: "position", label: tr("treasury:reports.position"), icon: Building2 },
  { id: "flow", label: tr("treasury:reports.flow"), icon: TrendingUp },
  { id: "bank", label: tr("treasury:reports.bank_activity"), icon: BarChart3 },
]);

const fmt = (n: number) => formatNumber(n);
const fmtM = (n: number) => (n / 1000000).toFixed(1) + "M";

function downloadCsv(name: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export default function TreasuryReporting() {
  useTranslation("treasury");
  const [activeTab, setActiveTab] = useState("position");
  const accounts = useBankAccounts();
  const txs = useBankTransactions();
  const accs = accounts.data ?? [];
  const base = useBaseCurrency();
  const totalBalance = accs.filter((c) => (c.currency || base) === base && c.is_active).reduce((s, c) => s + Number(c.balance), 0);
  const flow = useMemo(() => buildCompanyCashFlow(txs.data ?? [], accounts.data ?? [], base, 6), [txs.data, accounts.data, base]);
  const loadError = accounts.isError || txs.isError;
  const ready = !loadError && !accounts.isPending && !txs.isPending;

  const perAccount = useMemo(() => {
    const m: Record<string, { count: number; inflow: number; outflow: number; unrec: number }> = {};
    for (const t of txs.data ?? []) {
      const k = t.bank_account_id;
      m[k] ??= { count: 0, inflow: 0, outflow: 0, unrec: 0 };
      m[k].count++;
      const a = Number(t.amount);
      if (a >= 0) m[k].inflow += a; else m[k].outflow += -a;
      if (!t.is_reconciled) m[k].unrec++;
    }
    return m;
  }, [txs.data]);

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury"), href: "/treasury" }, { label: tr("treasury:common.reports") }]} />
      <PageHeader title={tr("treasury:reports.title")} />
      <GuidanceBanner title={tr("treasury:reports.title")} description={tr("treasury:reports.help")} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("treasury:common.views")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      {(accounts.isError || txs.isError) && (
        <div role="alert" className="border border-destructive/40 bg-destructive/5 rounded-lg p-3 text-xs text-destructive flex flex-wrap justify-between items-center">
          {tr("treasury:reports.load_error")}
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { accounts.refetch(); txs.refetch(); }}>{tr("treasury:common.retry")}</Button>
        </div>
      )}

      {!loadError && !ready && <p role="status">{tr("treasury:reports.loading")}</p>}
      <TabsContent value="position">{activeTab === "position" && ready && (
        <div className="space-y-4">
          <div className="bg-card border border-border rounded-lg p-4 flex flex-wrap justify-between items-center">
            <h3 className="text-sm font-semibold text-foreground">{tr("treasury:reports.total", { currency: base })}</h3>
            {accounts.isLoading ? <Skeleton className="h-6 w-40" /> :
              <div className="text-lg font-bold text-foreground">{fmt(totalBalance)} <span className="text-xs text-muted-foreground font-normal">{base}</span></div>}
          </div>
          <div className="bg-card border border-border rounded-lg">
            <div className="p-3 border-b border-border flex flex-wrap justify-between">
              <h3 className="text-sm font-semibold text-foreground">{tr("treasury:reports.by_account")}</h3>
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={!accs.length || accounts.isFetching || accounts.isError}
                onClick={() => downloadCsv("position-tresorerie.csv", [
                  [tr("treasury:common.account"), tr("treasury:common.bank"), tr("treasury:common.currency"), tr("treasury:common.balance"), tr("treasury:common.last_recon")],
                  ...accs.map((a) => [a.name, a.bank_name ?? "", a.currency, Number(a.balance), a.last_reconciled_at ?? ""]),
                ])}><Download className="w-3 h-3" />{tr("treasury:common.export")}</Button>
            </div>
            {accounts.isLoading ? <div className="p-3 space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-6 w-full" />)}</div> :
              !accs.length ? <p className="p-4 text-xs text-muted-foreground">{tr("treasury:reports.no_account")}</p> :
              <Table aria-label={tr("treasury:reports.by_account")} className="w-full text-xs">
                <thead><tr className="border-b border-border bg-muted/30">
                  {[tr("treasury:common.account"), tr("treasury:common.bank"), tr("treasury:common.currency"), tr("treasury:common.balance"), tr("treasury:common.last_recon")].map((h) => (
                    <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>))}
                </tr></thead>
                <tbody>
                  {accs.map((c) => (
                    <tr key={c.id} className="border-b border-border hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium">{c.name}</td>
                      <td className="px-3 py-2">{c.bank_name ?? "—"}</td>
                      <td className="px-3 py-2">{c.currency}</td>
                      <td className="px-3 py-2 text-right font-mono">{fmt(Number(c.balance))}</td>
                      <td className="px-3 py-2">{c.last_reconciled_at ?? "—"}</td>
                    </tr>))}
                </tbody>
              </Table>}
          </div>
        </div>
      )}</TabsContent>

      <TabsContent value="flow">{activeTab === "flow" && ready && (
        <div className="bg-card border border-border rounded-lg p-4">
          <div className="flex flex-wrap justify-between mb-3">
            <h3 className="text-sm font-semibold text-foreground">{tr("treasury:reports.flow_title", { currency: base })}</h3>
            <Button size="sm" variant="outline" className="h-7 text-xs gap-1" disabled={txs.isFetching || accounts.isFetching}
              onClick={() => downloadCsv("flux-tresorerie.csv", [[tr("treasury:reports.month"), tr("treasury:common.receipts"), tr("treasury:common.payments"), tr("treasury:reports.net"), tr("treasury:common.currency")],
                ...flow.map((f) => [f.month, f.inflow, f.outflow, f.inflow - f.outflow, base])])}><Download className="w-3 h-3" />{tr("treasury:common.export")}</Button>
          </div>
          {txs.isLoading ? <Skeleton className="h-[300px] w-full" /> :
            !(txs.data ?? []).length ? <p className="text-xs text-muted-foreground">{tr("treasury:reports.no_flow")}</p> :
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={flow}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tickFormatter={fmtM} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
                <Bar dataKey="inflow" name={tr("treasury:common.receipts")} fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="outflow" name={tr("treasury:common.payments")} fill="hsl(var(--destructive))" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>}
        </div>
      )}</TabsContent>

      <TabsContent value="bank">{activeTab === "bank" && ready && (
        <div className="bg-card border border-border rounded-lg">
          <Table aria-label={tr("treasury:reports.activity_by_account")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("treasury:common.account"), tr("treasury:common.transactions"), tr("treasury:common.receipts"), tr("treasury:common.payments"), tr("treasury:reports.unreconciled")].map((h) => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>))}
            </tr></thead>
            <tbody>
              {accs.map((a) => { const s = perAccount[a.id] ?? { count: 0, inflow: 0, outflow: 0, unrec: 0 }; return (
                <tr key={a.id} className="border-b border-border">
                  <td className="px-3 py-2 font-medium">{a.name} ({a.currency})</td>
                  <td className="px-3 py-2">{s.count}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(s.inflow)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(s.outflow)}</td>
                  <td className="px-3 py-2">{s.unrec}</td>
                </tr>); })}
            </tbody>
          </Table>
          <p className="p-3 text-[11px] text-muted-foreground">{tr("treasury:reports.scope")}</p>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
