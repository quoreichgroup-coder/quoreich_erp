// Fiabilité (lot H, V487) : calculs d'écran. La base reste juge ; ici, seulement ce que l'écran montre avant d'enregistrer.
import type { Better, WaterfallStep } from "@/lib/charts";
import type { Consequence, Criticality, MaintenanceCostRow, MaintenanceReliability } from "@/lib/maintenance";

export const CONSEQUENCES: readonly Consequence[] = ["safety", "environment", "production", "cost"];
export const LEVELS: readonly Criticality[] = ["low", "medium", "high"];
export type ConsequenceClass = { active: boolean } & { [L in Criticality]: string | null };

export type TargetKey = "compliance" | "availability" | "schedule" | "planned_work" | "backlog_weeks" | "cost_ratio" | "load";
/** Sens de chaque objectif : minimum à atteindre ou maximum à ne pas dépasser. */
export const TARGETS: readonly { key: TargetKey; better: Better; percent: boolean }[] = [
  { key: "compliance", better: "higher", percent: true }, { key: "schedule", better: "higher", percent: true },
  { key: "planned_work", better: "higher", percent: true }, { key: "load", better: "higher", percent: true }, { key: "availability", better: "higher", percent: true },
  { key: "backlog_weeks", better: "lower", percent: false }, { key: "cost_ratio", better: "lower", percent: true },
];
export interface ReliabilitySettings { version: number; targets: Partial<Record<TargetKey, number>>; criteria: Record<Consequence, ConsequenceClass> }

/** Objectif valable : vide (aucun), ou plus de 0, et 100 au plus pour un pourcentage à atteindre. */
export const targetValid = (key: TargetKey, value: number | null) =>
  value === null || (value > 0 && value <= (key === "backlog_weeks" || key === "cost_ratio" ? 1000 : 100));

/** Le niveau le plus haut des réponses ; null tant qu'une conséquence active n'est pas évaluée. */
export function criticalityOf(answers: Partial<Record<Consequence, Criticality | "">>, active: readonly Consequence[]): Criticality | null {
  if (active.length === 0 || active.some((k) => !answers[k])) return null;
  return active.reduce<Criticality>((max, k) => (LEVELS.indexOf(answers[k] as Criticality) > LEVELS.indexOf(max) ? answers[k] as Criticality : max), "low");
}

export const FAILURE_BANDS = ["0", "1", "2", "3+"] as const;
type ReliabilityRow = MaintenanceReliability["equipment"][number];
/** Matrice criticité × pannes de la période : du plus critique au moins critique. Un équipement sans criticité n'y entre pas. */
export function criticalityMatrix(rows: readonly ReliabilityRow[]) {
  return ([...LEVELS].reverse()).map((level) => ({ level, cells: FAILURE_BANDS.map((band, i) => ({
    band, equipment: rows.filter((r) => r.criticality === level && Math.min(3, Number(r.failures)) === i) })) }));
}

/** Équipements dont la disponibilité est la plus loin sous l'objectif, écart en points. */
export const availabilityGaps = (rows: readonly ReliabilityRow[], target: number) => rows.filter((r) => r.availability_pct != null)
  .map((r) => ({ row: r, gap: Math.round((Number(r.availability_pct) - target) * 100) / 100 })).sort((a, b) => a.gap - b.gap);

export const downtimeRanking = (rows: readonly ReliabilityRow[]) => rows.filter((r) => Number(r.downtime_hours) > 0)
  .slice().sort((a, b) => Number(b.downtime_hours) - Number(a.downtime_hours));

/** Du coût prévu au coût réel : l'écart de chaque nature explique le passage de l'un à l'autre. */
export function costBridge(orders: readonly MaintenanceCostRow[], labels: { planned: string; labour: string; parts: string; services: string; actual: string }): WaterfallStep[] {
  const gap = (k: "labour" | "parts" | "services") => orders.reduce((s, o) => s + Number(o.actual[k]) - Number(o.planned[k]), 0);
  const sum = (k: "planned_total" | "actual_total") => orders.reduce((s, o) => s + Number(o[k]), 0);
  return [
    { key: "planned", label: labels.planned, amount: sum("planned_total"), total: true },
    ...(["labour", "parts", "services"] as const).map((k) => ({ key: k, label: labels[k], amount: gap(k) })),
    { key: "actual", label: labels.actual, amount: sum("actual_total"), total: true },
  ];
}

export type PartStatus = "out" | "low" | "no_threshold" | "ok";
export interface CriticalPart {
  item_id: string; item_code: string; item_name: string; unit: string | null; marked: boolean; reason: string | null;
  marked_by_name: string | null; marked_at: string | null; on_hand: number; /** V743 : ce qu'un ordre peut vraiment prendre (ni bloqué, ni périmé, ni réservé). */ available?: number; threshold: number | null; lead_time_days: number | null;
  equipment_count: number; equipment_codes: string | null; status: PartStatus;
}
export interface EquipmentCostRow {
  equipment_id: string; equipment_code: string; equipment_name: string; criticality: Criticality | null; labour: number; parts: number; services: number;
  hours_without_rate: number; total: number; replacement_value: number | null; replacement_value_on: string | null; ratio_pct: number | null;
}
export interface EquipmentCosts {
  from: string; to: string; equipment: EquipmentCostRow[]; total_cost: number; equipment_count: number; valued_count: number;
  valued_cost: number; replacement_value: number | null; ratio_pct: number | null;
}
export interface ScheduleWeeks { weeks: { week: string; scheduled: number; done: number }[] }
