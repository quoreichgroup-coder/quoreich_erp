import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { amount, day, LedgerList, RIGHT, text, TotalBar } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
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
  Bell, Mail, Smartphone, CreditCard,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PieChart, Pie, Cell, Legend, ResponsiveContainer, Tooltip } from "recharts";
import {
  useARAgingAt, useARCreditExposure,
  useARNotificationRules, useToggleARNotificationRule,
  useARNotificationLog,
  usePeriodLocks, useTogglePeriodLock, useARAuditTrail, useARGeneralSettings,
  type ARCreditExposureRow, type ARNotificationLogEntry, type ARNotificationRule, type PeriodLock,
} from "@/hooks/use-ar-data";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDateTime, formatMonth, formatNumber } from "@/lib/locale-format";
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

type Exposure = NonNullable<ReturnType<typeof useARCreditExposure>["data"]>[number];
const usageOf = (c: Exposure) => (c.credit_limit > 0 ? Math.round((c.outstanding / c.credit_limit) * 100) : 0);
const breached = (c: Exposure) => c.credit_limit > 0 && c.outstanding > c.credit_limit;
const sentLabel = (status: string) => tr(`receivables:control.sent_${["failed", "pending"].includes(status) ? status : "ok"}`);
/** Canal d'une notification ; une valeur inconnue reste lisible telle quelle. */
const channelLabel = (channel: string) => (channel === "in-app" ? tr("receivables:control.channel_in_app") : channel === "email" ? tr("receivables:control.channel_email") : channel.toUpperCase());
const Channel = ({ channel }: { channel: string }) => (
  <span className="inline-flex items-center gap-1 text-muted-foreground">
    {channel.includes("email") && <Mail aria-hidden className="h-3 w-3" />}{channel.includes("sms") && <Smartphone aria-hidden className="h-3 w-3" />}{channelLabel(channel)}
  </span>
);

export default function ARControl() {
  useTranslation(["receivables", "maintenance"]);
  const [activeTab, setActiveTab] = useState("credit");
  const [search, setSearch] = useState("");
  const [notifView, setNotifView] = useState<"rules" | "log">("rules");

  const { data: exposures = [], isLoading: loadingExp, error: errorExp } = useARCreditExposure();
  const { data: notifRules = [], isLoading: loadingRules, error: errorRules } = useARNotificationRules();
  const { data: notifLog = [], isLoading: loadingLog, error: errorLog } = useARNotificationLog(50);
  const { data: locks = [], isLoading: loadingLocks, error: errorLocks } = usePeriodLocks("AR");
  const toggleRule = useToggleARNotificationRule();
  const toggleLock = useTogglePeriodLock();

  const { data: auditTrail = [], isLoading: loadingAudit, error: errorAudit } = useARAuditTrail(100);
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
            <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.exposure_title")}</h3>
                <p className="text-[11px] text-muted-foreground">{tr("receivables:control.exposure_hint")}</p>
              </div>
              <div className="relative w-full sm:w-48">
                <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
                <Input aria-label={tr("receivables:control.search_customer")} placeholder={tr("receivables:control.search_customer")} className="pl-8 h-8 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            <LedgerList<ARCreditExposureRow> id="ar-exposure" label={tr("receivables:control.exposure_title")} scope={search} rowKey={(c) => c.customer_id} rowTestId="ar-exposure-row"
              rows={errorExp ? [] : exposures.filter(c => !search || c.customer_name.toLowerCase().includes(search.toLowerCase()))}
              rowClass={(c) => (breached(c) ? "bg-destructive/5" : undefined)}
              empty={<ARListState loading={loadingExp} error={errorExp}>{tr("receivables:control.no_customer")}</ARListState>}
              total={(rows) => <TotalBar testId="ar-exposure-total" label={tr("receivables:common.total")} values={[
                [tr("receivables:control.col_outstanding"), fmt(rows.reduce((s, c) => s + c.outstanding, 0))], [tr("receivables:control.col_overdue"), fmt(rows.reduce((s, c) => s + c.overdue, 0))]]} />}
              columns={[
                text("customer", tr("receivables:control.col_customer"), (c) => c.customer_name, { kind: "primary", cellClassName: "font-medium" }),
                amount("limit", tr("receivables:control.col_limit"), (c) => c.credit_limit),
                { ...amount<Exposure>("outstanding", tr("receivables:control.col_outstanding"), (c) => c.outstanding),
                  cell: (c) => <span className={cn(breached(c) && "font-semibold text-destructive")}>{fmt(c.outstanding)}</span> },
                { key: "usage", label: tr("receivables:control.col_usage"), text: (c) => (c.credit_limit > 0 ? `${usageOf(c)}%` : ""), sort: (c) => (c.credit_limit > 0 ? usageOf(c) : null), cell: (c) => {
                  const usage = usageOf(c);
                  return c.credit_limit > 0 ? (
                    <div className="flex min-w-20 items-center gap-2">
                      <Progress value={Math.min(usage, 100)} className={cn("h-1.5", usage >= 100 ? "[&>div]:bg-destructive" : usage >= 80 ? "[&>div]:bg-warning" : "")} />
                      <span className={cn("text-xs font-medium tabular-nums", usage >= 100 ? "text-destructive" : usage >= 80 ? "text-warning" : "text-muted-foreground")}>{usage}%</span>
                    </div>
                  ) : <span className="text-muted-foreground">—</span>;
                } },
                { ...amount<Exposure>("overdue", tr("receivables:control.col_overdue"), (c) => c.overdue), cell: (c) => <span className={cn(c.overdue > 0 && "text-destructive")}>{c.overdue > 0 ? fmt(c.overdue) : "—"}</span> },
                { key: "age", label: tr("receivables:control.col_age"), ...RIGHT, text: (c) => tr("receivables:control.days", { count: c.dso }), sort: (c) => c.dso,
                  cell: (c) => <span className={cn(c.dso > highDays ? "text-destructive" : c.dso > mediumDays && "text-warning")}>{tr("receivables:control.days", { count: c.dso })}</span> },
                { key: "risk", label: tr("receivables:control.col_risk"), text: (c) => `${c.risk_score}/100`, sort: (c) => c.risk_score,
                  cell: (c) => <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold", riskTone(c.risk_score))}>{c.risk_score}/100</span> },
              ]} />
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
            <div className="min-w-0 bg-card border border-border rounded-lg">
              <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.rules_title")}</h3></div>
              <LedgerList<ARNotificationRule> id="ar-notification-rules" label={tr("receivables:control.rules_title")} rows={errorRules ? [] : notifRules} rowKey={(r) => r.id} rowTestId="ar-control-rule-row"
                empty={<ARListState loading={loadingRules} error={errorRules}>{tr("receivables:control.no_rules")}</ARListState>}
                columns={[
                  text("trigger", tr("receivables:control.col_trigger"), (r) => r.trigger_condition, { kind: "primary", cellClassName: "font-medium" }),
                  { key: "channel", label: tr("receivables:control.col_channel"), filter: "values", text: (r) => channelLabel(r.channel), cell: (r) => <Channel channel={r.channel} /> },
                  text("recipients", tr("receivables:control.col_recipients"), (r) => r.recipients, { wide: true, cellClassName: "text-muted-foreground" }),
                  { key: "status", label: tr("receivables:control.col_status"), filter: "values", text: (r) => tr(`receivables:control.${r.is_active ? "active" : "paused"}`),
                    cell: (r) => <StatusBadge status={r.is_active ? "success" : "warning"} label={r.is_active ? tr("receivables:control.active") : tr("receivables:control.paused")} /> },
                  day("last", tr("receivables:control.col_last"), (r) => r.last_triggered_at?.slice(0, 10) ?? null),
                  amount("count", tr("receivables:control.col_count"), (r) => r.trigger_count),
                  { key: "actions", label: tr("receivables:control.col_actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right",
                    cell: (r) => <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => toggleRule.mutate({ id: r.id, is_active: !r.is_active })}>{r.is_active ? tr("receivables:control.pause") : tr("receivables:control.resume")}</Button> },
                ]} />
            </div>
          )}
          {notifView === "log" && (
            <div className="min-w-0 bg-card border border-border rounded-lg">
              <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.log_title")}</h3></div>
              <LedgerList<ARNotificationLogEntry> id="ar-notification-log" label={tr("receivables:control.log_title")} rows={errorLog ? [] : notifLog} rowKey={(n) => n.id} rowTestId="ar-notification-row"
                empty={<ARListState loading={loadingLog} error={errorLog}>{tr("receivables:control.no_log")}</ARListState>}
                columns={[
                  { key: "sent", label: tr("receivables:control.col_sent"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (n) => formatDateTime(n.sent_at), sort: (n) => n.sent_at },
                  text("customer", tr("receivables:control.col_customer"), (n) => n.customer_name, { kind: "primary", cellClassName: "font-medium" }),
                  { key: "channel", label: tr("receivables:control.col_channel"), filter: "values", text: (n) => channelLabel(n.channel), cell: (n) => <Channel channel={n.channel} /> },
                  text("detail", tr("receivables:control.col_detail"), (n) => n.detail, { wide: true, cellClassName: "text-muted-foreground" }),
                  { key: "status", label: tr("receivables:control.col_status"), filter: "values", text: (n) => sentLabel(n.status),
                    cell: (n) => <StatusBadge status={n.status === "failed" ? "error" : n.status === "pending" ? "warning" : "success"} label={sentLabel(n.status)} /> },
                ]} />
            </div>
          )}
        </div>
      )}</TabsContent>

      <TabsContent value="dunning">{activeTab === "dunning" && <ARDunningPanel />}</TabsContent>

      {/* AUDIT */}
      <TabsContent value="audit">{activeTab === "audit" && (
        <div className="min-w-0 bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border">
            <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.audit_title")}</h3>
            <p className="text-[11px] text-muted-foreground">{tr("receivables:control.audit_hint")}</p>
          </div>
          <LedgerList<any> id="ar-audit" label={tr("receivables:control.audit_title")} rows={errorAudit ? [] : auditTrail} rowKey={(a) => a.id} rowTestId="ar-audit-row"
            empty={<ARListState loading={loadingAudit} error={errorAudit}>{tr("receivables:control.no_audit")}</ARListState>}
            columns={[
              { key: "date", label: tr("receivables:control.col_date"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (a) => formatDateTime(a.created_at), sort: (a) => a.created_at },
              text("user", tr("receivables:control.col_user"), (a) => person(a.user_name), { cellClassName: "font-medium" }),
              { key: "action", label: tr("receivables:control.col_action"), filter: "values", text: (a) => auditActionLabel(a.action),
                cell: (a) => <StatusBadge status={a.action === "Posted" ? "success" : a.action === "Rejected" ? "error" : "info"} label={auditActionLabel(a.action)} /> },
              text("batch", tr("receivables:control.col_batch"), (a) => a.batch_id, { kind: "primary", cellClassName: "font-mono md:whitespace-nowrap" }),
              text("detail", tr("receivables:control.col_detail"), (a) => auditDetail(a), { wide: true, cellClassName: "text-muted-foreground" }),
            ]} />
        </div>
      )}</TabsContent>

      {/* PERIOD LOCKS */}
      <TabsContent value="locks">{activeTab === "locks" && (
        <div className="min-w-0 bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground">{tr("receivables:control.locks_title")}</h3>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <PeriodLockCreate />
              <Link to="/settings?tab=fiscal" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0">{tr("receivables:control.calendar_link")}</Link>
            </div>
          </div>
          <LedgerList<PeriodLock> id="ar-period-locks" label={tr("receivables:control.locks_title")} rows={errorLocks ? [] : locks} rowKey={(p) => p.id} rowTestId="ar-period-row"
            empty={<ARListState loading={loadingLocks} error={errorLocks}>{tr("receivables:control.no_locks")}</ARListState>}
            columns={[
              { key: "period", label: tr("receivables:control.col_period"), kind: "primary", cellClassName: "font-medium", text: (p) => formatMonth(p.period), sort: (p) => p.period },
              { key: "status", label: tr("receivables:control.col_status"), filter: "values", text: (p) => tr(`receivables:control.${p.status === "closed" ? "closed" : "open"}`),
                cell: (p) => <StatusBadge status={p.status === "closed" ? "success" : "info"} label={p.status === "closed" ? tr("receivables:control.closed") : tr("receivables:control.open")} /> },
              text("closed_by", tr("receivables:control.col_closed_by"), (p) => person(p.closed_by), { cellClassName: "text-muted-foreground" }),
              day("closed_at", tr("receivables:control.col_closed_at"), (p) => p.closed_at?.slice(0, 10) ?? null),
              { key: "action", label: tr("receivables:control.col_action"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right",
                cell: (p) => p.status === "open" ? (
                  <Button size="sm" variant="outline" className="h-7 text-xs" disabled={toggleLock.isPending}
                    onClick={() => toggleLock.mutate({ period: p.period, module: "AR", close: true })}>
                    {tr("receivables:control.close")}
                  </Button>
                ) : (
                  // Réouverture : motif obligatoire, dans le calendrier central.
                  <Link to="/settings?tab=fiscal" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline md:min-h-0">{tr("receivables:control.reopen")}</Link>
                ) },
            ]} />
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
      <Input type="month" className="h-8 text-xs" value={period} onChange={e => setPeriod(e.target.value)} aria-label={tr("receivables:control.period_to_close")} />
      <Button size="sm" variant="outline" className="h-8 text-xs" disabled={toggle.isPending || !period}
        onClick={() => toggle.mutate({ period, module: "AR", close: true })}>{tr("receivables:control.close_period")}</Button>
    </div>
  );
}
