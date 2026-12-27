import { useMaintenanceRead } from "@/hooks/use-maintenance";
import type { LoadLevel } from "@/lib/maintenance-gantt";
import type { ReliabilitySettings } from "@/lib/maintenance-reliability";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/** Couleurs de charge, partout les mêmes. Elles doublent toujours un chiffre ou un mot, elles ne les remplacent jamais. */
export const LOAD_CLASS: Record<LoadLevel, string> = { none: "", under: "bg-info/20", ok: "bg-success/45", over: "bg-destructive/40 font-semibold" };

/** Jour non travaillé (repos, férié, absent) : des hachures, toujours avec une lettre ou un mot, jamais une couleur de charge. */
export const OFF_CLASS = "bg-muted bg-[repeating-linear-gradient(135deg,transparent_0_4px,hsl(var(--foreground)/0.14)_4px_5px)] text-foreground";

/** Seuil bas de la charge normale : l'objectif « charge planifiée » de la société, 80 % tant qu'elle n'en a pas fixé. */
export const DEFAULT_LOAD_FLOOR = 80;
export const useLoadFloor = (tenantId: string) =>
  Number(useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings").data?.targets.load ?? DEFAULT_LOAD_FLOOR);

export const loadText = (level: LoadLevel, low: number) => tr(`maintenance:load.level_${level}`, { low });

export function LoadLegend({ low, className }: { low: number; className?: string }) {
  return <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-xs", className)} aria-label={tr("maintenance:load.legend")} data-testid="eam-load-legend">
    {(["under", "ok", "over"] as const).map((k) => <li key={k} className="flex items-center gap-1.5">
      <span className={cn("size-3 shrink-0 rounded-sm border border-foreground/20", LOAD_CLASS[k])} aria-hidden />{tr(`maintenance:load.legend_${k}`, { low })}</li>)}
  </ul>;
}
