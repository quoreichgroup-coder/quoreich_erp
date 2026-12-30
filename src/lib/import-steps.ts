import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

/**
 * Étapes d'un dossier d'import (audit 35 §3.4) : l'ordre suit les statuts de la base (V129 / V131), que le suivi
 * d'expédition et la répartition des frais font avancer. La frise ne décide rien : elle montre où en est le dossier et
 * l'action attendue ensuite.
 */
export const IMPORT_STEPS = lazyValue(() => ([
  { status: "open", label: tr("procurement:shared.open"), next: tr("procurement:import_steps.enter_bill_lading_then_departure") },
  { status: "in_transit", label: tr("procurement:shared.in_transit"), next: tr("procurement:import_steps.record_arrival_tracking_section_receive") },
  { status: "arrived", label: tr("procurement:shared.arrived"), next: tr("procurement:import_steps.clear_customs_estimated_duties_then") },
  { status: "cleared", label: tr("procurement:shared.cleared"), next: tr("procurement:import_steps.receive_file_then_allocate_costs") },
  { status: "allocated", label: tr("procurement:shared.costs_allocated"), next: tr("procurement:import_steps.check_landed_cost_then_close") },
  { status: "closed", label: tr("procurement:shared.closed"), next: null },
] as const));

export type StepState = "done" | "current" | "todo";

export function importSteps(status: string): { status: string; label: string; state: StepState }[] {
  const at = IMPORT_STEPS.findIndex((s) => s.status === status);
  return IMPORT_STEPS.map((s, i) => ({ status: s.status, label: s.label,
    state: at < 0 ? "todo" : i < at ? "done" : i === at ? (s.status === "closed" ? "done" : "current") : "todo" }));
}

export function nextImportAction(status: string): string | null {
  return IMPORT_STEPS.find((s) => s.status === status)?.next ?? null;
}
