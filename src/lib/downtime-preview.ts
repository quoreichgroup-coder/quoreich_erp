import Papa from "papaparse";
import { buildCSV } from "@/lib/csv-export";

export const PREVIEW_LIMIT = 1024 * 1024;
/** Marge sous la limite serveur (8 Mio, V430) pour l'enveloppe du lot. */
const STAGE_LIMIT = 8 * 1024 * 1024 - 65536;
export const REQUIRED_HEADERS = ["source_system", "source_event_id", "source_revision", "company_ref", "site_ref", "point_ref", "event_state", "event_start_local", "event_end_local", "timezone_iana", "utc_offset_start", "utc_offset_end", "recorded_at_utc", "source_quality"];
export type ReferenceCheck = { field: string; sourceValue: string; fixtureId: string | null; status: "MATCHED_FIXTURE" | "UNRESOLVED" };
export type PreviewRow = { line: number; values: Record<string, string>; issues: string[]; referenceChecks: ReferenceCheck[]; start?: number; end?: number; duplicate: boolean;
  /** Le serveur refuserait cette ligne : le lot ne peut pas être enregistré. Un chevauchement ou un conflit reste à revoir. */
  blocked: boolean };
export type DowntimePreview = { headers: string[]; rows: PreviewRow[]; errors: string[] };

// Strictly local demonstration data. These IDs are not QERP records and must never be presented as live resolutions.
const SYNTHETIC_REFERENCE_FIXTURES: Record<string, Record<string, string>> = {
  company_ref: { "SYN-COMPANY-01": "fixture-company-01" },
  site_ref: { "SYN-SITE-01": "fixture-site-01" },
  line_ref: { "SYN-LINE-01": "fixture-line-01" },
  point_ref: { "SYN-POINT-01": "fixture-point-01", "SYN-POINT-02": "fixture-point-02" },
  equipment_ref: { "SYN-EQUIP-01": "fixture-equipment-01", "SYN-EQUIP-02": "fixture-equipment-02" },
  shift_ref: { "SYN-SHIFT-01": "fixture-shift-01" },
  reason_code: { "SYN-REASON-01": "fixture-reason-01" },
};

export function resolveSyntheticReferences(values: Record<string, string>): ReferenceCheck[] {
  return Object.entries(SYNTHETIC_REFERENCE_FIXTURES).flatMap(([field, catalog]) => {
    const sourceValue = values[field]?.trim();
    if (!sourceValue) return [];
    const fixtureId = catalog[sourceValue] ?? null;
    return [{ field, sourceValue, fixtureId, status: fixtureId ? "MATCHED_FIXTURE" as const : "UNRESOLVED" as const }];
  });
}

export function buildDowntimeReviewCsv(preview: DowntimePreview): string {
  const rows: Record<string, string>[] = preview.rows.map(row => {
    const unresolved = row.referenceChecks.some(check => check.status === "UNRESOLVED");
    const status = row.issues.length ? "VALIDATION_ERRORS"
      : row.duplicate ? "IDENTICAL_REPEAT"
      : unresolved ? "REFERENCE_REVIEW"
      : "SYNTHETIC_PREVIEW_ONLY";
    const elapsedSeconds = row.start !== undefined && row.end !== undefined && row.end >= row.start
      ? String(Math.trunc((row.end - row.start) / 1000)) : "";
    return {
      source_line: String(row.line),
      preview_status: status,
      issue_count: String(row.issues.length),
      issues: row.issues.join(" | "),
      source_elapsed_seconds_unqualified: elapsedSeconds,
      reference_results: row.referenceChecks.map(check =>
        `${check.field}=${check.sourceValue}->${check.fixtureId ?? "UNRESOLVED"}`).join(" | "),
      ...Object.fromEntries(Object.entries(row.values).map(([key, value]) => [`source_${key}`, value])),
    };
  });
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return buildCSV(rows, keys.map(key => ({ key, header: key })));
}

// Validate calendar dates by round-trip before accepting Date's normalization.
function instant(local: string, offset: string, zone: string): number | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(local) || !/^[+-](?:0\d|1[0-4]):[0-5]\d$/.test(offset)) return;
  const date = new Date(`${local}Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 19) !== local) return;
  const time = Date.parse(local + offset);
  if (!Number.isFinite(time)) return;
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(time);
    const get = (key: string) => parts.find(p => p.type === key)?.value;
    if (`${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}` !== local) return;
    return time;
  } catch { return; }
}

function validUtcTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 19) === value.slice(0, 19);
}

export function previewDowntimeCsv(text: string): DowntimePreview {
  const result: DowntimePreview = { headers: [], rows: [], errors: [] };
  if (text.length > PREVIEW_LIMIT) return { ...result, errors: ["Fichier trop volumineux pour cet aperçu local (1 Mio maximum)."] };
  let cursor = 0;
  let line = 1;
  let headerSeen = false;
  Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), {
    skipEmptyLines: false,
    step: (item, parser) => {
      const sourceLine = line;
      const chunk = text.replace(/^\uFEFF/, "").slice(cursor, item.meta.cursor);
      line += (chunk.match(/\r\n|\r|\n/g) ?? []).length;
      cursor = item.meta.cursor;
      if (item.errors.length) result.errors.push(`Ligne ${sourceLine} : CSV mal formé.`);
      if (item.data.every(cell => !cell.trim())) return;
      if (!headerSeen) {
        headerSeen = true;
        result.headers = item.data.map(h => h.trim());
        if (new Set(result.headers).size !== result.headers.length || result.headers.includes("")) result.errors.push("En-têtes vides ou dupliqués.");
        for (const h of REQUIRED_HEADERS) if (!result.headers.includes(h)) result.errors.push(`Colonne absente : ${h}`);
        return;
      }
      if (result.rows.length >= 1000) { result.errors.push("Limite locale de 1 000 lignes dépassée : fichier refusé, aperçu incomplet."); parser.abort(); return; }
      const values = Object.fromEntries(result.headers.map((h, i) => [h, item.data[i] ?? ""]));
      const row: PreviewRow = { line: sourceLine, values, issues: [], referenceChecks: resolveSyntheticReferences(values), duplicate: false, blocked: false };
      if (item.data.length !== result.headers.length) row.issues.push("Nombre de colonnes incorrect.");
      for (const h of REQUIRED_HEADERS.filter(h => !["event_end_local", "utc_offset_end"].includes(h))) if (!values[h]?.trim()) row.issues.push(`Valeur obligatoire : ${h}`);
      if (values.source_system !== "SYNTHETIC_SOURCE") row.issues.push("Source synthétique requise : SYNTHETIC_SOURCE.");
      for (const h of ["company_ref", "site_ref", "point_ref", "equipment_ref", "line_ref", "shift_ref", "eam_reference", "reason_code"]) if (values[h] && !values[h].startsWith("SYN-")) row.issues.push(`Référence synthétique attendue : ${h}`);
      if (values.source_event_id && !/^SYN-[A-Za-z0-9_-]+$/.test(values.source_event_id)) row.issues.push("Identifiant source attendu au format SYN-… : source_event_id.");
      if (!/^[1-9]\d{0,8}$/.test(values.source_revision ?? "")) row.issues.push("Révision source entière requise, à partir de 1.");
      if (!["RUNNING", "STOPPED", "UNKNOWN", "DEGRADED", "IDLE", "STANDBY"].includes(values.event_state)) row.issues.push("État inconnu.");
      if (values.recorded_at_utc && !validUtcTimestamp(values.recorded_at_utc)) row.issues.push("Horodatage source UTC invalide.");
      if (values.reason_code && !values.reason_version?.trim()) row.issues.push("Version du motif requise avec reason_code.");
      row.start = instant(values.event_start_local, values.utc_offset_start, values.timezone_iana);
      if (row.start === undefined) row.issues.push("Début, fuseau ou décalage invalide (heure inexistante comprise).");
      if (values.event_end_local) {
        row.end = instant(values.event_end_local, values.utc_offset_end, values.timezone_iana);
        if (row.end === undefined) row.issues.push("Fin, fuseau ou décalage invalide.");
        if (row.start !== undefined && row.end !== undefined && row.end < row.start) row.issues.push("Fin antérieure au début.");
      } else if (values.utc_offset_end) row.issues.push("Décalage de fin sans heure de fin.");
      row.blocked = row.issues.length > 0;
      result.rows.push(row);
    },
  });
  if (!headerSeen) result.errors.push("Fichier vide.");
  // Le serveur reçoit du JSON, qui répète le nom des colonnes à chaque ligne : 8 Mio au plus.
  if (new Blob([JSON.stringify(result.rows.map(row => row.values))]).size > STAGE_LIMIT) result.errors.push("Lot trop volumineux après lecture : retirez des colonnes ou des lignes.");
  if (headerSeen && !result.rows.length) result.errors.push("Aucune ligne de données.");
  const groups = new Map<string, PreviewRow[]>();
  for (const row of result.rows) {
    const v = row.values;
    if (!v.source_system || !v.source_event_id || !v.source_revision) continue;
    const key = JSON.stringify([v.source_system, v.source_event_id, v.source_revision]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    if (new Set(group.map(r => JSON.stringify(r.values))).size > 1) group.forEach(r => r.issues.push("Conflit : même clé et révision, contenus différents."));
    else group.slice(1).forEach(r => { r.duplicate = true; });
  }
  const intervals = result.rows.filter(r => !r.duplicate && r.start !== undefined && r.end !== undefined && r.end > r.start);
  for (let i = 0; i < intervals.length; i++) for (let j = i + 1; j < intervals.length; j++) {
    const a = intervals[i], b = intervals[j];
    if (["company_ref", "site_ref", "point_ref"].every(k => a.values[k] === b.values[k]) && a.start! < b.end! && b.start! < a.end!) {
      a.issues.push(`Chevauchement à revoir avec ligne ${b.line}.`);
      b.issues.push(`Chevauchement à revoir avec ligne ${a.line}.`);
    }
  }
  return result;
}
