import Papa from "papaparse";
import { readWorkbook } from "@/lib/xlsx-read";

import { tr } from "@/i18n";
export type PayrollVariableInput = { line?: number; employee_id?: string; matricule?: string; component_id?: string; component_code?: string; amount?: string | number; quantity?: string | number; source_key?: string; reason: string };
export type PreparationEmployee = { id: string; matricule: string; first_name: string; last_name: string };
export type PreparationComponent = { id: string; code: string; label: string; calculation_method: string };
export type PayrollPreparation = { run_id: string; period: string; status: string; employees: PreparationEmployee[]; components: PreparationComponent[]; anomalies: { code: string; message: string; action: string }[] };
export type PayrollVariablePreviewRow = PayrollVariableInput & { line: number; value_kind: "amount" | "quantity"; existing: boolean; variable_id?: string; errors: string[] };
export type PayrollVariableBatchResult = { run_id: string; valid: number; invalid: number; rows: PayrollVariablePreviewRow[]; created: number; existing: number };
export const MAX_PAYROLL_VARIABLE_ROWS = 2000;
export const variableValueLabel = (method?: string) => method === "quantity_rate" ? tr("hr:payroll_preparation.quantite") : tr("hr:payroll_preparation.montant");
const columns = new Set(["employee_id", "matricule", "component_id", "component_code", "amount", "quantity", "source_key", "reason"]);

function readBytes(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(tr("hr:payroll_preparation.le_fichier_est_illisible")));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
}
function checkHeaders(headers: string[]) {
  if (new Set(headers).size !== headers.length || headers.some(h => !h)) throw new Error(tr("hr:payroll_preparation.les_en_tetes_sont_vides_ou"));
  if (headers.some(h => !columns.has(h))) throw new Error(tr("hr:payroll_preparation.colonnes_inconnues_utilisez_le_modele_qe"));
  if (!(headers.includes("employee_id") || headers.includes("matricule")) || !(headers.includes("component_id") || headers.includes("component_code")) || !(headers.includes("amount") || headers.includes("quantity")) || !headers.includes("reason")) throw new Error(tr("hr:payroll_preparation.colonnes_requises_matricule_component_co"));
}
/** Sage VM inspires the distinction between number/base/amount, not its proprietary file format.
 * QERP uses explicit amount/quantity columns, tenant references and server-side simulation. */
export async function parsePayrollVariableFile(file: File): Promise<PayrollVariableInput[]> {
  if (file.size > 5 * 1024 * 1024) throw new Error(tr("hr:payroll_preparation.le_fichier_depasse_5_mo"));
  const bytes = await readBytes(file);
  let records: Record<string, string>[] = [], lines: number[] = [];
  if (/\.xlsx$/i.test(file.name)) {
    const parsed = await readWorkbook(bytes, { maxEntries: 100, maxUncompressedBytes: 20 * 1024 * 1024, maxRows: MAX_PAYROLL_VARIABLE_ROWS, maxColumns: 8 });
    checkHeaders(parsed.headers);
    records = parsed.records; lines = parsed.sources!.map(s => s.line);
  } else if (/\.csv$/i.test(file.name)) {
    const csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
    let headers: string[] | undefined, cursor = 0, line = 1;
    Papa.parse<string[]>(csv, { skipEmptyLines: false, dynamicTyping: false, step(result) {
      if (result.errors.length) throw new Error(tr("hr:payroll_preparation.csv_invalide_ligne_line_message", { line: line, message: result.errors[0].message }));
      const sourceLine = line;
      line += (csv.slice(cursor, result.meta.cursor).match(/\r\n|\r|\n/g) ?? []).length;
      cursor = result.meta.cursor;
      if (!result.data.some(v => v.trim())) return;
      if (!headers) { headers = result.data.map(h => h.trim()); checkHeaders(headers); return; }
      if (result.data.length !== headers.length) throw new Error(tr("hr:payroll_preparation.csv_invalide_ligne_sourceline_nombre_de", { sourceLine: sourceLine }));
      records.push(Object.fromEntries(headers.map((h, i) => [h, result.data[i]]))); lines.push(sourceLine);
      if (records.length > MAX_PAYROLL_VARIABLE_ROWS) throw new Error(tr("hr:payroll_preparation.le_lot_depasse_max_payroll_variable", { MAX_PAYROLL_VARIABLE_ROWS: MAX_PAYROLL_VARIABLE_ROWS }));
    } });
  } else throw new Error(tr("hr:payroll_preparation.choisissez_un_fichier_xlsx_ou_csv"));
  if (!records.length) throw new Error(tr("hr:payroll_preparation.le_fichier_ne_contient_aucune_variable"));
  return records.map((record, i) => ({ ...record, line: lines[i], reason: record.reason ?? "" }));
}
