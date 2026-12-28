/** Maintenance (V523) : permis de travail et consignation. La base juge ; ici, ce que l'écran propose et explique. */
import { tr } from "@/i18n";
import type { DocumentPdf } from "@/lib/document-pdf";
import { formatDateTime } from "@/lib/locale-format";
import { personName } from "@/lib/maintenance";

export const ENERGIES = ["electrical", "hydraulic", "pneumatic", "mechanical", "thermal", "chemical", "other"] as const;
export type Energy = (typeof ENERGIES)[number];
export interface PermitType { id: string; code: string; name: string; requires_isolation: boolean; max_hours: number | null; precautions: string[]; active: boolean; version: number }
export interface PermitLock {
  id: string; seq: number; energy: Energy; point: string; lock_number: string | null;
  applied_by: string | null; applied_by_name: string | null; applied_at: string | null;
  verified_by_name: string | null; verified_at: string | null;
  removed_by_name: string | null; removed_at: string | null; remove_reason: string | null;
}
export interface Permit {
  id: string; number: string; version: number; status: "draft" | "issued" | "closed" | "cancelled"; expired: boolean;
  work_order_id: string; order_number: string; order_title: string; equipment_code: string; equipment_name: string;
  type_id: string; type_name: string; max_hours: number | null; requires_isolation: boolean;
  hazards: string; precautions: { label: string; done: boolean }[]; locks: PermitLock[];
  prepared_by: string; prepared_by_name: string; issued_by_name: string | null; issued_at: string | null; valid_to: string | null;
  closed_by_name: string | null; closed_at: string | null; close_note: string | null;
}
export interface PermitsData {
  enabled: boolean; second_person: boolean; version: number; types: PermitType[]; required_type_id: string | null;
  /** Motif de la base ; non nul = le travail est interdit. */
  blocker: string | null; permits: Permit[];
}

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:permits.${key}`, vars);
export const energyLabel = (e: Energy) => t(`energy_${e}`);
export const permitStatusLabel = (p: Pick<Permit, "status" | "expired">) => t(p.expired ? "status_expired" : `status_${p.status}`);
export const lockIsOn = (l: PermitLock) => Boolean(l.applied_at) && !l.removed_at;
export const isOpen = (p: Permit) => p.status === "draft" || p.status === "issued";

/** Étape d'un cadenas : ce qui reste à faire sur ce point. */
export function lockStep(l: PermitLock, status: Permit["status"]): "apply" | "verify" | "remove" | null {
  if (status === "draft") return !lockIsOn(l) ? "apply" : l.verified_at ? "remove" : "verify";
  return status === "issued" && lockIsOn(l) ? "remove" : null;
}

/** Pourquoi le travail est interdit, dans la langue de l'écran ; même ordre que la base. */
export function permitBlock(data: PermitsData | undefined): string | null {
  if (!data?.enabled || !data.blocker) return null;
  const open = data.permits.filter(isOpen);
  const required = data.types.find((x) => x.id === data.required_type_id);
  if (required && !open.some((p) => p.type_id === required.id)) return t("block_required", { type: required.name });
  for (const p of [...open].sort((a, b) => a.number.localeCompare(b.number))) {
    if (p.status === "draft") return t("block_draft", { number: p.number });
    if (p.expired) return t("block_expired", { number: p.number });
    if (p.locks.some((l) => l.removed_at)) return t("block_removed", { number: p.number });
  }
  return data.blocker;
}

/** Ce qui manque avant de pouvoir autoriser ou prolonger ; vide = prêt. */
export function missingToIssue(p: Permit, orderStatus: string, secondPerson: boolean, me: string | undefined): string[] {
  const out: string[] = [];
  if (orderStatus === "draft") out.push(t("need_release"));
  if (p.precautions.some((x) => !x.done)) out.push(t("need_precautions"));
  if (p.requires_isolation && p.locks.length === 0) out.push(t("need_point"));
  if (p.locks.some((l) => !lockIsOn(l))) out.push(t("need_locks"));
  else if (p.locks.some((l) => !l.verified_at)) out.push(t("need_checks"));
  if (secondPerson && p.prepared_by === me) out.push(t("need_other_person"));
  return out;
}

/** Fin de validité proposée : huit heures, ou moins si le type le limite. */
export const defaultValidity = (now: Date, maxHours: number | null) => new Date(now.getTime() + Math.min(8, maxHours ?? 8) * 36e5);

/** Une précaution par ligne. */
export const precautionLines = (text: string) => text.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 30);

const who = (name: string | null, at: string | null) => (at ? `${personName(name)} ${formatDateTime(at)}` : "");

/** Permis à afficher sur le lieu de travail : en-tête, points coupés, précautions, signatures. */
export function permitDocument(p: Permit): Omit<DocumentPdf, "company"> {
  return {
    title: t("print_title"), fileName: `${t("file")}-${p.number}`, subtitle: p.type_name,
    issuerTaxDetails: false, bankDetails: false, amountInWords: false, draft: p.status === "draft",
    header: [
      [t("number"), p.number], [t("status"), permitStatusLabel(p)], [t("order"), `${p.order_number} ${p.order_title}`],
      [t("equipment"), `${p.equipment_code} ${p.equipment_name}`], [t("prepared_by"), personName(p.prepared_by_name)],
      [t("issued_by"), who(p.issued_by_name, p.issued_at) || "—"], [t("valid_to"), p.valid_to ? formatDateTime(p.valid_to) : "—"],
    ],
    columns: [{ label: t("point") }, { label: t("energy") }, { label: t("lock_number") }, { label: t("applied") }, { label: t("verified") }, { label: t("removed") }],
    rows: p.locks.length ? p.locks.map((l) => [`${l.seq}. ${l.point}`, energyLabel(l.energy), l.lock_number ?? "", who(l.applied_by_name, l.applied_at),
      who(l.verified_by_name, l.verified_at), who(l.removed_by_name, l.removed_at)]) : [[t("no_point"), "", "", "", "", ""]],
    footer: [],
    notes: [`${t("hazards")} : ${p.hazards}`, ...p.precautions.map((x) => `${x.done ? "[x]" : "[  ]"} ${x.label}`), ...(p.close_note ? [`${t("note")} : ${p.close_note}`] : [])].join("\n"),
    signatures: [t("sign_worker"), t("sign_issuer"), t("sign_close")],
  };
}

/** Rappel sur la fiche de travail : permis valables, ou motif de l'interdiction ; rien quand aucun permis n'est en jeu. */
export function permitLine(data: PermitsData | undefined): string | null {
  const why = permitBlock(data);
  if (why) return `${t("forbidden")} ${why}`;
  return data?.permits.filter((p) => p.status === "issued").map((p) => `${p.number} ${p.type_name}, ${t("until", { date: formatDateTime(p.valid_to!) })}`).join(" ; ") || null;
}
