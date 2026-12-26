import { orderActions, pendingChecks, returnable, reversibleConfirmations, type MaintenanceOrder } from "@/lib/maintenance";

export type OrderCommand = "edit" | "header" | "release" | "apply" | "add" | "checks" | "services" | "analytics" | "issue" | "unplanned" | "return"
  | "confirm" | "reverse" | "close" | "cancel" | "purchase" | "financial_close" | "wait" | "resume" | "reopen";

export interface OrderCommandBar {
  /** L'étape suivante de l'ordre ; null quand il ne reste rien à faire. */
  primary: OrderCommand | null;
  secondary: OrderCommand[];
  more: OrderCommand[];
  /** Commandes montrées mais refusées pour l'instant, avec la raison à écrire à l'écran. */
  blocked: Partial<Record<OrderCommand, "second_person" | "final_confirmation" | "waiting">>;
}

/** Défont un travail ou ferment l'ordre : jamais mises en avant, toujours dans « Plus d'actions ». */
const DISCREET: readonly OrderCommand[] = ["reverse", "cancel", "reopen"];

/**
 * Commandes d'un ordre, rangées par statut : une principale, deux secondaires, le reste dans un menu. Une commande sans
 * droit n'est pas proposée ; une commande qui attend une condition reste visible avec sa raison. La base contrôle tout.
 */
export function orderCommandBar(o: MaintenanceOrder, me: string | undefined, permissions: Record<string, boolean>, secondPerson: boolean): OrderCommandBar {
  const can = (code: string) => permissions[`maintenance.${code}`] === true;
  const a = orderActions(o, me, permissions, secondPerson);
  const draft = o.status === "draft", started = o.status === "in_progress", open = o.status === "released" || started;
  const services = o.extra?.services ?? [];
  const residual = (o.extra?.availability ?? []).reduce((sum, x) => sum + Number(x.residual), 0);
  const blocked: OrderCommandBar["blocked"] = {};
  if (draft && can("release") && a.releaseBlockedBySod) blocked.release = "second_person";
  if (started && can("close") && !a.close) blocked.close = "final_confirmation";

  // Une attente ne retient que la clôture technique : la reprise passe devant, le temps et les pièces restent possibles.
  const waiting = Boolean(o.extra?.waiting);
  if (waiting && a.close) blocked.close = "waiting";

  const offered: Record<OrderCommand, boolean> = {
    edit: a.edit,
    header: a.header,
    release: draft && can("release"),
    apply: (draft || o.status === "released") && can("plan"),
    add: open && can("plan"),
    checks: open && can("execute") && o.operations.some((op) => (op.checks ?? []).length > 0),
    services: (draft || open) && can("plan"),
    analytics: (draft || open || o.status === "technically_closed") && !o.financially_closed_at && can("plan"),
    issue: a.issue && o.materials.length > 0,
    unplanned: a.issue,
    return: a.returnParts && o.materials.some((m) => returnable(m) > 0),
    confirm: a.confirm,
    reverse: started && a.confirm && reversibleConfirmations(o.confirmations).length > 0,
    close: started && can("close"),
    cancel: a.cancel,
    purchase: (draft || open) && can("plan") && (residual > 0 || services.length > 0),
    financial_close: o.status === "technically_closed" && !o.financially_closed_at && can("financial_close"),
    wait: (draft || open) && (can("plan") || can("execute")),
    resume: (draft || open) && waiting && (can("plan") || can("execute")),
    reopen: o.status === "technically_closed" && !o.financially_closed_at && can("close"),
  };
  const order: OrderCommand[] = draft
    ? (o.operations.length === 0 ? ["edit", "apply", "release"] : ["release", "edit", "apply"])
    : open
      ? [...(a.close ? ["close" as const] : []), ...(pendingChecks(o.operations) > 0 ? ["checks" as const] : []), "confirm", "issue", "checks"]
      : ["financial_close", "analytics"];
  const ranked = [...new Set<OrderCommand>([...(waiting ? ["resume" as const] : []), ...order, "purchase", "add", "header", "services", "analytics", "unplanned", "return", "apply", "wait", "close", "reopen", "reverse", "cancel"])]
    .filter((c) => offered[c]);
  const primary = ranked.find((c) => !blocked[c] && !DISCREET.includes(c)) ?? null;
  // Une libération en attente d'une autre personne reste à vue ; une clôture trop tôt n'occupe pas la barre.
  const secondary = ranked.filter((c) => c !== primary && !DISCREET.includes(c) && c !== "close").slice(0, 2);
  return { primary, secondary, more: ranked.filter((c) => c !== primary && !secondary.includes(c)), blocked };
}
