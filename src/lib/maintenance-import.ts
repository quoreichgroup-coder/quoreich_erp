import type { TableFile } from "@/lib/table-file";

import { tr } from "@/i18n";
/*
 * Import des données de base de maintenance (V266, action import_master_data) : un fichier d'emplacements et un
 * fichier d'équipements, colonnes reconnues automatiquement (français, anglais, avec ou sans accents). La base
 * applique tout ou rien ; ici on ne fait que traduire les colonnes et les valeurs usuelles.
 */
export type ImportKind = "locations" | "objects";

type Field = { key: string; label: string; required?: boolean; aliases: string[] };

export const IMPORT_FIELDS: Record<ImportKind, Field[]> = {
  locations: [
    { key: "code", label: "Code", required: true, aliases: ["code", "code emplacement", "emplacement", "location", "location code"] },
    { key: "name", label: "Nom", required: true, aliases: ["nom", "libelle", "designation", "intitule", "name", "description"] },
    { key: "parent_code", label: "Code parent", aliases: ["code parent", "parent", "emplacement parent", "parent code", "parent_code"] },
  ],
  objects: [
    { key: "equipment_code", label: "Code équipement", required: true, aliases: ["code equipement", "equipement", "code", "equipment", "equipment code", "equipment_code"] },
    { key: "functional_location_code", label: "Emplacement", aliases: ["emplacement", "code emplacement", "emplacement fonctionnel", "location", "functional_location_code"] },
    { key: "parent_code", label: "Équipement parent", aliases: ["equipement parent", "parent", "code parent", "parent equipment", "parent_code"] },
    { key: "class_code", label: "Classe", aliases: ["classe", "code classe", "class", "class_code"] },
    { key: "criticality", label: "Criticité", aliases: ["criticite", "criticality"] },
    { key: "is_mobile", label: "Mobile", aliases: ["mobile", "is_mobile", "equipement mobile"] },
  ],
};

export const IMPORT_EXAMPLES: Record<ImportKind, Record<string, string>[]> = {
  locations: [
    { "Code": "USINE", "Nom": "Usine principale", "Code parent": "" },
    { "Code": "USINE-L1", "Nom": "Ligne 1", "Code parent": "USINE" },
  ],
  objects: [
    { "Code équipement": "EQ-0001", "Emplacement": "USINE-L1", "Équipement parent": "", "Classe": "", "Criticité": "Élevée", "Mobile": "Non" },
  ],
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const CRITICALITY: Record<string, "low" | "medium" | "high"> = {
  faible: "low", basse: "low", low: "low", moyenne: "medium", medium: "medium", normale: "medium",
  elevee: "high", haute: "high", forte: "high", critique: "high", high: "high",
};
const YES = new Set(["oui", "o", "yes", "y", "vrai", "true", "1", "x"]);
const NO = new Set(["non", "n", "no", "faux", "false", "0", ""]);

/** En-tête du fichier → champ : correspondance exacte d'un alias, chaque en-tête servant une seule fois. */
export function detectColumns(kind: ImportKind, headers: string[]) {
  const used = new Set<string>();
  const map: Record<string, string> = {};
  for (const f of IMPORT_FIELDS[kind]) {
    const h = headers.find((x) => !used.has(x) && f.aliases.includes(norm(x)));
    if (h) { map[f.key] = h; used.add(h); }
  }
  const missing = IMPORT_FIELDS[kind].filter((f) => f.required && !map[f.key]).map((f) => f.label);
  return { map, missing };
}

/** Lignes prêtes pour la base, et anomalies de saisie détectées avant l'envoi (numéro de ligne du fichier). */
export function importRows(kind: ImportKind, file: Pick<TableFile, "headers" | "records">) {
  const { map, missing } = detectColumns(kind, file.headers);
  const rows: Record<string, unknown>[] = [];
  const issues: string[] = [];
  if (missing.length > 0) return { rows, issues, missing };
  file.records.forEach((rec, i) => {
    const line = i + 2; // ligne 1 = en-têtes
    const get = (key: string) => (map[key] ? String(rec[map[key]] ?? "").trim() : "");
    if (Object.keys(map).every((k) => get(k) === "")) return;
    const row: Record<string, unknown> = {};
    for (const f of IMPORT_FIELDS[kind]) {
      const v = get(f.key);
      if (f.key === "criticality") {
        if (v === "") continue;
        const c = CRITICALITY[norm(v)];
        if (!c) issues.push(tr("maintenance:tpl.import_criticality", { line, value: v }));
        else row.criticality = c;
      } else if (f.key === "is_mobile") {
        const n = norm(v);
        if (YES.has(n)) row.is_mobile = true;
        else if (NO.has(n)) row.is_mobile = false;
        else issues.push(tr("maintenance:tpl.import_mobile", { line, value: v }));
      } else if (v !== "") row[f.key] = v;
    }
    if (IMPORT_FIELDS[kind].some((f) => f.required && row[f.key] === undefined)) {
      issues.push(tr("maintenance:tpl.import_missing", { line, fields: IMPORT_FIELDS[kind].filter((f) => f.required && row[f.key] === undefined).map((f) => f.label).join(", ") }));
      return;
    }
    rows.push(row);
  });
  return { rows, issues, missing };
}
