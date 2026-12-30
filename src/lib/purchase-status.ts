import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

const LABELS: Record<string, string> = lazyValue(() => ({
  draft: tr("procurement:shared.draft"), pending: tr("procurement:shared.pending"), pending_approval: tr("procurement:shared.pending_approval"), approved: tr("procurement:shared.approved"),
  rejected: tr("procurement:shared.rejected"), cancelled: tr("procurement:shared.cancelled"), converted: tr("procurement:shared.converted"), ordered: tr("procurement:shared.ordered"),
  partially_received: tr("procurement:transactions.partially_received"), received: tr("procurement:shared.received"), completed: tr("procurement:shared.completed"), closed: tr("procurement:shared.closed_2"),
}));

/** Statut d'une demande, d'une commande ou d'une réception, dans la langue de l'écran. */
export const purchaseStatus = (status: string): string => LABELS[status] ?? status;

export function purchaseStatusTone(status: string): string {
  if (["approved", "converted", "completed", "received"].includes(status)) return "bg-success/15 text-success border-success/20";
  if (["draft", "pending", "cancelled", "closed"].includes(status)) return "bg-muted text-muted-foreground";
  if (status === "rejected") return "bg-destructive/10 text-destructive border-destructive/20";
  return "bg-warning/15 text-warning border-warning/20";
}

/** Pièces qui engagent réellement la société : ni brouillon, ni rejet, ni annulation. */
export const countsAsPurchase = (status: string): boolean => !["draft", "rejected", "cancelled"].includes(status);

export const IMPORT_FILE_STATUS: Record<string, string> = lazyValue(() => ({
  open: tr("procurement:shared.open"), in_transit: tr("procurement:shared.in_transit"), arrived: tr("procurement:shared.arrived"),
  cleared: tr("procurement:shared.cleared"), allocated: tr("procurement:shared.costs_allocated"), closed: tr("procurement:shared.closed"),
}));
