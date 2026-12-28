import { useEffect, useState } from "react";
import { FieldSelect, formatDate } from "@/components/maintenance/MaintenanceCommon";
import { Section } from "@/components/maintenance/common/lines";
import { usePlanForecast } from "@/hooks/use-maintenance";
import { forecastMonths, immediateCalls, preparationDays, shiftedDay } from "@/lib/maintenance-plan-forecast";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";

const PERIODS = ["12", "24", "36"];
/** « 2027-03 » → « 03/27 ». */
const short = (month: string) => `${month.slice(5)}/${month.slice(2, 4)}`;

/**
 * Prévision des appels d'un plan, enregistré ou en cours de saisie (modèle SAP : voir les appels, puis programmer).
 * Lecture seule. `data` null : la saisie ne suffit pas encore à calculer.
 */
export function PlanForecastSection({ tenantId, data, unit, note, prefix }: {
  tenantId: string; data: Record<string, unknown> | null; unit?: string | null; note?: string; prefix: string;
}) {
  const [months, setMonths] = useState("12");
  // Le calcul attend la fin de la frappe : un appel par saisie, pas un par touche.
  const wanted = data ? JSON.stringify(data) : null;
  const [settled, setSettled] = useState(wanted);
  useEffect(() => {
    if (wanted === settled) return;
    const timer = setTimeout(() => setSettled(wanted), 350);
    return () => clearTimeout(timer);
  }, [wanted, settled]);
  const query = usePlanForecast(tenantId, wanted === null || settled === null ? null : { ...JSON.parse(settled), months: Number(months) });
  const forecast = wanted === null || query.error ? undefined : query.data;
  const stale = wanted !== settled || query.isPlaceholderData;
  const now = forecast ? immediateCalls(forecast) : 0;
  const strip = forecast ? forecastMonths(forecast) : [];
  const counter = (value: number) => `${formatNumber(Number(value))} ${unit ?? ""}`.trim();
  const preparation = (days: number | null) => days === null ? null : <div className={cn("text-xs", days === 0 ? "text-destructive" : "text-muted-foreground")}>
    {days === 0 ? tr("maintenance:plan.prepare_none") : tr("maintenance:plan.prepare_days", { n: days })}</div>;
  const estimated = <span className="text-xs text-muted-foreground"> {tr("maintenance:preventive.estimee")}</span>;

  return <Section title={tr("maintenance:plan.forecast_title")} action={<div className="w-32"><FieldSelect id={`${prefix}-forecast-months`}
    label={tr("maintenance:plan.forecast_period")} value={months} onChange={setMonths}
    options={PERIODS.map((n) => ({ value: n, label: tr("maintenance:plan.forecast_months", { n }) }))} /></div>}>
    <div className={cn("space-y-3", stale && forecast && "opacity-60")} aria-busy={stale} data-testid="eam-plan-forecast">
      {wanted === null && <p className="text-sm text-muted-foreground">{tr("maintenance:plan.forecast_incomplete")}</p>}
      {wanted !== null && query.error && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
      {wanted !== null && !forecast && !query.error && <p className="text-sm text-muted-foreground">{tr("maintenance:preventive.chargement")}</p>}
      {forecast && <>
        <p className="text-sm font-medium" aria-live="polite" data-testid="eam-plan-forecast-now">
          {now > 0 ? tr("maintenance:plan.forecast_now", { n: now }) : tr("maintenance:plan.forecast_later")}</p>
        {forecast.no_center && <p className="text-xs text-muted-foreground" data-testid="eam-plan-no-center">{tr("maintenance:plan.nwd_no_center")}</p>}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        {/* Vue d'ensemble : la liste dit la même chose en toutes lettres. */}
        {strip.length > 0 && <div aria-hidden="true" className="grid grid-cols-6 gap-1 sm:grid-cols-12" data-testid="eam-plan-forecast-strip">
          {strip.map((m) => <div key={m.month} className={cn("rounded-sm border px-0.5 py-1 text-center text-[10px] leading-tight",
            m.count > 0 ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground")}>
            <div>{short(m.month)}</div><div className="font-semibold tabular-nums">{m.count || "·"}</div></div>)}
        </div>}
        {/* Tableau serré à toutes les largeurs : douze fiches au téléphone repousseraient les boutons trop loin. */}
        {forecast.calls.length === 0
          ? <p className="text-sm text-muted-foreground">{tr("maintenance:preventive.aucune_echeance_prevue_sur_la_periode")}</p>
          : <table className="w-full text-left text-xs md:text-sm" aria-label={tr("maintenance:plan.forecast_title")}>
            <thead><tr className="border-b text-muted-foreground">
              {[tr("maintenance:preventive.echeance"), tr("maintenance:plan.forecast_order_on"), tr("maintenance:preventive.cycle")]
                .map((label) => <th key={label} scope="col" className="py-2 pr-2 font-medium">{label}</th>)}</tr></thead>
            <tbody>{forecast.calls.map((c, i) => <tr key={i} className="border-b align-top last:border-0">
              <td className="py-2 pr-2">{c.waiting_completion ? tr("maintenance:plan.waiting") : <>{c.due_date ? formatDate(c.due_date) : counter(c.due_counter ?? 0)}
                {c.due_date && c.due_counter != null && <span className="text-xs text-muted-foreground"> · {counter(c.due_counter)}</span>}
                {c.estimated && estimated}
                {shiftedDay(c, forecast.today) && <div className="text-xs text-muted-foreground">{tr("maintenance:plan.planned_on", { date: formatDate(shiftedDay(c, forecast.today)) })}</div>}</>}</td>
              <td className="py-2 pr-2">{c.held ? tr("maintenance:plan.held") : c.call_date === null ? "—"
                : c.call_date <= forecast.today ? tr("maintenance:plan.forecast_at_once") : formatDate(c.call_date)}
                {!c.held && preparation(preparationDays(c, forecast.today))}</td>
              <td className="break-words py-2">{c.cycles.join(" + ")}
                {(c.advanced ?? []).map((a) => <div key={a.cycle} className="text-xs text-muted-foreground">{tr("maintenance:plan.advanced", { cycle: a.cycle, date: formatDate(a.due_date) })}</div>)}</td>
            </tr>)}</tbody>
          </table>}
        {forecast.more && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.forecast_more", { n: forecast.calls.length })}</p>}
        {forecast.calls.some((c) => c.estimated) && <p className="text-xs text-muted-foreground">{tr("maintenance:plan.forecast_estimated")}</p>}
      </>}
    </div>
  </Section>;
}
