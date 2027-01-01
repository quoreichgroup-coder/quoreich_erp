import { useCodeStructures } from "@/hooks/use-code-structures";
import { tr } from "@/i18n";
import { maskLevel, placeIssue } from "@/lib/code-structures";
import type { MaintenanceSetup } from "@/lib/maintenance";

/** V750 : prévient avant la pose quand l'emplacement n'est pas une position, ou que sa place unique est prise. La base décide. */
export function PlaceNotice({ setup, locationId, equipmentId, mobile }: { setup: MaintenanceSetup; locationId: string; equipmentId?: string; mobile?: boolean }) {
  const structures = useCodeStructures();
  const location = setup.locations.find((l) => l.id === locationId);
  const structure = structures.data?.find((s) => s.id === location?.structure_id);
  const other = setup.equipment.find((e) => e.functional_location_id === locationId && !e.parent_equipment_id && e.id !== equipmentId && e.technical_status !== "decommissioned");
  const issue = location ? placeIssue(structure, location.code, other?.code, mobile) : null;
  if (!issue) return null;
  const level = structure!.level_names[maskLevel(structure!.edit_mask, structure!.level_ends, location!.code)! - 1];
  const text = issue.key === "taken" ? "place_taken" : issue.block ? "place_blocked" : "place_warning";
  return <p role={issue.block ? "alert" : "status"} data-testid="eam-place-notice" className={issue.block ? "text-sm text-destructive" : "rounded-md border border-warning/40 bg-warning/10 p-2 text-sm"}>
    {tr(`maintenance:location_sheet.${text}`, { code: location!.code, level, other: other?.code ?? "" })}</p>;
}
