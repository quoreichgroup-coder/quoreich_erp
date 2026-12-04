/** Nouvelle ventilation après le choix d'une section sur un axe : les autres axes sont gardés, vide = axe retiré. */
export function replaceAxisValue(rows: { axis_id: string; value_id: string }[], axisId: string, valueId: string): string[] {
  const kept = rows.filter((r) => r.axis_id !== axisId).map((r) => r.value_id);
  return valueId ? [...kept, valueId] : kept;
}
