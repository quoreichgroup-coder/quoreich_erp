import { LedgerList, text } from "@/components/ledger-grid";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, Check, ChevronDown, ChevronRight, History, Loader2, Lock, LockOpen, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { useGlDocumentSettings } from "@/hooks/use-gl-books";
import { printSignatures } from "@/lib/gl-books";
import { dateFr } from "@/lib/document-pdf";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  useCloseFiscalYear, useCreateFiscalYear, useFiscalCalendar, useFiscalCalendarAudit, useOpenFiscalYear, useReopenFiscalYear, useSetPeriodStatus,
  useFiscalClosePreview, useOpeningBalances, useFiscalCloseSettings,
} from "@/hooks/use-fiscal-calendar";
import {
  blockedReason, cellStatus, closingSequence, endAfterMonths, periodLabel,
  suggestNextFiscalYear, yearProgress, type FiscalPeriod, type FiscalYear,
} from "@/lib/fiscal-calendar";

const AUDIT_ACTIONS = ["fiscal_year_created", "fiscal_year_opened", "fiscal_year_closed", "fiscal_year_reopened", "period_closed", "period_reopened"];

/**
 * Exercices et périodes : le seul endroit où se décident les clôtures (calendrier fiscal de
 * Sage 300, OB52 de SAP). Une ligne par période, une colonne par module ; la base applique l'ordre
 * de clôture, le motif de réouverture et l'interdiction de saisir hors d'un exercice ouvert.
 */
/** French keeps the shared periodLabel byte for byte (tutorial and journeys select on it); other languages use Intl. */
function usePeriodName() {
  const { i18n } = useTranslation();
  return (code: string) => {
    if (i18n.language?.startsWith("fr")) return periodLabel(code);
    const [y, m] = code.split("-").map(Number);
    return new Intl.DateTimeFormat(i18n.language, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
  };
}

export function FiscalCalendarPanel() {
  const { t } = useTranslation("gl");
  const calendar = useFiscalCalendar();
  const access = useMyAccess();
  const canClose = access.data?.permissions.includes("periods.close") ?? false;
  const canReopenYear = access.data?.permissions.includes("periods.reopen_year") ?? false;
  const canReopen = access.data?.permissions.includes("periods.reopen") ?? false;
  const [expanded, setExpanded] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [showAudit, setShowAudit] = useState(false);

  const years = calendar.data?.years ?? [];
  useEffect(() => {
    if (expanded === null && years.length > 0) {
      const today = new Date().toISOString().slice(0, 10);
      setExpanded((years.find((y) => y.start_date <= today && today <= y.end_date) ?? years.at(-1))!.id);
    }
  }, [years, expanded]);

  if (calendar.isLoading) {
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> {t("fiscal_calendar.loading")}</p>;
  }
  if (calendar.isError || !calendar.data) {
    return (
      <div className="bg-card border border-destructive/40 rounded-lg p-4 space-y-2" role="alert">
        <p className="text-sm text-destructive">{t("fiscal_calendar.unreadable", { message: (calendar.error as Error)?.message ?? t("fiscal_calendar.unknown_error") })}</p>
        <Button size="sm" variant="outline" onClick={() => calendar.refetch()}>{t("fiscal_calendar.retry")}</Button>
      </div>
    );
  }
  const { periods, modules, locks } = calendar.data;
  // La base ne rouvre que le plus récent des exercices clos : seul celui-là porte le bouton.
  const lastClosed = years.filter((y) => y.status === "closed").sort((a, b) => b.start_date.localeCompare(a.start_date))[0]?.id;

  return (
    <div className="space-y-4" data-testid="fiscal-calendar-panel">
      {canClose && <CloseSettingSwitch />}
      <div className="bg-card border border-border rounded-lg p-5 space-y-2">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><CalendarDays className="w-4 h-4" /> {t("fiscal_calendar.title")}</h3>
        <p className="text-xs text-muted-foreground max-w-3xl">
          {t("fiscal_calendar.intro")}
        </p>
        {years.length === 0 && (
          <p className="text-xs text-foreground bg-muted/50 rounded px-3 py-2" data-testid="fiscal-no-year">
            {t("fiscal_calendar.no_year")}
          </p>
        )}
        {!canClose && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Lock className="w-3.5 h-3.5" />
            {t("fiscal_calendar.read_only")}</p>
        )}
      </div>

      {canClose && <NewFiscalYear years={years} />}

      <div className="bg-card border border-border rounded-lg divide-y divide-border">
        {years.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{t("fiscal_calendar.no_years")}</p>}
        {[...years].reverse().map((fy) => {
          const fyPeriods = periods.filter((p) => p.fiscal_year_id === fy.id);
          const progress = yearProgress(fyPeriods, locks, modules);
          const open = expanded === fy.id;
          return (
            <div key={fy.id} data-testid={`fiscal-year-${fy.code}`}>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <Button variant="ghost" type="button" className="flex flex-wrap items-center gap-2 text-left flex-1 min-w-[220px] h-auto justify-start whitespace-normal" onClick={() => setExpanded(open ? null : fy.id)}
                  aria-expanded={open}>
                  {open ? <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" /> : <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" />}
                  <span className="text-xs font-semibold text-foreground">{t("fiscal_calendar.year", { code: fy.code })}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {formatDate(fy.start_date)} → {formatDate(fy.end_date)} · {t("fiscal_calendar.periods_count", { count: fyPeriods.length })}
                  </span>
                </Button>
                <span className="text-[11px] text-muted-foreground tabular-nums">{t("fiscal_calendar.closings", { closed: progress.closed, total: progress.total })}</span>
                <span className={cn("text-[11px] px-2 py-0.5 rounded font-medium",
                  fy.status === "open" ? "bg-success/15 text-success" : fy.status === "closed" ? "bg-muted text-muted-foreground" : "bg-primary/10 text-primary")}>
                  {t(`fiscal_calendar.status.${fy.status}`)}
                </span>
                {fy.status === "closed" && (fy as { result_amount?: number | null }).result_amount != null && (
                  <span className="text-[11px] tabular-nums" data-testid={`fiscal-result-${fy.code}`}>
                    {t("fiscal_calendar.result", { amount: fmtAmount(Number((fy as { result_amount?: number | null }).result_amount)) })}</span>
                )}
                <OpeningBalancesButton fy={fy} />
                {canClose && fy.status === "open" && (
                  <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setPreview(preview === fy.id ? null : fy.id)}
                    data-testid={`fiscal-preview-${fy.code}`}>{t("fiscal_calendar.preview")}</Button>
                )}
                {canReopenYear && fy.id === lastClosed && <ReopenYearButton fy={fy} />}
                {canClose && <YearActions fy={fy} complete={progress.total > 0 && progress.closed === progress.total} />}
              </div>
              {preview === fy.id && <ClosePreview fy={fy} />}
              {open && (
                <PeriodGrid fy={fy} periods={fyPeriods} canClose={canClose} canReopen={canReopen} calendar={calendar.data} />
              )}
            </div>
          );
        })}
      </div>

      {(canClose || canReopen) && (
        <div>
          <Button size="sm" variant="ghost" className="h-7 text-xs gap-1.5" onClick={() => setShowAudit(!showAudit)}>
            <History className="w-3.5 h-3.5" /> {showAudit ? t("fiscal_calendar.hide_log") : t("fiscal_calendar.log")}
          </Button>
          {showAudit && <AuditTable modules={modules} />}
        </div>
      )}
    </div>
  );
}

function NewFiscalYear({ years }: { years: FiscalYear[] }) {
  const { t } = useTranslation("gl");
  const create = useCreateFiscalYear();
  const suggestion = suggestNextFiscalYear(years);
  const first = years.length === 0;
  const [start, setStart] = useState(suggestion.start.slice(0, 7));
  const [months, setMonths] = useState(12);
  useEffect(() => { setStart(suggestion.start.slice(0, 7)); }, [suggestion.start]);
  const startDate = `${start}-01`;
  const end = endAfterMonths(startDate, first ? months : 12);

  return (
    <div className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-end gap-3" data-testid="fiscal-new-year">
      <label className="block text-xs space-y-1">
        <span className="block text-muted-foreground">{t("fiscal_calendar.start")}</span>
        <Input type="month" value={start} disabled={!first} onChange={(e) => setStart(e.target.value)} className="h-9 w-40" />
      </label>
      <label className="block text-xs space-y-1">
        <span className="block text-muted-foreground">{t("fiscal_calendar.duration")}</span>
        <Input type="number" min={1} max={18} value={first ? months : 12} disabled={!first} className="h-9 w-24"
          onChange={(e) => setMonths(Math.max(1, Math.min(18, Number(e.target.value) || 12)))} />
      </label>
      <p className="text-xs text-muted-foreground pb-2">
        {t("fiscal_calendar.end", { date: formatDate(end) })}
        {first ? t("fiscal_calendar.first_hint") : t("fiscal_calendar.next_hint")}
      </p>
      <Button size="sm" className="gap-1" disabled={create.isPending || !start} onClick={() => create.mutate({ start: startDate, end })}
        data-testid="fiscal-create-year">
        {create.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} {t("fiscal_calendar.create")}
      </Button>
    </div>
  );
}

function YearActions({ fy, complete }: { fy: FiscalYear; complete: boolean }) {
  const { t } = useTranslation("gl");
  const openFy = useOpenFiscalYear();
  const closeFy = useCloseFiscalYear();
  if (fy.status === "not_open") {
    return <Button size="sm" variant="outline" className="h-7 text-xs" disabled={openFy.isPending}
      onClick={() => openFy.mutate(fy.id)} data-testid={`fiscal-open-${fy.code}`}>{t("fiscal_calendar.open")}</Button>;
  }
  if (fy.status === "open") {
    return <Button size="sm" variant="outline" className="h-7 text-xs" disabled={closeFy.isPending || !complete}
      title={complete ? t("fiscal_calendar.final_close") : t("fiscal_calendar.all_periods")}
      onClick={async () => {
        if ((await appConfirm(t("fiscal_calendar.confirm_close", { code: fy.code })))) closeFy.mutate(fy.id);
      }} data-testid={`fiscal-close-${fy.code}`}>{t("fiscal_calendar.close_year")}</Button>;
  }
  return null;
}

/** V541 : réouverture exceptionnelle, motivée ; l'écriture de résultat est contre-passée et les périodes restent clôturées. */
function ReopenYearButton({ fy }: { fy: FiscalYear }) {
  const { t } = useTranslation("gl");
  const reopen = useReopenFiscalYear();
  return <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" disabled={reopen.isPending} data-testid={`fiscal-reopen-${fy.code}`}
    title={t("fiscal_calendar.reopen_year_hint")}
    onClick={async () => {
      const reason = await appPrompt(t("fiscal_calendar.reopen_year_reason", { code: fy.code }));
      if (reason?.trim()) reopen.mutate({ id: fy.id, reason: reason.trim() });
    }}><LockOpen className="h-3.5 w-3.5" />{t("fiscal_calendar.reopen_year")}</Button>;
}

function PeriodGrid({ fy, periods, canClose, canReopen, calendar }: {
  fy: FiscalYear; periods: FiscalPeriod[]; canClose: boolean; canReopen: boolean;
  calendar: NonNullable<ReturnType<typeof useFiscalCalendar>["data"]>;
}) {
  const { modules, locks } = calendar;
  const { t } = useTranslation("gl");
  const periodName = usePeriodName();
  const setStatus = useSetPeriodStatus();
  const [reopen, setReopen] = useState<{ period: string; module: string } | null>(null);
  const [closingAll, setClosingAll] = useState<string | null>(null);
  const editable = fy.status === "open";

  const closeAll = async (period: string) => {
    setClosingAll(period);
    try {
      for (const m of closingSequence(locks, modules, period)) {
        await setStatus.mutateAsync({ period, module: m.code, status: "closed" });
      }
    } catch {
      /* le message de la base est déjà affiché ; on s'arrête au premier refus */
    } finally {
      setClosingAll(null);
    }
  };

  return (
    <div className="px-4 pb-4 overflow-x-auto" data-testid={`fiscal-grid-${fy.code}`}>
      <Table aria-label={t("fiscal_calendar.title")} className="w-full text-[11px] border-collapse">
        <thead>
          <tr className="text-muted-foreground">
            <th className="text-left font-medium py-2 pr-3 sticky left-0 bg-card">{t("fiscal_calendar.period")}</th>
            {modules.map((m) => <th key={m.code} className={cn("font-medium px-1.5 py-2 text-center whitespace-nowrap", m.is_ledger && "text-foreground")}>{m.label}</th>)}
            {editable && canClose && <th className="px-1.5" />}
          </tr>
        </thead>
        <tbody>
          {periods.map((p) => {
            const remaining = closingSequence(locks, modules, p.code);
            return (
              <tr key={p.code} className="border-t border-border">
                <td className="py-1.5 pr-3 whitespace-nowrap sticky left-0 bg-card">
                  <span className="text-muted-foreground tabular-nums mr-2">P{p.period_no}</span>
                  <span className="text-foreground">{periodName(p.code)}</span>
                </td>
                {modules.map((m) => {
                  const status = cellStatus(locks, p.code, m.code);
                  const target = status === "closed" ? "open" : "closed";
                  const blocked = blockedReason(locks, modules, p.code, m.code, target);
                  const allowed = editable && (target === "closed" ? canClose : canReopen) && !blocked;
                  const lock = locks.find((l) => l.period === p.code && l.module === m.code);
                  return (
                    <td key={m.code} className="px-1 py-1 text-center">
                      <Button variant="ghost"
                        type="button"
                        disabled={!allowed || setStatus.isPending}
                        onClick={() => (target === "open" ? setReopen({ period: p.code, module: m.code })
                          : setStatus.mutate({ period: p.code, module: m.code, status: "closed" }))}
                        title={[
                          `${m.label} — ${periodName(p.code)} : ${status === "closed" ? t("fiscal_calendar.cell_closed") : t("fiscal_calendar.cell_open")}`,
                          lock?.reason ? t("fiscal_calendar.reason_line", { reason: lock.reason }) : "",
                          !editable ? t("fiscal_calendar.year_status", { status: t(`fiscal_calendar.status.${fy.status}`).toLowerCase() }) : blocked ?? "",
                        ].filter(Boolean).join("\n")}
                        aria-label={`${m.label} ${periodName(p.code)} : ${status === "closed" ? t("fiscal_calendar.cell_reopen") : t("fiscal_calendar.cell_close")}`}
                        data-testid={`fiscal-cell-${p.code}-${m.code}`}
                        className={cn("inline-flex items-center justify-center w-8 h-7 rounded border transition-colors",
                          status === "closed" ? "bg-muted border-border text-muted-foreground" : "bg-card border-border text-success",
                          allowed && "hover:border-primary hover:text-primary", !allowed && "opacity-60 cursor-not-allowed")}>
                        {status === "closed" ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
                      </Button>
                    </td>
                  );
                })}
                {editable && canClose && (
                  <td className="px-1.5 text-right whitespace-nowrap">
                    {remaining.length === 0 ? (
                      <span className="inline-flex items-center gap-1 text-muted-foreground"><Check className="w-3 h-3" /> {t("fiscal_calendar.closed")}</span>
                    ) : (
                      <Button size="sm" variant="ghost" className="h-7 text-[11px]" disabled={closingAll !== null || setStatus.isPending}
                        onClick={() => closeAll(p.code)} data-testid={`fiscal-close-all-${p.code}`}>
                        {closingAll === p.code ? <Loader2 className="w-3 h-3 animate-spin" /> : t("fiscal_calendar.close_period")}
                      </Button>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
      <p className="mt-2 text-[10px] text-muted-foreground flex flex-wrap gap-3">
        <span className="inline-flex items-center gap-1"><LockOpen className="w-3 h-3 text-success" /> {t("fiscal_calendar.open_label")}</span>
        <span className="inline-flex items-center gap-1"><Lock className="w-3 h-3" /> {t("fiscal_calendar.closed")}</span>
        <span>{t("fiscal_calendar.legend")}</span>
      </p>
      <ReopenDialog target={reopen} modules={modules} onClose={() => setReopen(null)}
        onConfirm={(reason) => {
          if (!reopen) return;
          setStatus.mutate({ ...reopen, status: "open", reason }, { onSuccess: () => setReopen(null) });
        }} pending={setStatus.isPending} />
    </div>
  );
}

function ReopenDialog({ target, modules, onClose, onConfirm, pending }: {
  target: { period: string; module: string } | null; modules: { code: string; label: string }[];
  onClose: () => void; onConfirm: (reason: string) => void; pending: boolean;
}) {
  const { t } = useTranslation("gl");
  const periodName = usePeriodName();
  const [reason, setReason] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (target) setReason(""); }, [target]);
  const label = modules.find((m) => m.code === target?.module)?.label ?? target?.module;
  return (
    <Dialog open={target !== null} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent onOpenAutoFocus={(e) => { e.preventDefault(); ref.current?.focus(); }}>
        <DialogHeader>
          <DialogTitle>{t("fiscal_calendar.reopen_title", { module: label, period: target ? periodName(target.period) : "" })}</DialogTitle>
          <DialogDescription>{t("fiscal_calendar.reopen_hint")}</DialogDescription>
        </DialogHeader>
        <Textarea ref={ref} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500}
          placeholder={t("fiscal_calendar.reopen_placeholder")} aria-label={t("fiscal_calendar.reopen_reason")} data-testid="fiscal-reopen-reason" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("fiscal_calendar.cancel")}</Button>
          <Button disabled={!reason.trim() || pending} onClick={() => onConfirm(reason.trim())} data-testid="fiscal-reopen-confirm">
            {pending ? <Loader2 className="w-4 h-4 animate-spin" /> : t("fiscal_calendar.reopen")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AuditTable({ modules }: { modules: { code: string; label: string }[] }) {
  const { t } = useTranslation("gl");
  const periodName = usePeriodName();
  const audit = useFiscalCalendarAudit(true);
  const label = useMemo(() => new Map(modules.map((m) => [m.code, m.label])), [modules]);
  if (audit.isLoading) return <p className="text-sm text-muted-foreground mt-2">{t("fiscal_calendar.log_loading")}</p>;
  if (audit.isError) return <p className="text-sm text-destructive mt-2" role="alert">{t("fiscal_calendar.log_unreadable", { message: (audit.error as Error)?.message })}</p>;
  const rows = audit.data ?? [];
  return (
    <div className="mt-2 min-w-0 bg-card border border-border rounded-lg" data-testid="fiscal-audit">
      <LedgerList<(typeof rows)[number]> id="fiscal-log" rows={rows} rowKey={(r) => String(r.seq)} label={t("fiscal_calendar.log")} empty={t("fiscal_calendar.log_empty")}
        columns={[
          { key: "date", label: t("fiscal_calendar.col_date"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (r) => formatDateTime(r.created_at), sort: (r) => r.created_at },
          text("change", t("fiscal_calendar.col_change"), (r) => (AUDIT_ACTIONS.includes(r.action) ? t(`fiscal_calendar.audit.${r.action}`) : r.action), { kind: "primary", filter: "values" }),
          text("period", t("fiscal_calendar.col_period"), (r) => (r.period ? periodName(r.period) : r.fiscal_year_code)),
          text("module", t("fiscal_calendar.col_module"), (r) => (r.module ? label.get(r.module) ?? r.module : ""), { filter: "values" }), text("reason", t("fiscal_calendar.col_reason"), (r) => r.reason, { wide: true }),
        ]} />
    </div>
  );
}

// Locale de l'utilisateur (préférences de format), jamais « fr-FR » en dur.
const fmtAmount = (n: number) => formatNumber(n, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Paramètres de clôture : écriture de détermination du résultat (V121), seconde personne à la réouverture (V541). */
function CloseSettingSwitch() {
  const { t } = useTranslation("gl");
  const { query, save } = useFiscalCloseSettings();
  return (
    <div className="space-y-3 text-xs bg-card border border-border rounded-lg p-3" data-testid="fiscal-close-setting">
      {([["post_result_entry", "setting"], ["reopen_second_person", "setting_second"]] as const).map(([key, label]) => (
        <label key={key} className="flex items-start gap-3">
          <input type="checkbox" className="mt-0.5" checked={query.data?.[key] ?? true} disabled={query.isLoading || save.isPending}
            onChange={(e) => save.mutate({ [key]: e.target.checked })} aria-label={t(`fiscal_calendar.${label}_aria`)} />
          <span>{t(`fiscal_calendar.${label}`)}
            <span className="block text-muted-foreground">{t(`fiscal_calendar.${label}_hint`)}</span></span>
        </label>
      ))}
    </div>
  );
}

/** Aperçu avant clôture : produits, charges, résultat et ce qui bloque encore. */
function ClosePreview({ fy }: { fy: FiscalYear }) {
  const { t } = useTranslation("gl");
  const q = useFiscalClosePreview(fy.id);
  const closeFy = useCloseFiscalYear();
  if (q.isLoading) return <div className="px-4 pb-3"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (q.error || !q.data) return <p className="px-4 pb-3 text-xs text-destructive">{(q.error as Error)?.message ?? t("fiscal_calendar.preview_unavailable")}</p>;
  const d = q.data;
  const blockers = [
    d.open_periods > 0 && t("fiscal_calendar.open_periods", { count: d.open_periods }),
    d.draft_entries > 0 && t("fiscal_calendar.draft_entries", { count: d.draft_entries }),
    d.post_result_entry && d.missing_roles.length > 0 && t("fiscal_calendar.missing_roles", { roles: d.missing_roles.join(", ") }),
    d.stock_entry_missing === "block" && t("fiscal_calendar.stock_entry_missing"),
  ].filter(Boolean) as string[];
  return (
    <div className="mx-4 mb-3 bg-muted/30 border border-border rounded-lg p-3 text-xs space-y-2" data-testid={`fiscal-close-preview-${fy.code}`}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div><div className="text-muted-foreground">{t("fiscal_calendar.revenue")}</div><div className="font-semibold tabular-nums">{fmtAmount(d.revenue)}</div></div>
        <div><div className="text-muted-foreground">{t("fiscal_calendar.expense")}</div><div className="font-semibold tabular-nums">{fmtAmount(d.expense)}</div></div>
        <div><div className="text-muted-foreground">{d.result >= 0 ? t("fiscal_calendar.profit") : t("fiscal_calendar.loss")}</div>
          <div className={cn("font-semibold tabular-nums", d.result < 0 && "text-destructive")} data-testid={`fiscal-preview-result-${fy.code}`}>{fmtAmount(d.result)}</div></div>
      </div>
      <p className="text-muted-foreground">{d.post_result_entry
        ? t("fiscal_calendar.will_post")
        : t("fiscal_calendar.no_post")}</p>
      {d.stock_entry_missing === "warn" && <p className="text-foreground">{t("fiscal_calendar.stock_entry_missing")}</p>}
      {blockers.length > 0
        ? <ul className="text-destructive list-disc pl-4">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        : <Button size="sm" className="h-7 text-xs" disabled={closeFy.isPending} data-testid={`fiscal-close-confirm-${fy.code}`}
            onClick={async () => { if ((await appConfirm(t("fiscal_calendar.confirm_close", { code: fy.code })))) closeFy.mutate(fy.id); }}>
            {t("fiscal_calendar.close_year_code", { code: fy.code })}</Button>}
    </div>
  );
}

/** État des à-nouveaux de l'exercice : soldes de bilan à la veille de son ouverture, imprimable et exportable. */
function OpeningBalancesButton({ fy }: { fy: FiscalYear }) {
  const { t } = useTranslation("gl");
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const [want, setWant] = useState(false);
  const q = useOpeningBalances(want ? fy.id : null);
  if (!want) {
    return <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setWant(true)} data-testid={`fiscal-opening-${fy.code}`}>{t("fiscal_calendar.opening")}</Button>;
  }
  if (q.isLoading) return <Loader2 className="w-4 h-4 animate-spin" />;
  const rows = q.data ?? [];
  const debit = rows.reduce((t, r) => t + Number(r.debit), 0);
  const credit = rows.reduce((t, r) => t + Number(r.credit), 0);
  return (
    <DocumentPrintButtons testId={`fiscal-opening-print-${fy.code}`} disabled={rows.length === 0} build={() => ({
      title: t("fiscal_calendar.opening_title", { code: fy.code }), fileName: `a-nouveaux-${fy.code}`, amountInWords: false, currency,
      subtitle: t("fiscal_calendar.opening_subtitle", { date: dateFr(fy.start_date), currency }),
      header: [[t("fiscal_calendar.h_year"), fy.code], [t("fiscal_calendar.h_opening"), dateFr(fy.start_date)], [t("fiscal_calendar.h_currency"), currency]],
      signatures: printSignatures(settings, "report"),
      columns: [{ label: t("fiscal_calendar.c_account") }, { label: t("fiscal_calendar.c_name") }, { label: t("fiscal_calendar.c_debit"), align: "right" }, { label: t("fiscal_calendar.c_credit"), align: "right" }],
      rows: rows.map((r) => [r.account_code ?? "—", r.account_name, fmtAmount(Number(r.debit)), fmtAmount(Number(r.credit))]),
      footer: [[t("fiscal_calendar.f_debit"), fmtAmount(debit)], [t("fiscal_calendar.f_credit"), fmtAmount(credit)], [t("fiscal_calendar.f_gap"), fmtAmount(debit - credit), true]],
    })} />
  );
}
