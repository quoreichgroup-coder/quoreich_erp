/**
 * Étapes d'un dossier d'import (audit 35 §3.4) : l'ordre suit les statuts de la base (V129 / V131), que le suivi
 * d'expédition et la répartition des frais font avancer. La frise ne décide rien : elle montre où en est le dossier et
 * l'action attendue ensuite.
 */
export const IMPORT_STEPS = [
  { status: "open", label: "Ouvert", next: "Saisir le connaissement, puis le départ dans le suivi." },
  { status: "in_transit", label: "En transit", next: "Enregistrer l'arrivée dans le suivi (ou recevoir l'événement du prestataire)." },
  { status: "arrived", label: "Arrivé", next: "Dédouaner : droits estimés, puis frais réels de la facture du transitaire." },
  { status: "cleared", label: "Dédouané", next: "Réceptionner le dossier, puis répartir les frais dans le coût du stock." },
  { status: "allocated", label: "Frais répartis", next: "Contrôler le coût de revient, puis clore le dossier." },
  { status: "closed", label: "Clos", next: null },
] as const;

export type StepState = "done" | "current" | "todo";

export function importSteps(status: string): { status: string; label: string; state: StepState }[] {
  const at = IMPORT_STEPS.findIndex((s) => s.status === status);
  return IMPORT_STEPS.map((s, i) => ({ status: s.status, label: s.label,
    state: at < 0 ? "todo" : i < at ? "done" : i === at ? (s.status === "closed" ? "done" : "current") : "todo" }));
}

export function nextImportAction(status: string): string | null {
  return IMPORT_STEPS.find((s) => s.status === status)?.next ?? null;
}
