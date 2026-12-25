import { tr } from "@/i18n";
import type { MaintenanceOrder } from "@/lib/maintenance";

/** V467 : contrôles avant libération. Sans ligne pour un contrôle, la société ne le fait pas. */
export type ReleaseCheckCode = "dates" | "work_center" | "scheduled_day" | "assignee" | "parts";
export type ReleaseMode = "warn" | "block";
export interface ReleaseCheck { check: ReleaseCheckCode; mode: ReleaseMode; version: number }
export interface ReleaseFinding { check: ReleaseCheckCode; mode: ReleaseMode; message: string }
export interface ReleaseChecksData { checks: ReleaseCheck[]; findings: ReleaseFinding[] }

export const RELEASE_CHECKS: readonly ReleaseCheckCode[] = ["dates", "work_center", "scheduled_day", "assignee", "parts"];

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
