import { useMyAccess } from "@/hooks/use-my-access";

/**
 * Droits sur les écritures manuelles (V498) : les saisir (créer, corriger, soumettre, supprimer) et les comptabiliser
 * sont deux droits séparés. `ready` évite d'annoncer un droit manquant avant d'avoir lu les droits.
 */
export function useEntryRights() {
  const { data: access } = useMyAccess();
  const has = (right: string) => !!access?.permissions?.includes(right);
  return { ready: !!access, canEnter: has("accounting.entry"), canPost: has("accounting.post_entry") };
}
