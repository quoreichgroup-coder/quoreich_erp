/**
 * Panneau Smart Notes : ouverture, réduction, place à l'écran et raccourci. Un seul état pour le bouton de la barre du haut
 * et le panneau ; il survit aux pages. Seules la place et la touche sont gardées dans le navigateur, jamais un contenu.
 */
import { useSyncExternalStore } from "react";
import { leaveNote } from "@/lib/smart-notes-leaving";

export interface Frame { x: number; y: number; w: number; h: number }
export interface Viewport { width: number; height: number }
export const SHORTCUTS = ["n", "j", "k", "off"] as const;
export type Shortcut = (typeof SHORTCUTS)[number];
interface PanelState { open: boolean; compact: boolean; frame: Frame | null; shortcut: Shortcut }

export const PANEL_ID = "smart-notes-panel";
export const PANEL_PREFS_KEY = "qerp:smart-notes:panel";
/** En dessous, le panneau occupe tout l'écran et ne se déplace pas. */
export const FLOATING_MIN_WIDTH = 640;
const MIN = 320;
const EDGE = 8;
/** Hauteur réservée au panneau réduit à son en-tête. */
const BAR = 64;

// -------------------------------------------------------------------------------------------- Place à l'écran

const between = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, Math.max(min, max))));

/** Ramène le panneau entier dans l'écran : fenêtre rétrécie, autre moniteur, zoom. Réduit, seul son en-tête compte ; `h` reste sa hauteur dépliée. */
export function clampFrame(f: Frame, { width, height }: Viewport, compact = false): Frame {
  const w = between(f.w, Math.min(MIN, width - 2 * EDGE), width - 2 * EDGE);
  const h = between(f.h, Math.min(MIN, height - 2 * EDGE), height - 2 * EDGE);
  return { x: between(f.x, EDGE, width - w - EDGE), y: between(f.y, EDGE, height - (compact ? BAR : h) - EDGE), w, h };
}
export const moveFrame = (f: Frame, dx: number, dy: number, viewport: Viewport, compact = false) => clampFrame({ ...f, x: f.x + dx, y: f.y + dy }, viewport, compact);

/** Poignée en bas à gauche : les bords droit et haut ne bougent pas. */
export function resizeFrame(f: Frame, dx: number, dy: number, viewport: Viewport): Frame {
  const right = f.x + f.w;
  const w = between(f.w - dx, MIN, right - EDGE);
  return clampFrame({ x: right - w, y: f.y, w, h: between(f.h + dy, MIN, viewport.height - EDGE - f.y) }, viewport);
}

// -------------------------------------------------------------------------------------------- État partagé

/** Sur Mac, Option + lettre écrit un caractère (« ñ », « ~ ») : aucun raccourci tant que la personne n'en choisit pas un. */
const defaultShortcut = (): Shortcut => (/Mac|iPhone|iPad/.test(navigator.platform) ? "off" : "n");

function readPrefs(): Pick<PanelState, "frame" | "shortcut"> {
  try {
    const { frame, shortcut } = JSON.parse(localStorage.getItem(PANEL_PREFS_KEY) ?? "{}");
    const valid = frame && [frame.x, frame.y, frame.w, frame.h].every(Number.isFinite);
    return { frame: valid ? { x: frame.x, y: frame.y, w: frame.w, h: frame.h } : null, shortcut: SHORTCUTS.includes(shortcut) ? shortcut : defaultShortcut() };
  } catch {
    return { frame: null, shortcut: defaultShortcut() };
  }
}

let state: PanelState = { open: false, compact: false, ...readPrefs() };
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
function update(patch: Partial<PanelState>) {
  state = { ...state, ...patch };
  listeners.forEach((notify) => notify());
}

export const usePanelState = () => useSyncExternalStore(subscribe, () => state);
export const useNotesOpen = () => useSyncExternalStore(subscribe, () => state.open);
export function setNotesOpen(open: boolean) { if (open !== state.open || state.compact) update({ open, compact: false }); }
export const setNotesCompact = (compact: boolean) => update({ compact });

export function setPanelPrefs(patch: Partial<Pick<PanelState, "frame" | "shortcut">>) {
  update(patch);
  try { localStorage.setItem(PANEL_PREFS_KEY, JSON.stringify({ frame: state.frame, shortcut: state.shortcut })); } catch { /* stockage refusé : valable pour cette page */ }
}

/** Bouton : ouvre, déplie un panneau réduit, sinon ferme (après l'enregistrement de la note ouverte). */
export function toggleNotes() {
  if (state.open && state.compact) { setNotesCompact(false); document.getElementById(PANEL_ID)?.focus(); }
  else if (state.open) leaveNote(() => setNotesOpen(false));
  else setNotesOpen(true);
}

/** Raccourci : comme le bouton, mais un panneau ouvert où l'on n'est pas reçoit d'abord le focus. */
export function shortcutNotes() {
  const panel = document.getElementById(PANEL_ID);
  if (state.open && !state.compact && panel && !panel.contains(document.activeElement)) panel.focus();
  else toggleNotes();
}

export const shortcutLabel = (shortcut: Shortcut) => (shortcut === "off" ? "" : `Alt + ${shortcut.toUpperCase()}`);

/** Alt seul : Ctrl/Cmd + K reste à la recherche, et AltGr (Ctrl + Alt) à la saisie. `code` : Option + N écrit un accent sur Mac. */
export const matchesShortcut = (e: KeyboardEvent, shortcut: Shortcut) =>
  shortcut !== "off" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && !e.defaultPrevented
  && !e.getModifierState("AltGraph") && e.code === `Key${shortcut.toUpperCase()}`;
