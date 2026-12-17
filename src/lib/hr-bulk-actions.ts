import { tr } from "@/i18n";
export type HrBulkActionOption = { value: string; label: string };
export type HrBulkActionReference = {
  id: string;
  kind: string;
  code: string;
  label: string;
  active: boolean;
  bulk_action_field: string | null;
  bulk_action_options: HrBulkActionOption[];
};

export function parseBulkActionOptions(text: string) {
  const options: HrBulkActionOption[] = [];
  const errors: string[] = [];
  const values = new Set<string>();
  for (const [index, rawLine] of text.split(/\r?\n/).entries()) {
    if (!rawLine.trim()) continue;
    const separator = rawLine.indexOf("|");
    const value = separator < 0 ? "" : rawLine.slice(0, separator).trim();
    const label = separator < 0 ? "" : rawLine.slice(separator + 1).trim();
    if (!value || !label) {
      errors.push(tr("hr:hr_bulk_actions.ligne_v_valeur_et_libelle_sont", { v: index + 1 }));
      continue;
    }
    const key = value.toLocaleLowerCase();
    if (values.has(key)) {
      errors.push(tr("hr:hr_bulk_actions.ligne_v_valeur_deja_utilisee", { v: index + 1 }));
      continue;
    }
    if (value.length > 120 || label.length > 120) {
      errors.push(tr("hr:hr_bulk_actions.ligne_v_valeur_ou_libelle_superieur", { v: index + 1 }));
      continue;
    }
    values.add(key);
    options.push({ value, label });
  }
  if (options.length > 200) errors.push(tr("hr:hr_bulk_actions.la_limite_de_200_valeurs_est"));
  return { options: options.length > 200 ? [] : options, errors };
}

export function formatBulkActionOptions(options: HrBulkActionOption[]) {
  return options.map(({ value, label }) => `${value} | ${label}`).join("\n");
}

export function getConfiguredBulkActions(references: HrBulkActionReference[]) {
  return references
    .filter((reference) => reference.active && reference.kind === "movement_type"
      && !!reference.bulk_action_field && reference.bulk_action_options.length > 0)
    .map((reference) => ({
      id: reference.id,
      code: reference.code,
      label: reference.label,
      field: reference.bulk_action_field!,
      options: reference.bulk_action_options,
    }));
}
