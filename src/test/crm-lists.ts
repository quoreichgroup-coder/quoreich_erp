import type { CrmListRow, CrmLists } from "@/lib/crm-lists";

const row = (code: string, label: string, probability: number | null = null): CrmListRow => ({ code, label, standard: true, is_active: true, probability });

/** Listes de départ, telles que crm_lists_get les rend à une société qui n'a rien changé. */
export const crmLists = (): CrmLists => ({
  stage: { seen: "s-stage", rows: [row("lead", "Prospect", 10), row("qualified", "Qualifié", 30), row("proposal", "Proposition", 60), row("negotiation", "Négociation", 80), row("won", "Gagné", 100), row("lost", "Perdu", 0)] },
  source: { seen: "s-source", rows: [row("referral", "Recommandation"), row("website", "Site web"), row("other", "Autre")] },
  lost_reason: { seen: "s-lost", rows: [row("price", "Prix"), row("competitor", "Concurrent choisi"), row("other", "Autre")] },
  activity_type: { seen: "s-activity", rows: [row("task", "Tâche"), row("call", "Appel"), row("meeting", "Réunion")] },
});
