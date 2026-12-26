import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  ShieldCheck, AlertTriangle, Clock, Search, Eye, Lock,
  Bell, Mail, Smartphone, CreditCard, Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PieChart, Pie, Cell, Legend, ResponsiveContainer, Tooltip } from "recharts";
import {
  useARAgingAt, useARCreditExposure,
  useARNotificationRules, useToggleARNotificationRule,
  useARNotificationLog,
  usePeriodLocks, useTogglePeriodLock, useARAuditTrail, useARGeneralSettings,
} from "@/hooks/use-ar-data";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { ARDunningPanel } from "@/components/ARDunningPanel";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { auditActionLabel, auditDetail } from "@/lib/gl-labels";

const tabs = lazyValue(() => [
  { id: "credit", label: tr("receivables:control.tab_credit"), icon: CreditCard },
  { id: "notifications", label: tr("receivables:control.tab_notifications"), icon: Bell },
  { id: "dunning", label: tr("receivables:control.tab_dunning"), icon: Mail },
  { id: "audit", label: tr("receivables:control.tab_audit"), icon: Eye },
  { id: "locks", label: tr("receivables:control.tab_locks"), icon: Lock },
]);

const PIE_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))", "hsl(var(--destructive))"];
const fmt = (n: number) => formatNumber(n);
// Paliers du score calculé par ar_credit_exposure_view (V425) : 95 limite dépassée, 80 / 60 / 40 retard, 15 à jour.
const riskTone = (score: number) => (score >= 80 ? "bg-destructive/10 text-destructive" : score >= 40 ? "bg-warning/10 text-warning" : "bg-success/10 text-success");

export default function ARControl() {
  useTranslation("receivables");
  const [activeTab, setActiveTab] = useState("credit");
  const [search, setSearch] = useState("");
  const [notifView, setNotifView] = useState<"rules" | "log">("rules");

  const { data: exposures = [], isLoading: loadingExp } = useARCreditExposure();
  const { data: notifRules = [] } = useARNotificationRules();
  const { data: notifLog = [] } = useARNotificationLog(50);
  const { data: locks = [] } = usePeriodLocks("AR");
  const toggleRule = useToggleARNotificationRule();
  const toggleLock = useTogglePeriodLock();

  const { data: auditTrail = [] } = useARAuditTrail(100);
  const { data: settings } = useARGeneralSettings();
  const { data: profiles = [] } = useTenantProfiles();
  const currency = useTenantCurrency();
  // Seuils d'âge de la société, ceux du score (V426) ; mêmes valeurs par défaut que la base.
  const mediumDays = settings?.risk_medium_days ?? 30;
  const highDays = settings?.risk_high_days ?? 60;
  const person = (id: string | null | undefined) => (id ? profiles.find((p) => p.id === id)?.full_name || (/^[0-9a-f-]{36}$/i.test(id) ? tr("receivables:control.member") : id) : "—");

  const breachedCount = exposures.filter(c => c.outstanding > c.credit_limit && c.credit_limit > 0).length;
  const highRiskCount = exposures.filter(c => c.risk_score >= 80).length;
  const totalExposure = exposures.reduce((s, c) => s + c.outstanding, 0);
  // L'encours engage aussi les factures datées après aujourd'hui ; la balance âgée s'arrête au jour. L'écart se dit.
  const { data: position } = useARAgingAt(new Date().toISOString().slice(0, 10));
  const futureExposure = position && exposures.length ? totalExposure - position.reduce((s, d) => s + Number(d.outstanding), 0) : 0;

  const segmentPieData = useMemo(() => {
    // Group by risk band as a proxy for segment until customer segments are added
    const buckets = [
      { name: tr("receivables:control.risk_low"), value: 0 },
      { name: tr("receivables:control.risk_medium"), value: 0 },
      { name: tr("receivables:control.risk_high"), value: 0 },
      { name: tr("receivables:control.risk_critical"), value: 0 },
    ];
    // Un client en crédit (encours négatif) n'est pas une exposition : il n'entre pas dans la répartition.
    exposures.filter(e => e.outstanding > 0).forEach(e => {
      if (e.risk_score < 40) buckets[0].value += e.outstanding;
      else if (e.risk_score < 80) buckets[1].value += e.outstanding;
      else if (e.risk_score < 95) buckets[2].value += e.outstanding;
      else buckets[3].value += e.outstanding;
    });
    return buckets.filter(b => b.value > 0);
  }, [exposures]);
  const pieTotal = segmentPieData.reduce((s, b) => s + b.value, 0) || 1;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("receivables:control.crumb_finance") }, { label: tr("receivables:control.crumb_module"), href: "/receivables" }, { label: tr("receivables:control.crumb_page") }]} />
      <PageHeader title={tr("receivables:control.title")} />
      <GuidanceBanner title={tr("receivables:control.title")} description={tr("receivables:control.banner")} />

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: tr("receivables:control.kpi_breaches"), value: String(breachedCount), icon: AlertTriangle, color: "text-destructive" },
          { label: tr("receivables:control.kpi_high_risk"), value: String(highRiskCount), icon: ShieldCheck, color: "text-destructive" },
          { label: tr("receivables:control.kpi_exposure", { currency }), value: fmt(totalExposure), icon: CreditCard, color: "text-primary",
            note: Math.abs(futureExposure) >= 1 ? tr("receivables:control.kpi_exposure_future", { amount: fmt(futureExposure) }) : undefined },
          { label: tr("receivables:control.kpi_rules"), value: String(notifRules.filter(r => r.is_active).length), icon: Bell, color: "text-primary" },
        ].map((kpi: { label: string; value: string; icon: typeof Bell; color: string; note?: string }) => (
          <div key={kpi.label} className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center gap-2.5">
            <kpi.icon className={cn("w-4 h-4", kpi.color)} />
            <div>
              <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{kpi.label}</div>
              <div className="text-lg font-semibold text-foreground tabular-nums">{kpi.value}</div>
              {kpi.note && <div className="text-[10px] text-muted-foreground">{kpi.note}</div>}
            </div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("receivables:control.tabs_label")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      {/* CREDIT CONTROL */}
      <TabsContent value="credit">{activeTab === "credit" && (
        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="min-w-0 rounded-lg border border-border bg-card lg:col-span-2">
            <div className="p-3 border-b border-border flex flex-wrap justify-between items-center">
              <div>
                <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.exposure_title")}</h3>
                <p className="text-[11px] text-muted-foreground">{tr("receivables:control.exposure_hint")}</p>
              </div>
              <div className="relative w-48">
                <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
                <Input aria-label={tr("receivables:control.search_customer")} placeholder={tr("receivables:control.search_customer")} className="pl-8 h-8 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <div className="overflow-x-auto">
              <Table aria-label={tr("receivables:control.exposure_title")} className="w-full text-xs">
                <thead><tr className="border-b border-border bg-muted/30">
                  {[tr("receivables:control.col_customer"), tr("receivables:control.col_limit"), tr("receivables:control.col_outstanding"), tr("receivables:control.col_usage"), tr("receivables:control.col_overdue"), tr("receivables:control.col_age"), tr("receivables:control.col_risk")].map(h => (
                    <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {loadingExp ? (
                    <tr><td colSpan={7} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin mx-auto" /></td></tr>
                  ) : exposures.length === 0 ? (
                    <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("receivables:control.no_customer")}</td></tr>
                  ) : exposures.filter(c => !search || c.customer_name.toLowerCase().includes(search.toLowerCase())).map(c => {
                    const usage = c.credit_limit > 0 ? Math.round((c.outstanding / c.credit_limit) * 100) : 0;
                    const breached = c.credit_limit > 0 && c.outstanding > c.credit_limit;
                    return (
                      <tr key={c.customer_id} className={cn("border-b border-border hover:bg-muted/20", breached && "bg-destructive/5")}>
                        <td className="px-3 py-2 font-medium">{c.customer_name}</td>
                        <td className="px-3 py-2 font-mono text-right">{fmt(c.credit_limit)}</td>
                        <td className={cn("px-3 py-2 font-mono text-right", breached && "text-destructive font-semibold")}>{fmt(c.outstanding)}</td>
                        <td className="px-3 py-2 w-28">
                          {c.credit_limit > 0 ? (
                            <div className="flex items-center gap-2">
                              <Progress value={Math.min(usage, 100)} className={cn("h-1.5", usage >= 100 ? "[&>div]:bg-destructive" : usage >= 80 ? "[&>div]:bg-warning" : "")} />
                              <span className={cn("text-[10px] font-medium tabular-nums", usage >= 100 ? "text-destructive" : usage >= 80 ? "text-warning" : "text-muted-foreground")}>{usage}%</span>
                            </div>
                          ) : <span className="text-[10px] text-muted-foreground">—</span>}
                        </td>
                        <td className={cn("px-3 py-2 font-mono text-right", c.overdue > 0 && "text-destructive")}>{c.overdue > 0 ? fmt(c.overdue) : "—"}</td>
                        <td className={cn("px-3 py-2 text-center", c.dso > highDays ? "text-destructive" : c.dso > mediumDays ? "text-warning" : "")}>{tr("receivables:control.days", { count: c.dso })}</td>
                        <td className="px-3 py-2">
                          <div className={cn("inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full", riskTone(c.risk_score))}>{c.risk_score}/100</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          </div>

          <div className="min-w-0 rounded-lg border border-border bg-card p-4">
            <h3 className="text-sm font-semibold text-foreground mb-3">{tr("receivables:control.risk_chart")}</h3>
            <div className="h-48">
              {segmentPieData.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-muted-foreground">{tr("receivables:control.no_data")}</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={segmentPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={62} innerRadius={32}>
                      {segmentPieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                    </Pie>
                    <Tooltip formatter={(v: number) => `${fmt(v)} ${currency}`} />
                    {/* Part en légende : écrite autour de l'anneau, elle sortait de la carte. */}
                    <Legend iconSize={8} wrapperStyle={{ fontSize: 11 }}
                      formatter={(name, item) => `${name} · ${formatNumber((Number((item?.payload as { value?: number } | undefined)?.value) || 0) / pieTotal * 100, { maximumFractionDigits: 0 })} %`} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      )}</TabsContent>

      {/* NOTIFICATIONS */}
      <TabsContent value="notifications">{activeTab === "notifications" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={notifView === "rules" ? "default" : "outline"} className="h-7 text-xs" onClick={() => setNotifView("rules")}>{tr("receivables:control.rules")}</Button>
            <Button size="sm" variant={notifView === "log" ? "default" : "outline"} className="h-7 text-xs" onClick={() => setNotifView("log")}>{tr("receivables:control.log")}</Button>
          </div>
          {notifView === "rules" && (
            <div className="bg-card border border-border rounded-lg">
              <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.rules_title")}</h3></div>
              <Table aria-label={tr("receivables:control.rules_title")} className="w-full text-xs">
                <thead><tr className="border-b border-border bg-muted/30">
                  {[tr("receivables:control.col_trigger"), tr("receivables:control.col_channel"), tr("receivables:control.col_recipients"), tr("receivables:control.col_status"), tr("receivables:control.col_last"), tr("receivables:control.col_count"), tr("receivables:control.col_actions")].map(h => (
                    <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {notifRules.length === 0 ? (
                    <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("receivables:control.no_rules")}</td></tr>
                  ) : notifRules.map(r => (
                    <tr key={r.id} className="border-b border-border hover:bg-muted/20">
                      <td className="px-3 py-2 font-medium">{r.trigger_condition}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          {r.channel.includes("email") && <Mail className="w-3 h-3 text-muted-foreground" />}
                          {r.channel.includes("sms") && <Smartphone className="w-3 h-3 text-muted-foreground" />}
                          <span className="text-muted-foreground">{r.channel === "in-app" ? tr("receivables:control.channel_in_app") : r.channel === "email" ? tr("receivables:control.channel_email") : r.channel.toUpperCase()}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{r.recipients}</td>
                      <td className="px-3 py-2"><StatusBadge status={r.is_active ? "success" : "warning"} label={r.is_active ? tr("receivables:control.active") : tr("receivables:control.paused")} /></td>
                      <td className="px-3 py-2 text-muted-foreground">{r.last_triggered_at ? formatDate(r.last_triggered_at) : "—"}</td>
                      <td className="px-3 py-2 text-center font-mono">{r.trigger_count}</td>
                      <td className="px-3 py-2">
                        <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => toggleRule.mutate({ id: r.id, is_active: !r.is_active })}>{r.is_active ? tr("receivables:control.pause") : tr("receivables:control.resume")}</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
          {notifView === "log" && (
            <div className="bg-card border border-border rounded-lg">
              <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.log_title")}</h3></div>
              <Table aria-label={tr("receivables:control.log_title")} className="w-full text-xs">
                <thead><tr className="border-b border-border bg-muted/30">
                  {[tr("receivables:control.col_sent"), tr("receivables:control.col_customer"), tr("receivables:control.col_channel"), tr("receivables:control.col_detail"), tr("receivables:control.col_status")].map(h => (
                    <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                  ))}
                </tr></thead>
                <tbody>
                  {notifLog.length === 0 ? (
                    <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{tr("receivables:control.no_log")}</td></tr>
                  ) : notifLog.map(n => (
                    <tr key={n.id} className="border-b border-border hover:bg-muted/20">
                      <td className="px-3 py-2 font-mono text-muted-foreground">{formatDateTime(n.sent_at)}</td>
                      <td className="px-3 py-2 font-medium">{n.customer_name || "—"}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          {n.channel.includes("email") && <Mail className="w-3 h-3 text-muted-foreground" />}
                          {n.channel.includes("sms") && <Smartphone className="w-3 h-3 text-muted-foreground" />}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground max-w-xs truncate">{n.detail}</td>
                      <td className="px-3 py-2"><StatusBadge status={n.status === "failed" ? "error" : n.status === "pending" ? "warning" : "success"} label={tr(`receivables:control.sent_${["failed", "pending"].includes(n.status) ? n.status : "ok"}`)} /></td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          )}
        </div>
      )}</TabsContent>

      <TabsContent value="dunning">{activeTab === "dunning" && <ARDunningPanel />}</TabsContent>

      {/* AUDIT */}
      <TabsContent value="audit">{activeTab === "audit" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border">
            <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.audit_title")}</h3>
            <p className="text-[11px] text-muted-foreground">{tr("receivables:control.audit_hint")}</p>
          </div>
          <div className="overflow-x-auto">
          <Table aria-label={tr("receivables:control.audit_title")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("receivables:control.col_date"), tr("receivables:control.col_user"), tr("receivables:control.col_action"), tr("receivables:control.col_batch"), tr("receivables:control.col_detail")].map(h => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {auditTrail.length === 0 ? (
                <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{tr("receivables:control.no_audit")}</td></tr>
              ) : auditTrail.map((a: any) => (
                <tr key={a.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-mono text-muted-foreground whitespace-nowrap">{formatDateTime(a.created_at)}</td>
                  <td className="px-3 py-2 font-medium">{person(a.user_name)}</td>
                  <td className="px-3 py-2"><StatusBadge status={a.action === "Posted" ? "success" : a.action === "Rejected" ? "error" : "info"} label={auditActionLabel(a.action)} /></td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">{a.batch_id}</td>
                  <td className="px-3 py-2 text-muted-foreground">{auditDetail(a)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
          </div>
        </div>
      )}</TabsContent>

      {/* PERIOD LOCKS */}
      <TabsContent value="locks">{activeTab === "locks" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between items-center">
            <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.locks_title")}</h3>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <PeriodLockCreate />
              <Link to="/settings?tab=fiscal" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0">{tr("receivables:control.calendar_link")}</Link>
            </div>
          </div>
          <Table aria-label={tr("receivables:control.locks_title")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("receivables:control.col_period"), tr("receivables:control.col_status"), tr("receivables:control.col_closed_by"), tr("receivables:control.col_closed_at"), tr("receivables:control.col_action")].map(h => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {locks.length === 0 ? (
                <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{tr("receivables:control.no_locks")}</td></tr>
              ) : locks.map(p => (
                <tr key={p.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{p.period}</td>
                  <td className="px-3 py-2"><StatusBadge status={p.status === "closed" ? "success" : "info"} label={p.status === "closed" ? tr("receivables:control.closed") : tr("receivables:control.open")} /></td>
                  <td className="px-3 py-2 text-muted-foreground">{person(p.closed_by)}</td>
                  <td className="px-3 py-2 text-muted-foreground">{p.closed_at ? formatDate(p.closed_at) : "—"}</td>
                  <td className="px-3 py-2">
                    {p.status === "open" ? (
                      <Button size="sm" variant="outline" className="h-6 text-[10px]" disabled={toggleLock.isPending}
                        onClick={() => toggleLock.mutate({ period: p.period, module: "AR", close: true })}>
                        {tr("receivables:control.close")}
                      </Button>
                    ) : (
                      // Réouverture : motif obligatoire, dans le calendrier central.
                      <Link to="/settings?tab=fiscal" className="text-[10px] text-primary hover:underline">{tr("receivables:control.reopen")}</Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}

function PeriodLockCreate() {
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const toggle = useTogglePeriodLock();
  return (
    <div className="flex flex-wrap gap-2 items-center">
      <Input type="month" className="h-7 text-xs w-36" value={period} onChange={e => setPeriod(e.target.value)} aria-label={tr("receivables:control.period_to_close")} />
      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={toggle.isPending || !period}
        onClick={() => toggle.mutate({ period, module: "AR", close: true })}>{tr("receivables:control.close_period")}</Button>
    </div>
  );
}
