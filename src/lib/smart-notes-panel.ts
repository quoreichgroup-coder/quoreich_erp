/** Ouverture du panneau Smart Notes : un seul état pour le bouton de la barre du haut et le panneau, qui survit aux pages. */
import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };

export function setNotesOpen(next: boolean) {
  if (open === next) return;
  open = next;
  listeners.forEach((notify) => notify());
}
export const useNotesOpen = () => useSyncExternalStore(subscribe, () => open);
