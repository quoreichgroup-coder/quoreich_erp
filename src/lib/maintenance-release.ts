import { tr } from "@/i18n";
import type { MaintenanceOrder } from "@/lib/maintenance";

/** V467 : contrôles avant libération. Sans ligne pour un contrôle, la société ne le fait pas. */
export type ReleaseCheckCode = "dates" | "work_center" | "scheduled_day" | "assignee" | "parts"
  | "close_parts" | "close_purchases" | "close_failure" | "description" | "planned_hours" | "crew_size";
/** `close_breakdown` a son propre réglage (V761) : il ne se règle pas dans la liste des contrôles. */
export type ReleaseFindingCode = ReleaseCheckCode | "close_breakdown";
export type ReleaseMode = "warn" | "block";
export interface ReleaseCheck { check: ReleaseCheckCode; mode: ReleaseMode; version: number }
export interface ReleaseFinding { check: ReleaseFindingCode; mode: ReleaseMode; message: string }
export interface ReleaseChecksData { checks: ReleaseCheck[]; findings: ReleaseFinding[]; close_findings?: ReleaseFinding[] }

export const RELEASE_CHECKS: readonly ReleaseCheckCode[] = ["description", "dates", "planned_hours", "crew_size", "work_center", "scheduled_day", "assignee", "parts"];

/** Constats rangés par conséquence : ce qui bloque la libération, ce qui demande seulement une confirmation. */
export function releaseVerdict(findings: ReleaseFinding[]) {
  return { blocked: findings.filter((f) => f.mode === "block"), warnings: findings.filter((f) => f.mode === "warn") };
}

export type OrderStepKey = "created" | "prepared" | "released" | "started" | "closed" | "settled" | "cancelled";
export interface OrderStep { key: OrderStepKey; label: string; state: "done" | "current" | "todo" }

/**
 * Fil d'étapes d'un ordre : où il en est, et ce qui vient ensuite. L'étape « en cours » est la première non franchie ;
 * un ordre annulé garde ce qu'il avait franchi et se termine par « Annulé ».
 */
export function orderSteps(o: Pick<MaintenanceOrder, "status" | "operations" | "financially_closed_at">): OrderStep[] {
  const t = (key: OrderStepKey) => tr(`maintenance:release.step_${key}`);
  const rank = { draft: 0, released: 1, in_progress: 2, technically_closed: 3, cancelled: -1 }[o.status] ?? 0;
  const reached: Record<Exclude<OrderStepKey, "cancelled">, boolean> = {
    created: true,
    prepared: o.operations.length > 0 || rank >= 1,
    released: rank >= 1,
    started: rank >= 2,
    closed: rank >= 3,
    settled: Boolean(o.financially_closed_at),
  };
  const keys = ["created", "prepared", "released", "started", "closed", "settled"] as const;
  if (o.status === "cancelled") {
    return [...keys.filter((k) => reached[k]).map((k) => ({ key: k, label: t(k), state: "done" as const })),
      { key: "cancelled", label: t("cancelled"), state: "current" }];
  }
  const next = keys.find((k) => !reached[k]);
  return keys.map((k) => ({ key: k, label: t(k), state: reached[k] ? "done" : k === next ? "current" : "todo" }));
}

/** V468 : contrôles avant la clôture technique, réglés comme ceux de la libération. */
export const CLOSE_CHECKS: readonly ReleaseCheckCode[] = ["close_parts", "close_purchases", "close_failure"];

/** Constats de clôture au fil de la saisie : dommage et cause choisis lèvent le constat de panne avant l'envoi. */
export function liveCloseFindings(findings: ReleaseFinding[], chosen: { cause: boolean; damage: boolean; end?: boolean }): ReleaseFinding[] {
  return findings.filter((f) => (f.check !== "close_failure" || !(chosen.cause && chosen.damage)) && (f.check !== "close_breakdown" || !chosen.end));
}

/** Début, fin (champs « datetime-local ») et travail restant d'une saisie de temps. */
export interface WorkSpan { start: string; end: string; remaining: string }
export const EMPTY_SPAN: WorkSpan = { start: "", end: "", remaining: "" };

/** Durée entre début et fin, en heures à deux décimales ; null si l'un manque, si la fin précède le début ou au-delà de 24 h. */
export function spanHours(start: string, end: string): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0 || ms > 24 * 3_600_000) return null;
  return Math.round(ms / 36_000) / 100;
}

/** Travail restant saisi : nombre positif ou nul, virgule admise ; undefined si la saisie est invalide, null si vide. */
export function remainingOf(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  const n = Number(text.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 9999 ? Math.round(n * 100) / 100 : undefined;
}

/** Saisie du temps : `typed` est la durée tapée, null quand elle suit le début et la fin. */
export interface WorkTime { span: WorkSpan; typed: string | null; date: string }

/** Changer le début ou la fin recalcule la durée et date les travaux du jour du début. */
export function changeSpan(time: WorkTime, span: WorkSpan): WorkTime {
  const moved = span.start !== time.span.start || span.end !== time.span.end;
  return { span, typed: moved && spanHours(span.start, span.end) !== null ? null : time.typed,
    date: span.start && span.start !== time.span.start ? span.start.slice(0, 10) : time.date };
}

/** Durée retenue et données à envoyer ; `hours` null si la saisie est invalide. Une durée calculée n'est pas envoyée : la base la calcule. */
export function readTime(time: WorkTime, final: boolean): { hours: number | null; computed: boolean; tooLong: boolean; payload: Record<string, unknown> | null } {
  const elapsed = spanHours(time.span.start, time.span.end), text = time.typed?.trim() ?? "";
  const computed = elapsed !== null && text === "";
  const typed = Number(text.replace(",", "."));
  // Au-delà du temps écoulé, on avertit sans bloquer : le travail a pu commencer avant l'appui sur « Démarrer ».
  const tooLong = !computed && elapsed !== null && typed > elapsed;
  const hours = computed ? elapsed : text === "" ? (final ? 0 : null) : Number.isFinite(typed) && typed >= 0 && typed <= 24 ? typed : null;
  const extra = spanPayload(time.span, final);
  return { hours, computed, tooLong, payload: extra && hours !== null ? { ...(computed ? {} : { hours }), ...extra, work_date: time.date || null } : null };
}

/** Données de début, fin et restant à joindre à une confirmation ; null si la saisie est invalide. */
export function spanPayload(span: WorkSpan, final: boolean): Record<string, unknown> | null {
  const remaining = final ? null : remainingOf(span.remaining);
  if (remaining === undefined) return null;
  if (span.start && span.end && spanHours(span.start, span.end) === null) return null;
  return { ...(span.start ? { started_at: new Date(span.start).toISOString() } : {}),
    ...(span.end ? { ended_at: new Date(span.end).toISOString() } : {}),
    ...(remaining !== null ? { remaining_hours: remaining } : {}) };
}
