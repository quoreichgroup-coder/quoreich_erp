import type { OrderWait } from "@/lib/maintenance";
/** Maintenance après MVP, lot E2 (V441) : techniciens, « Mes travaux » et heures par technicien. */
import { tr } from "@/i18n";
import { availabilityLabel, isUnavailable } from "@/lib/maintenance-crews";
import { formatNumber } from "@/lib/locale-format";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** La base renvoie l'identifiant quand le profil n'a pas de nom (comme l'historique) : on montre un libellé lisible. */
export function personLabel(name: string): string {
  return UUID.test(name) ? tr("maintenance:technicians.unnamed", { short: name.slice(0, 8) }) : name;
}

/** `availability` (V443) : état au jour demandé, renvoyé seulement à qui planifie ; jamais le motif d'une absence. */
export interface MaintenanceTechnician {
  id: string; name: string; availability?: string;
  /** V506 : matricule de l'employé, postes de ses équipes au jour demandé, charge et présence de ce jour (à qui planifie). */
  matricule?: string | null; work_centers?: { id: string; code: string; name: string }[]; load?: number; capacity?: number | null;
}

/** « Matricule · Nom » : deux homonymes se distinguent, et la personne se retrouve dans les RH. */
export const technicianTitle = (t: Pick<MaintenanceTechnician, "name" | "matricule">) => [t.matricule, personLabel(t.name)].filter(Boolean).join(" · ");

/** Choix d'un technicien : ceux du poste de l'opération d'abord, puis les autres (une autre équipe peut aider). */
export function technicianOptions(list: MaintenanceTechnician[] | undefined, { center, me }: { center?: string | null; me?: string } = {}) {
  const h = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 1 });
  const inside = (t: MaintenanceTechnician) => Boolean(center && t.work_centers?.some((c) => c.id === center));
  const all = list ?? [], mine = all.filter(inside), code = mine[0]?.work_centers?.find((c) => c.id === center)?.code;
  return [...mine, ...all.filter((t) => !inside(t))].map((t) => ({
    value: t.id,
    label: [technicianTitle(t) + (t.id === me ? ` (${tr("maintenance:technicians.worker_me")})` : ""), t.work_centers?.map((c) => c.code).join(", "),
      isUnavailable(t.availability) && availabilityLabel(t.availability),
      t.capacity ? tr("maintenance:technicians.day_load", { load: h(t.load ?? 0), capacity: h(t.capacity) }) : null].filter(Boolean).join(" · "),
    ...(mine.length ? { group: inside(t) ? tr("maintenance:technicians.of_center", { code }) : tr("maintenance:technicians.others") } : {}),
  }));
}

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

export interface TechnicianHoursRow { technician_id: string | null; matricule?: string | null; name: string; attributed: boolean; hours: number[]; total: number }
export interface TechnicianHours {
  months: number; today: string;
  points: { month: string; from: string; to: string; partial: boolean }[];
  totals: number[];
  technicians: TechnicianHoursRow[];
}

/** Nom d'un technicien connu, sinon null (l'écran montre alors « Non affectée »). */
export function technicianName(list: MaintenanceTechnician[] | undefined, id: string | null | undefined): string | null {
  if (!id) return null;
  const found = list?.find((t) => t.id === id);
  return found ? technicianTitle(found) : null;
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
