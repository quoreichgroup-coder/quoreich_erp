import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/** Bouton qui porte le numéro d'une pièce dans une liste : un clic ailleurs sur la ligne lui rend le focus à la fermeture. */
export const rowButton = (number: string): HTMLButtonElement | null =>
  Array.from(document.querySelectorAll<HTMLButtonElement>("main table button")).find((button) => button.textContent?.trim() === number) ?? null;

/** Pièces : les ouvrir ajoute une étape, si bien que le bouton Retour les ferme ; un onglet ou un filtre n'en ajoute pas. */
const DOCUMENTS = ["pr", "po", "gr", "return", "rfq", "file", "supplier", "invoice", "proposal", "contract"];

/**
 * Vue ouverte portée par l'adresse (onglet, pièce, filtre) : un lien ou un rechargement la retrouve.
 * Un seul appel par geste : deux mises à jour dans le même instant s'écraseraient.
 */
export function useAddress() {
  const [params, setParams] = useSearchParams();
  const set = useCallback((patch: Record<string, string | null>) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [key, value] of Object.entries(patch)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  }, { replace: !Object.entries(patch).some(([key, value]) => value && DOCUMENTS.includes(key)) }), [setParams]);
  return [params, set] as const;
}
