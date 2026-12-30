import { tr } from "@/i18n";

/** Listes du CRM choisies par la société (V623) : lues et tenues par la base, jamais écrites dans les écrans. */
export const CRM_LIST_KINDS = ["stage", "source", "lost_reason", "activity_type"] as const;
export type CrmListKind = (typeof CRM_LIST_KINDS)[number];
export type CrmListRow = { code: string; label: string; standard: boolean; is_active: boolean; probability: number | null };
export type CrmLists = Record<CrmListKind, { seen: string; rows: CrmListRow[] }>;

/** « Gagné » et « Perdu » portent les règles de vente : renommables, jamais retirées. */
export const isClosedStage = (stage: string) => stage === "won" || stage === "lost";

/** États d'une affaire, pour filtrer. Une affaire archivée n'est ni en cours ni close : les totaux l'ignorent. */
export const OPPORTUNITY_STATES = ["all", "open", "closed", "archived"] as const;
export type OpportunityState = (typeof OPPORTUNITY_STATES)[number];
export const inState = (o: { stage: string; status: string }, state: OpportunityState) =>
  state === "all" || state === (o.status === "archived" ? "archived" : isClosedStage(o.stage) ? "closed" : "open");

/** Libellé de départ, traduit ; vide pour une valeur propre à la société. */
export const standardLabel = (kind: CrmListKind, code: string): string => tr(`crm:${kind}.${code}`, { defaultValue: "" });
export const rowLabel = (kind: CrmListKind, row: CrmListRow): string => (row.standard && standardLabel(kind, row.code)) || row.label;

export function crmListHelpers(lists: CrmLists | null | undefined) {
  const rows = (kind: CrmListKind) => lists?.[kind]?.rows ?? [];
  const find = (kind: CrmListKind, code: string | null | undefined) => rows(kind).find((r) => r.code === code);
  /** Un code hors liste (texte ancien, journal) s'affiche tel quel. */
  const label = (kind: CrmListKind, code: string | null | undefined): string => {
    if (!code) return "";
    const row = find(kind, code);
    return row ? rowLabel(kind, row) : standardLabel(kind, code) || code;
  };
  /** Valeurs à proposer ; `current` reste visible même désactivée, pour ne pas l'effacer en silence. */
  const options = (kind: CrmListKind, current?: string | null) => {
    const active = rows(kind).filter((r) => r.is_active || r.code === current).map((r) => ({ value: r.code, label: rowLabel(kind, r) }));
    return current && !active.some((o) => o.value === current) ? [...active, { value: current, label: label(kind, current) }] : active;
  };
  return {
    label, options,
    openStages: () => options("stage").filter((o) => !isClosedStage(o.value)),
    /** Colonnes du pipeline : étapes actives, plus celles qui contiennent encore une affaire. */
    stageColumns: (used: readonly string[]) => {
      const known = rows("stage").filter((r) => r.is_active || used.includes(r.code)).map((r) => r.code);
      return [...known, ...new Set(used.filter((code) => !rows("stage").some((r) => r.code === code)))];
    },
    probability: (stage: string) => find("stage", stage)?.probability ?? null,
    /** Code d'une valeur active écrite par son code ou son libellé (import) ; null si inconnue. */
    resolve: (kind: CrmListKind, text: string): string | null => {
      const wanted = text.trim().toLocaleLowerCase();
      return rows(kind).find((r) => r.is_active && [r.code, r.label, rowLabel(kind, r)].some((v) => v.toLocaleLowerCase() === wanted))?.code ?? null;
    },
  };
}

// ───── Édition d'une liste ─────
export type CrmListDraft = { key: string; code: string | null; label: string; is_active: boolean; probability: string };

export const toDraft = (kind: CrmListKind, rows: readonly CrmListRow[]): CrmListDraft[] => rows.map((r) => ({
  key: r.code, code: r.code, label: rowLabel(kind, r), is_active: r.is_active, probability: r.probability == null ? "" : String(r.probability),
}));

/** Lignes envoyées : un libellé de départ non modifié part vide, il reste ainsi traduit dans chaque langue. */
export const fromDraft = (kind: CrmListKind, draft: readonly CrmListDraft[]) => draft.map((r) => ({
  ...(r.code ? { code: r.code } : {}),
  label: r.code && r.label.trim() === standardLabel(kind, r.code) ? "" : r.label.trim(),
  is_active: r.is_active,
  ...(kind === "stage" ? { probability: Number(r.probability) } : {}),
}));

export type CrmListError = "label" | "duplicate" | "probability" | "active";
/** Mêmes règles que crm_list_save, pour prévenir avant l'envoi. */
export function draftError(kind: CrmListKind, draft: readonly CrmListDraft[]): CrmListError | null {
  const labels = draft.map((r) => r.label.trim().toLocaleLowerCase());
  if (labels.some((l) => !l)) return "label";
  if (new Set(labels).size !== labels.length) return "duplicate";
  if (kind === "stage" && draft.some((r) => !/^\d{1,3}$/.test(r.probability) || Number(r.probability) > 100)) return "probability";
  return draft.some((r) => r.is_active && !(kind === "stage" && r.code && isClosedStage(r.code))) ? null : "active";
}

/** Déplace une ligne d'un cran ; « Gagné » et « Perdu » restent à la fin. */
export function moveDraft(kind: CrmListKind, draft: readonly CrmListDraft[], index: number, step: -1 | 1): CrmListDraft[] {
  const pinned = (r?: CrmListDraft) => !r || (kind === "stage" && !!r.code && isClosedStage(r.code));
  const next = [...draft];
  if (pinned(draft[index]) || pinned(draft[index + step])) return next;
  [next[index], next[index + step]] = [next[index + step], next[index]];
  return next;
}

/** Une nouvelle étape se place avant « Gagné ». */
export function addDraft(kind: CrmListKind, draft: readonly CrmListDraft[], key: string): CrmListDraft[] {
  const at = kind === "stage" ? draft.findIndex((r) => r.code && isClosedStage(r.code)) : draft.length;
  const row = { key, code: null, label: "", is_active: true, probability: kind === "stage" ? "50" : "" };
  return [...draft.slice(0, at), row, ...draft.slice(at)];
}
