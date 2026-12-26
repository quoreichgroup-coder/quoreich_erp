import { StatusBadge } from "@/components/StatusBadge";

/** Couleur par statut, toujours avec son libellé : la couleur seule ne porte jamais l'information. */
const TONE: Record<string, "neutral" | "info" | "warning" | "success" | "error"> = {
  // ordres
  draft: "neutral", released: "info", in_progress: "warning", technically_closed: "success", cancelled: "neutral",
  // avis
  new: "warning", qualified: "info", rejected: "neutral", converted: "success", closed: "neutral",
  // équipements
  planned: "info", in_service: "success", out_of_service: "error", decommissioned: "neutral",
  // alertes, arrêts, références de planning, gammes
  open: "error", acknowledged: "warning", dismissed: "neutral", completed: "success", pending: "warning", approved: "success", obsolete: "neutral",
  // pièces d'un ordre (V504)
  part_done: "neutral", part_stock: "success", part_delivery: "info", part_at_risk: "warning", part_requested: "warning", part_missing: "error",
};

export function MaintenanceStatus({ status, label }: { status: string; label: string }) {
  return <StatusBadge status={TONE[status] ?? "neutral"} label={label} className="dark:text-foreground" />;
}
