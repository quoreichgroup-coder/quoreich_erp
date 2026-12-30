import { tr } from "@/i18n";

/** Statut et approbation d'une facture fournisseur, dans la langue de l'écran (espace « payables »). */
export const apStatusLabel = (s: string): string =>
  ["draft", "open", "partially_paid", "paid", "overdue", "cancelled"].includes(s) ? tr(`payables:transactions.status_${s}`) : s;
export const apStatusTone = (s: string): string =>
  ({ draft: "info", open: "info", partially_paid: "warning", paid: "success", overdue: "error" })[s] ?? "info";
export const apApprovalLabel = (s: string): string =>
  ["draft", "pending", "submitted", "approved", "rejected"].includes(s) ? tr(`payables:transactions.approval_${s}`) : s;
export const apApprovalTone = (s: string): string =>
  ({ draft: "info", pending: "info", submitted: "warning", approved: "success", rejected: "error" })[s] ?? "info";
