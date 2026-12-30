/**
 * Séparation entre saisie et approbation (V610), choisie par la société. Même règle que
 * qerp_module_internal.decider_wrote_document : l'écran masque ce que la base refuserait.
 */
export const APPROVAL_SEPARATIONS = ["author_and_editors", "author", "none"] as const;
export type ApprovalSeparation = (typeof APPROVAL_SEPARATIONS)[number];

/** Réglage absent ou inconnu : la règle la plus stricte s'applique, comme en base. */
export function approvalSeparation(value: unknown): ApprovalSeparation {
  return APPROVAL_SEPARATIONS.find((v) => v === value) ?? "author_and_editors";
}

/** Vrai si cette personne ne peut pas décider de la pièce parce qu'elle l'a saisie ou modifiée. */
export function wroteDocument(rule: unknown, userId: string | undefined, author: string | null | undefined, editors?: string[] | null): boolean {
  if (!userId) return true;
  const r = approvalSeparation(rule);
  return (r !== "none" && author === userId) || (r === "author_and_editors" && (editors ?? []).includes(userId));
}
