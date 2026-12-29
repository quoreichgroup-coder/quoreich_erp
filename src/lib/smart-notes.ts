/** Smart Notes (V570) : règles pures du bloc-notes personnel. Aucun contenu n'est écrit dans le navigateur ni dans un journal. */
import { modulesForPage, type ModuleName } from "@/lib/module-catalog";

export interface ChecklistItem { text: string; done: boolean }
export interface NoteDraft { title: string; body: string; checklist: ChecklistItem[]; pinned: boolean }
export interface SmartNote extends NoteDraft { id: string; version: number; created_at: string; updated_at: string }
export interface SmartNotePage { total: number; rows: SmartNote[] }
export interface Capability { capability: string; module: string }

export const EMPTY_DRAFT: NoteDraft = { title: "", body: "", checklist: [], pinned: false };
export const TITLE_MAX = 200;
export const BODY_MAX = 100_000;
export const ITEM_MAX = 500;
export const CHECKLIST_MAX = 200;
export const PAGE = 50;
/** Limite de lecture de la base : au-delà, l'écran demande d'affiner la recherche. */
export const LIST_MAX = 200;

/**
 * Module d'où la page ouvre les notes : le premier de ses modules où Smart Notes est en service.
 * Les écrans d'administration n'en proposent jamais. La base revérifie ce module à chaque appel.
 */
export function notesModule(url: string, mine: readonly Capability[] | undefined): ModuleName | undefined {
  const { pathname } = new URL(url, "https://qerp.invalid");
  if (/^\/(settings|admin)(\/|$)/.test(pathname)) return undefined;
  return modulesForPage(url).find((code) => mine?.some((c) => c.capability === "smart_notes" && c.module === code));
}

/** Modèles rapides (F15) : un point de départ facultatif, dans les textes traduits `template.<code>`. */
export const NOTE_TEMPLATES = ["meeting", "call", "check", "handover"] as const;
/** Texte et lignes à cocher d'un modèle : une ligne traduite par ligne à cocher. */
export const fromTemplate = (title: string, body: string, items: string): Omit<NoteDraft, "pinned"> =>
  ({ title, body, checklist: items.split("\n").filter(Boolean).map((text) => ({ text, done: false })) });

export const draftOf = (n: SmartNote): NoteDraft => ({ title: n.title, body: n.body, checklist: n.checklist, pinned: n.pinned });
/** Une note neuve sans rien d'écrit n'est pas enregistrée. */
export const isBlank = (d: NoteDraft) => !d.title.trim() && !d.body.trim() && d.checklist.every((i) => !i.text.trim());
export const headline = (d: NoteDraft) =>
  d.title.trim() || d.body.trim().split("\n")[0].slice(0, 80) || d.checklist.find((i) => i.text.trim())?.text.trim() || "";

export function noteText(d: NoteDraft): string {
  return [d.title.trim(), d.body.trim(), d.checklist.map((i) => `[${i.done ? "x" : " "}] ${i.text}`).join("\n")].filter(Boolean).join("\n\n");
}

export function moveItem(items: ChecklistItem[], from: number, to: number): ChecklistItem[] {
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** La note a été modifiée ailleurs : le serveur refuse d'écraser (SQLSTATE 40001, HTTP 409 par l'API). */
export const isConflict = (e: unknown) => (e as { code?: unknown } | null)?.code === "40001";
/** La note a été supprimée ailleurs (V572) : son texte peut encore devenir une nouvelle note. */
export const isMissing = (e: unknown) => (e as { code?: unknown } | null)?.code === "QG091";
export const isRefused = (e: unknown) => (e as { code?: unknown } | null)?.code === "42501";
