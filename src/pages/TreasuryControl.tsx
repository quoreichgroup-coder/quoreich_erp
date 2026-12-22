import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { BankReconciliation } from "@/components/BankReconciliation";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { ExportButtons } from "@/components/ExportButtons";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle, AlertTriangle, Eye, ShieldCheck, Lock, Loader2, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMyTreasuryRoles, useReconciliationStatus } from "@/hooks/use-treasury-data";
import { canDo, missingRoleHint } from "@/lib/treasury-roles";
import { currentPeriod, isValidTreasuryPeriod, isPeriodInAllowedRange, DEFAULT_PERIOD_RANGE } from "@/lib/treasury-close";
import { useCloseTreasuryPeriod, useTreasuryCloseHistory, type TreasuryCloseHistoryRow } from "@/hooks/use-treasury-close";
import { useTreasuryIdempotentAudit } from "@/hooks/use-treasury-idempotent-audit";
import { safeExportTreasuryCloseReport, treasuryCloseBalance, treasuryCloseStatus } from "@/lib/treasury-close-report";
import { toast } from "sonner";
import { apiGet, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDateTime, formatNumber } from "@/lib/locale-format";

const tabs = lazyValue(() => [
  { id: "reconciliation", label: tr("treasury:control.reconciliation"), icon: CheckCircle },
  { id: "close", label: tr("treasury:close.tab"), icon: Lock },
  { id: "limits", label: tr("treasury:control.limits_tab"), icon: AlertTriangle },
  { id: "audit", label: tr("treasury:control.audit_tab"), icon: Eye },
]);

const fmt = (n: number) => formatNumber(n);

export default function TreasuryControl() {
  useTranslation("treasury");
  const [activeTab, setActiveTab] = useState("reconciliation");
  const perms = useMyTreasuryRoles();
  // Indicateurs calculés : statut de rapprochement par compte et limites de trésorerie (V107).
  const { data: recon = [], error: reconError, isPending: reconLoading, refetch: refreshRecon } = useReconciliationStatus();
  const { data: tenantIdKpi } = useTenantId();
  const { data: limits = [], error: limitsError, isPending: limitsLoading, refetch: refreshLimits } = useQuery({
    queryKey: ["treasury-limit-status", tenantIdKpi],
    enabled: Boolean(tenantIdKpi),
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/views/limits");
      const { data, error } = await (supabase as any).from("treasury_limit_status").select("*").eq("tenant_id", tenantIdKpi).order("name");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const fullyReconciled = (recon as any[]).filter((r) => Number(r.unreconciled_count) === 0).length;
  const openItems = (recon as any[]).reduce((t, r) => t + Number(r.unreconciled_count ?? 0), 0);
  const breaches = (limits as any[]).filter((l) => ["below_min", "above_max", "overdraft_exceeded"].includes(l.status)).length;
  const canClose = canDo(perms, "close_period");
  const [period, setPeriod] = useState<string>(currentPeriod());
  const closeMut = useCloseTreasuryPeriod();
  const { data: history = [], isLoading: histLoading, error: histError, refetch: refetchHistory, isFetching: histFetching } = useTreasuryCloseHistory(24);

  const alreadyClosed = useMemo(
    () => history.some((h) => h.period === period && h.status === "completed"),
    [history, period],
  );
  const periodEmpty = period.trim().length === 0;
  const periodValid = !periodEmpty && isValidTreasuryPeriod(period);
  const periodInRange = periodValid && isPeriodInAllowedRange(period);
  const validationError = !canClose
    ? missingRoleHint("close_period")
    : periodEmpty
      ? tr("treasury:close.period_empty")
      : !periodValid
        ? tr("treasury:close.period_invalid", { period })
        : !periodInRange
          ? tr("treasury:close.period_range", { period, past: DEFAULT_PERIOD_RANGE.maxPastMonths, future: DEFAULT_PERIOD_RANGE.maxFutureMonths })
          : alreadyClosed
            ? tr("treasury:close.already_done")
            : "";
  const disabledReason = validationError || (closeMut.isPending ? tr("treasury:close.running") : "");
  const canSubmit = canClose && periodValid && periodInRange && !alreadyClosed && !closeMut.isPending;

  const handleExportReport = (h: TreasuryCloseHistoryRow) => {
    void safeExportTreasuryCloseReport(h, (err) => {
      // Stable toast id → sonner replaces the existing toast on bursts instead
      // of stacking N duplicates. Buttons remain enabled and re-clickable.
      toast.error(tr("treasury:close.pdf_error"), {
        id: "treasury-pdf-error",
        description: err.message || tr("treasury:close.unexpected"),
      });
    });
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (canSubmit) closeMut.mutate(period);
  };

  return (
    <PageShell>
      <Breadcrumb items={[
        { label: tr("treasury:common.finance") },
        { label: tr("treasury:common.treasury"), href: "/treasury" },
        { label: tr("treasury:control.control") },
      ]} />

      <PageHeader title={tr("treasury:control.title")} />
      <GuidanceBanner title={tr("treasury:control.title")} description={tr("treasury:control.help")} />

      {reconError || limitsError ? <div role="alert" className="space-y-2 rounded-lg border border-border p-4 text-sm">
        <p className="text-destructive">{tr("treasury:control.kpi_error", { message: (reconError || limitsError)?.message })}</p>
        <Button size="sm" variant="outline" onClick={() => { void refreshRecon(); void refreshLimits(); }}>{tr("treasury:common.retry")}</Button>
      </div> : reconLoading || limitsLoading ? <p role="status">{tr("treasury:control.loading")}</p> : <>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {[
          { label: tr("treasury:control.fully"), value: `${fullyReconciled}/${recon.length}`, icon: CheckCircle, color: fullyReconciled === recon.length ? "text-success" : "text-warning" },
          { label: tr("treasury:control.open_items"), value: String(openItems), icon: AlertTriangle, color: openItems > 0 ? "text-warning" : "text-success" },
          { label: tr("treasury:control.breaches"), value: String(breaches), icon: ShieldCheck, color: breaches > 0 ? "text-destructive" : "text-success" },
        ].map(kpi => (
          <div key={kpi.label} className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-center gap-3">
            <kpi.icon className={cn("w-5 h-5", kpi.color)} />
            <div>
              <div className="text-xs text-muted-foreground">{kpi.label}</div>
              <div className="text-lg font-semibold text-foreground">{kpi.value}</div>
            </div>
          </div>
        ))}
      </div>
      </>}

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("treasury:common.views")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto">
        {tabs.map(t => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="reconciliation">{activeTab === "reconciliation" && <BankReconciliation />}</TabsContent>

      <TabsContent value="close">{activeTab === "close" && (
        <div className="space-y-3">
          <div className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="treasury-close-card">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-primary" />
              <h3 className="text-sm font-semibold text-foreground">{tr("treasury:close.card_title")}</h3>
            </div>
            <p className="text-xs text-muted-foreground">
              {tr("treasury:close.card_help")}
            </p>
            <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="treasury-close-period" className="text-xs">{tr("treasury:close.period_label")}</Label>
                <Input
                  id="treasury-close-period"
                  data-testid="treasury-close-period"
                  value={period}
                  onChange={(e) => setPeriod(e.target.value.trim())}
                  placeholder="2025-01"
                  className={cn("h-8 w-36 text-sm", validationError && !canSubmit && "border-destructive")}
                  disabled={closeMut.isPending}
                  aria-invalid={!periodValid}
                  aria-describedby="treasury-close-hint"
                />
              </div>
              <Button
                size="sm"
                type="submit"
                data-testid="treasury-close-button"
                disabled={!canSubmit}
                aria-busy={closeMut.isPending}
                title={disabledReason}
              >
                {closeMut.isPending ? (
                  <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> {tr("treasury:close.running")}</>
                ) : (
                  <><Lock className="w-3.5 h-3.5 mr-1.5" /> {tr("treasury:close.submit")}</>
                )}
              </Button>
            </form>
            {closeMut.isPending && (
              <div
                role="status"
                aria-live="polite"
                data-testid="treasury-close-progress"
                className="flex items-center gap-2 text-[11px] text-primary"
              >
                <Loader2 className="w-3 h-3 animate-spin" />
                {tr("treasury:close.progress")}
              </div>
            )}
            {!closeMut.isPending && validationError && (
              <div
                role="alert"
                data-testid="treasury-close-error"
                className={cn(
                  "text-[11px]",
                  !canClose || !periodValid || !periodInRange ? "text-destructive" : "text-muted-foreground",
                )}
                id="treasury-close-hint"
              >
                {validationError}
              </div>
            )}
          </div>

          <div className="bg-card border border-border rounded-lg">
            <div className="p-3 border-b border-border flex flex-wrap items-center justify-between">
              <h3 className="text-sm font-semibold text-foreground">{tr("treasury:close.history")}</h3>
              {histLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
            </div>
            {histError && <div role="alert" className="space-y-2 p-3 text-sm"><p className="text-destructive">{tr("treasury:close.history_error", { message: histError.message })}</p><Button size="sm" variant="outline" disabled={histFetching} onClick={() => void refetchHistory()}>{tr("treasury:common.retry")}</Button></div>}
            <Table aria-label={tr("treasury:close.history")} className="w-full text-xs" data-testid="treasury-close-history">
              <thead><tr className="border-b border-border bg-muted/30">
                {[tr("treasury:close.period"), tr("treasury:close.status"), tr("treasury:close.active_balance"), tr("treasury:close.accounts"), tr("treasury:close.reconciliations"), tr("treasury:close.closed_on"), tr("treasury:close.by"), tr("treasury:close.report")].map(h => (
                  <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
                ))}
              </tr></thead>
              <tbody>
                {history.length === 0 && !histLoading && !histError && (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-muted-foreground">{tr("treasury:close.none")}</td></tr>
                )}
                {history.map((h: TreasuryCloseHistoryRow) => (
                  <tr key={h.id} className="border-b border-border hover:bg-muted/20" data-testid={`treasury-close-row-${h.period}`}>
                    <td className="px-3 py-2 font-mono">{h.period}</td>
                    <td className="px-3 py-2">
                      <StatusBadge
                        status={h.status === "completed" ? "success" : h.status === "failed" ? "destructive" : "warning"}
                        label={treasuryCloseStatus[h.status]}
                      />
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{treasuryCloseBalance(h)}</td>
                    <td className="px-3 py-2 text-center">{h.accounts_count}</td>
                    <td className="px-3 py-2 text-center">{h.reconciliations_count}</td>
                    <td className="px-3 py-2 font-mono text-muted-foreground">{formatDateTime(h.closed_at)}</td>
                    <td className="px-3 py-2">{h.closed_by_name ?? "—"}</td>
                    <td className="px-3 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 text-[10px]"
                        data-testid={`treasury-close-report-${h.period}`}
                        onClick={() => handleExportReport(h)}
                        title={tr("treasury:close.report_hint")}
                      >
                        <FileText className="w-3 h-3 mr-1" /> {tr("treasury:control.pdf")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </div>
      )}</TabsContent>

      <TabsContent value="limits">{activeTab === "limits" && <TreasuryLimitsTab />}</TabsContent>

      <TabsContent value="audit">{activeTab === "audit" && (
        <TreasuryAuditTab history={history} />
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}

function TreasuryAuditTab({ history }: { history: TreasuryCloseHistoryRow[] }) {
  const { data: idem = [], isLoading, error, refetch, isFetching } = useTreasuryIdempotentAudit(50);
  const findHistory = (period: string | null) =>
    period ? history.find((h) => h.period === period) : undefined;

  return (
    <div className="space-y-3">
      <TreasuryAuditTrail />

      <div className="bg-card border border-border rounded-lg" data-testid="treasury-idempotent-panel">
        <div className="p-3 border-b border-border flex flex-wrap items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">{tr("treasury:close.retries")}</h3>
          {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />}
        </div>
        {error && <div role="alert" className="space-y-2 p-3 text-sm"><p className="text-destructive">{tr("treasury:close.retries_error", { message: error.message })}</p><Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>{tr("treasury:common.retry")}</Button></div>}
        <Table aria-label={tr("treasury:close.retries")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30">
            {[tr("treasury:close.when"), tr("treasury:close.actor"), tr("treasury:close.company"), tr("treasury:close.period"), tr("treasury:close.bounds"), tr("treasury:close.reused")].map(h => (
              <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
            ))}
          </tr></thead>
          <tbody>
            {idem.length === 0 && !isLoading && !error && (
              <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">{tr("treasury:close.no_retries")}</td></tr>
            )}
            {idem.map((row) => {
              const reused = findHistory(row.period);
              return (
                <tr key={row.id} className="border-b border-border hover:bg-muted/20" data-testid={`treasury-idempotent-row-${row.period ?? row.id}`}>
                  <td className="px-3 py-2 font-mono text-muted-foreground">{formatDateTime(row.created_at)}</td>
                  <td className="px-3 py-2 font-mono">{row.actor_id.slice(0, 8)}…</td>
                  <td className="px-3 py-2 font-mono" title={row.tenant_id} data-testid={`treasury-idempotent-tenant-${row.period ?? row.id}`}>
                    {row.tenant_id.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2 font-mono">{row.period ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-muted-foreground" data-testid={`treasury-idempotent-bounds-${row.period ?? row.id}`}>
                    {row.period_start && row.period_end ? `${row.period_start} → ${row.period_end}` : "—"}
                  </td>
                  <td className="px-3 py-2">
                    {reused ? (
                      <span className="font-mono text-muted-foreground" title={tr("treasury:close.closed_at", { date: formatDateTime(reused.closed_at) })}>
                        #{reused.id.slice(0, 8)} — {treasuryCloseStatus[reused.status]}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">{tr("treasury:close.not_in_history")}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
    </div>
  );
}

const LIMIT_STATUS = lazyValue<Record<string, [string, string]>>(() => ({
  overdraft_exceeded: ["error", tr("treasury:control.overdraft_exceeded")], overdraft_used: ["warning", tr("treasury:control.overdraft_used")], below_min: ["warning", tr("treasury:control.below_min")],
  above_max: ["info", tr("treasury:control.above_max")], ok: ["success", tr("treasury:control.ok")], not_monitored: ["neutral", tr("treasury:control.not_monitored")],
}));

/** Limites par compte de trésorerie (V107) : seuils saisis sur le compte, comparés au solde réel. */
function TreasuryLimitsTab() {
  const { data: tenantId } = useTenantId();
  const q = useQuery({
    queryKey: ["treasury-limit-status", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/views/limits");
      const { data, error } = await (supabase as any).from("treasury_limit_status").select("*").eq("tenant_id", tenantId).order("name");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const m = (v: unknown) => (v == null ? "—" : fmt(Number(v)));
  return (
    <div className="bg-card border border-border rounded-lg" data-testid="treasury-limits">
      <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{tr("treasury:control.limits")}</h3>
        <span className="text-[11px] text-muted-foreground">{tr("treasury:control.limits_help")}</span>
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <p className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</p> : (
        <Table aria-label={tr("treasury:control.limits")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {[tr("treasury:common.account"), tr("treasury:common.balance"), tr("treasury:control.minimum"), tr("treasury:control.maximum"), tr("treasury:control.overdraft_limit"), tr("treasury:control.available"), tr("treasury:control.overdraft_pct"), tr("treasury:accounts.state")].map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}
          </tr></thead>
          <tbody>
            {(q.data ?? []).length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{tr("treasury:control.none_active")}</td></tr>}
            {(q.data ?? []).map((l) => (
              <tr key={l.bank_account_id} data-testid="treasury-limit-row" className="border-b border-border/50">
                <td className="px-3 py-2 font-medium">{l.name} <span className="text-muted-foreground">({l.currency})</span></td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.balance)}</td><td className="px-3 py-2 text-right tabular-nums">{m(l.min_balance)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.max_balance)}</td><td className="px-3 py-2 text-right tabular-nums">{m(l.overdraft_limit)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{m(l.available)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.overdraft_used_pct == null ? "—" : `${fmt(Number(l.overdraft_used_pct))} %`}</td>
                <td className="px-3 py-2"><StatusBadge status={LIMIT_STATUS[l.status]?.[0] ?? "info"} label={LIMIT_STATUS[l.status]?.[1] ?? l.status} /></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

const AUDIT_KIND = lazyValue<Record<string, string>>(() => ({ movement: tr("treasury:control.movement"), statement: tr("treasury:control.statement"), reconciliation: tr("treasury:control.recon_kind"), close: tr("treasury:control.close_kind") }));

/** Piste d'audit de la trésorerie (V107) : mouvements, relevés importés, rapprochements, clôtures. */
function TreasuryAuditTrail() {
  const { data: tenantId } = useTenantId();
  const [kind, setKind] = useState("");
  const q = useQuery({
    queryKey: ["treasury-audit-trail", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/treasury/audit-trail");
      const all: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await (supabase as any).from("treasury_audit_trail").select("*").eq("tenant_id", tenantId)
          .order("occurred_at", { ascending: false }).range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const ids = [...new Set(all.map((r) => r.actor_id).filter(Boolean))];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data } = await (supabase as any).from("profiles").select("id, full_name").in("id", ids);
        for (const p of data ?? []) names.set(p.id, p.full_name ?? "");
      }
      return all.map((r) => ({ ...r, actor: r.actor_id ? names.get(r.actor_id) || "—" : tr("treasury:control.system") }));
    },
  });
  const rows = (q.data ?? []).filter((r) => !kind || r.kind === kind);
  return (
    <div className="bg-card border border-border rounded-lg" data-testid="treasury-audit-trail">
      <div className="p-3 border-b border-border flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground mr-auto">{tr("treasury:control.trail")}</h3>
        <select aria-label={tr("treasury:control.event_type")} className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{tr("treasury:control.all_events")}</option>{Object.entries(AUDIT_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <ExportButtons label={tr("treasury:control.export_trail")} rows={rows.map((r) => ({ date: formatDateTime(r.occurred_at), type: AUDIT_KIND[r.kind] ?? r.kind,
          action: r.action, compte: r.account_name ?? "", montant: r.amount == null ? "" : Number(r.amount), utilisateur: r.actor, detail: r.detail ?? "" }))}
          columns={[{ key: "date", header: tr("treasury:common.date") }, { key: "type", header: tr("treasury:control.type") }, { key: "action", header: tr("treasury:common.action") }, { key: "compte", header: tr("treasury:common.account") },
            { key: "montant", header: tr("treasury:common.amount") }, { key: "utilisateur", header: tr("treasury:common.user") }, { key: "detail", header: tr("treasury:control.detail") }]} filename="piste-audit-tresorerie" />
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <p className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</p> : (
        <div className="overflow-x-auto max-h-[60vh]">
          <Table aria-label={tr("treasury:control.trail")} className="w-full text-xs">
            <thead className="sticky top-0 bg-muted"><tr className="text-muted-foreground">{[tr("treasury:common.date"), tr("treasury:control.type"), tr("treasury:common.action"), tr("treasury:common.account"), tr("treasury:common.amount"), tr("treasury:common.user"), tr("treasury:control.detail")].map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("treasury:control.no_event")}</td></tr>}
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-border/50" data-testid="treasury-audit-row">
                  <td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(r.occurred_at)}</td><td>{AUDIT_KIND[r.kind] ?? r.kind}</td>
                  <td>{r.action}</td><td>{r.account_name ?? "—"}</td><td className="text-right tabular-nums pr-2">{r.amount == null ? "" : fmt(Number(r.amount))}</td>
                  <td>{r.actor}</td><td className="text-muted-foreground">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}
