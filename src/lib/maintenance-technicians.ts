import type { OrderWait } from "@/lib/maintenance";
/** Maintenance après MVP, lot E2 (V441) : techniciens, « Mes travaux » et heures par technicien. */
import { tr } from "@/i18n";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** La base renvoie l'identifiant quand le profil n'a pas de nom (comme l'historique) : on montre un libellé lisible. */
export function personLabel(name: string): string {
  return UUID.test(name) ? tr("maintenance:technicians.unnamed", { short: name.slice(0, 8) }) : name;
}

/** `availability` (V443) : état au jour demandé, renvoyé seulement à qui planifie ; jamais le motif d'une absence. */
export interface MaintenanceTechnician { id: string; name: string; availability?: string }

export interface MyWorkItem {
  order_id: string; order_number: string; order_version: number; order_status: "released" | "in_progress";
  order_type: "corrective" | "preventive" | "inspection"; priority: string; title: string; requires_shutdown: boolean;
  equipment_code: string | null; equipment_name: string | null;
  operation_id: string; seq: number; description: string; instructions: string | null;
  planned_hours: number; scheduled_on: string | null; my_hours: number; actual_hours: number;
  /** V443 : état de l'appelant au jour prévu (absent, repos, férié…), sans motif. */
  availability?: string;
  /** V468 : heure de démarrage, avis d'origine, panne ouverte, contrôles et pièces en attente, opérations restantes de l'ordre. */
  started_at?: string | null; equipment_id?: string | null; work_center_code?: string | null; notification_number?: string | null;
  breakdown_open?: boolean; waiting?: OrderWait | null; pending_checks?: number; parts_to_issue?: number; open_operations?: number;
}

export interface TechnicianHoursRow { technician_id: string | null; name: string; attributed: boolean; hours: number[]; total: number }
export interface TechnicianHours {
  months: number; today: string;
  points: { month: string; from: string; to: string; partial: boolean }[];
  totals: number[];
  technicians: TechnicianHoursRow[];
}

/** Nom d'un technicien connu, sinon null (l'écran montre alors « Non affectée »). */
export function technicianName(list: MaintenanceTechnician[] | undefined, id: string | null | undefined): string | null {
  if (!id) return null;
  const name = list?.find((t) => t.id === id)?.name;
  return name ? personLabel(name) : null;
}

/** Reste prévu de l'opération, jamais négatif. */
export function remainingPlanned(item: Pick<MyWorkItem, "planned_hours" | "actual_hours">): number {
  return Math.max(0, Number(item.planned_hours) - Number(item.actual_hours));
}

/** Travaux groupés par jour prévu ; ceux sans date viennent en dernier, l'ordre de la base est gardé. */
export function groupByDay(items: MyWorkItem[]): { day: string | null; items: MyWorkItem[] }[] {
  const groups: { day: string | null; items: MyWorkItem[] }[] = [];
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.day === item.scheduled_on) last.items.push(item);
    else groups.push({ day: item.scheduled_on, items: [item] });
  }
  return groups;
}
