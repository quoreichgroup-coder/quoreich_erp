/** Temps réel, commun à l'ordre et à « Mes travaux » : début, fin, durée calculée (corrigeable pour une pause), date et reste (V468). */
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatHours } from "@/components/maintenance/MaintenanceCommon";
import { changeSpan, readTime, spanHours, type WorkSpan, type WorkTime } from "@/lib/maintenance-release";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

export function WorkTimeFields({ id, time, onChange, final }: {
  /** Préfixe des champs : `<id>-hours`, `<id>-date`, `<id>-span-start`… */
  id: string; time: WorkTime; onChange: (time: WorkTime) => void;
  /** Opération terminée : il ne reste pas de travail, le champ n'est pas proposé. */
  final: boolean;
}) {
  const { span } = time;
  const elapsed = spanHours(span.start, span.end);
  const invalid = Boolean(span.start && span.end) && elapsed === null;
  const { tooLong } = readTime(time, final);
  const set = (part: Partial<WorkSpan>) => onChange(changeSpan(time, { ...span, ...part }));
  return <div className="space-y-2">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor={`${id}-span-start`}>{tr("maintenance:work.started_at")}</Label>
        <Input id={`${id}-span-start`} type="datetime-local" className="text-base" value={span.start} onChange={(e) => set({ start: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-span-end`}>{tr("maintenance:work.ended_at")}</Label>
        <Input id={`${id}-span-end`} type="datetime-local" className="text-base" value={span.end} aria-invalid={invalid}
          aria-describedby={`${id}-span-span`} onChange={(e) => set({ end: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-hours`}>{tr("maintenance:transactions.duree_reelle_heures")}</Label>
        <Input id={`${id}-hours`} inputMode="decimal" className="text-base" aria-describedby={`${id}-span-span`}
          value={time.typed ?? (elapsed === null ? "" : formatNumber(elapsed, { maximumFractionDigits: 2 }))}
          onChange={(e) => onChange({ ...time, typed: e.target.value })}
          onBlur={() => { if (time.typed?.trim() === "") onChange({ ...time, typed: null }); }} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-date`}>{tr("maintenance:transactions.date_des_travaux")}</Label>
        <Input id={`${id}-date`} type="date" className="text-base" value={time.date} onChange={(e) => onChange({ ...time, date: e.target.value })} /></div>
    </div>
    <p id={`${id}-span-span`} className={`text-xs ${invalid ? "text-destructive" : tooLong ? "font-medium" : "text-muted-foreground"}`} data-testid={`${id}-span-span`}>
      {invalid ? tr("maintenance:work.span_invalid") : tooLong ? tr("maintenance:work.span_too_long", { hours: formatHours(elapsed!) })
        : elapsed !== null ? tr("maintenance:work.span_hours", { hours: formatHours(elapsed) }) : tr("maintenance:work.span_hint")}</p>
    {!final && <div className="space-y-1"><Label htmlFor={`${id}-span-remaining`}>{tr("maintenance:work.remaining")}</Label>
      <Input id={`${id}-span-remaining`} inputMode="decimal" className="text-base sm:w-40" value={span.remaining}
        onChange={(e) => set({ remaining: e.target.value })} /></div>}
  </div>;
}
