/** Lot WM-3 (V468) : début et fin des travaux et travail restant, communs à la saisie du temps de l'ordre et de « Mes travaux ». */
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatHours } from "@/components/maintenance/MaintenanceCommon";
import { spanHours, type WorkSpan } from "@/lib/maintenance-release";
import { tr } from "@/i18n";

export function WorkSpanFields({ id, span, onChange, final }: {
  id: string; span: WorkSpan; onChange: (span: WorkSpan) => void;
  /** Opération terminée : il ne reste pas de travail, le champ n'est pas proposé. */
  final: boolean;
}) {
  const hours = spanHours(span.start, span.end);
  const invalid = Boolean(span.start && span.end) && hours === null;
  return <div className="space-y-2">
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor={`${id}-start`}>{tr("maintenance:work.started_at")}</Label>
        <Input id={`${id}-start`} type="datetime-local" className="text-base" value={span.start}
          onChange={(e) => onChange({ ...span, start: e.target.value })} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-end`}>{tr("maintenance:work.ended_at")}</Label>
        <Input id={`${id}-end`} type="datetime-local" className="text-base" value={span.end} aria-invalid={invalid}
          aria-describedby={`${id}-span`} onChange={(e) => onChange({ ...span, end: e.target.value })} /></div>
    </div>
    <p id={`${id}-span`} className="text-xs text-muted-foreground" data-testid={`${id}-span`}>
      {invalid ? tr("maintenance:work.span_invalid") : hours !== null ? tr("maintenance:work.span_hours", { hours: formatHours(hours) })
        : tr("maintenance:work.span_hint")}</p>
    {!final && <div className="space-y-1"><Label htmlFor={`${id}-remaining`}>{tr("maintenance:work.remaining")}</Label>
      <Input id={`${id}-remaining`} inputMode="decimal" className="text-base sm:w-40" value={span.remaining}
        onChange={(e) => onChange({ ...span, remaining: e.target.value })} /></div>}
  </div>;
}
