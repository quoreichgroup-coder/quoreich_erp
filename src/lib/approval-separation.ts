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

/** Pièces dont l'approbation se délègue (V617). */
export const DELEGATION_KINDS = ["PR", "PO", "AP"] as const;
export type DelegationKind = (typeof DELEGATION_KINDS)[number];
export interface DelegatedApproval { delegator_id: string; doc_types: DelegationKind[]; permissions: string[] }

/** Droit demandé par un niveau ; au-delà du dernier niveau du catalogue, c'est le dernier qui compte. */
export function levelPermission(kind: DelegationKind, level: number): string {
  return kind === "AP" ? `ap.approve_l${Math.min(level, 4)}` : `procurement.approve_l${Math.min(level, 3)}`;
}

/**
 * Au nom de qui l'utilisateur peut décider d'un niveau : lui-même, un délégant, ou personne (null).
 * Même règle que qerp_module_internal.approval_authority ; la base revérifie à la décision.
 */
export function decisionAuthority(o: {
  userId: string | undefined; permissions: string[]; delegated: DelegatedApproval[] | undefined; kind: DelegationKind; level: number;
  rule: unknown; author: string | null | undefined; editors?: string[] | null;
  steps: { status: string; decided_by?: string | null; on_behalf_of?: string | null }[];
}): string | null {
  const free = (id: string | undefined) => !wroteDocument(o.rule, id, o.author, o.editors)
    && !o.steps.some((s) => s.status === "approved" && (s.decided_by === id || s.on_behalf_of === id));
  if (!o.userId || !free(o.userId)) return null;
  const permission = levelPermission(o.kind, o.level);
  if (o.permissions.includes(permission)) return o.userId;
  return (o.delegated ?? []).find((d) => d.doc_types.includes(o.kind) && d.permissions.includes(permission) && free(d.delegator_id))?.delegator_id ?? null;
}
