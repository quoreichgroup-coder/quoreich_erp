export type ParsedHrEmployeeRow = {
  line: number;
  raw: Record<string, string>;
  row: {
    matricule: string;
    first_name: string;
    last_name: string;
    contract_type: string;
    email: string | null;
    phone: string | null;
    job_title: string | null;
    department: string | null;
    hire_date: string | null;
  };
  errors: string[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function keyOf(value: string) {
  return value.replace(/^\uFEFF/, "").trim().toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function dateIso(value: string): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) ?? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const [, a, b, c] = match;
  const [year, month, day] = value.includes("/") ? [Number(c), Number(b), Number(a)] : [Number(a), Number(b), Number(c)];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function normalizeHrEmployeeRow(raw: Record<string, string>, line: number): ParsedHrEmployeeRow {
  const normalized = Object.fromEntries(Object.entries(raw).map(([key, value]) => [keyOf(key), String(value ?? "").trim()]));
  const get = (...keys: string[]) => keys.map(keyOf).map((key) => normalized[key]).find(Boolean) ?? "";
  const first_name = get("first_name", "prenom", "given_name");
  const last_name = get("last_name", "nom", "surname");
  const contract_type = get("contract_type", "contrat", "type_contrat");
  const matricule = get("matricule", "employee_number", "employee_id");
  const emailInput = get("email", "courriel").toLocaleLowerCase();
  const phone = get("phone", "telephone", "tel");
  const job_title = get("job_title", "poste", "fonction");
  const department = get("department", "departement", "service");
  const hireDateInput = get("hire_date", "date_embauche", "date d'embauche", "embauche");
  const hire_date = dateIso(hireDateInput);
  const errors: string[] = [];

  if (!first_name) errors.push("Prénom manquant");
  if (!last_name) errors.push("Nom manquant");
  if (!contract_type) errors.push("Type de contrat manquant");
  if (emailInput && !EMAIL_RE.test(emailInput)) errors.push("Email invalide");
  if (hireDateInput && !hire_date) errors.push("Date d'embauche invalide");
  if (matricule.length > 80) errors.push("Matricule supérieur à 80 caractères");
  if (first_name.length > 120) errors.push("Prénom supérieur à 120 caractères");
  if (last_name.length > 120) errors.push("Nom supérieur à 120 caractères");
  if (contract_type.length > 80) errors.push("Type de contrat supérieur à 80 caractères");

  return {
    line,
    raw,
    errors,
    row: {
      matricule, first_name, last_name, contract_type,
      email: emailInput || null, phone: phone || null, job_title: job_title || null,
      department: department || null, hire_date,
    },
  };
}

export function markDuplicateHrEmployeeIdentifiers(
  rows: ParsedHrEmployeeRow[],
  existing: Array<{ matricule: string; email?: string | null }> = [],
): ParsedHrEmployeeRow[] {
  const count = (pick: (row: ParsedHrEmployeeRow["row"]) => string) => {
    const counts = new Map<string, number>();
    for (const { row } of rows) {
      const value = pick(row).trim().toLocaleLowerCase();
      if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return counts;
  };
  const matricules = count((row) => row.matricule);
  const emails = count((row) => row.email ?? "");
  const existingMatricules = new Set(existing.map((row) => row.matricule.trim().toLocaleLowerCase()).filter(Boolean));
  const existingEmails = new Set(existing.map((row) => row.email?.trim().toLocaleLowerCase() ?? "").filter(Boolean));
  return rows.map((parsed) => {
    const errors = [...parsed.errors];
    const matricule = parsed.row.matricule.trim().toLocaleLowerCase();
    const email = parsed.row.email?.trim().toLocaleLowerCase() ?? "";
    if (matricule && (matricules.get(matricule) ?? 0) > 1) errors.push("Matricule présent plusieurs fois dans le fichier");
    if (email && (emails.get(email) ?? 0) > 1) errors.push("Courriel présent plusieurs fois dans le fichier");
    if (matricule && existingMatricules.has(matricule)) errors.push("Matricule déjà utilisé dans cette société");
    if (email && existingEmails.has(email)) errors.push("Courriel déjà utilisé dans cette société");
    return { ...parsed, errors };
  });
}

export function summarizeHrEmployeeRows(rows: ParsedHrEmployeeRow[]) {
  const valid = rows.filter((row) => row.errors.length === 0);
  const invalid = rows.filter((row) => row.errors.length > 0);
  return { total: rows.length, valid, invalid, validCount: valid.length, invalidCount: invalid.length, canImport: valid.length > 0 };
}

type HrReferenceRow = { kind: string; code: string; label: string; active: boolean };

const REFERENCE_FIELDS = [
  ["contract_type", "Contrat"],
  ["department", "Service"],
  ["job_title", "Poste"],
] as const;

/**
 * Same rule as the database's `hr_resolve_reference`: an active reference of the company whose code equals the
 * lower-cased trimmed value, or whose label matches it case-insensitively. Checked in the preview so a row the
 * database would refuse is shown, with its line, before the all-or-nothing import is sent.
 */
export function markUnknownHrReferences(rows: ParsedHrEmployeeRow[], references: HrReferenceRow[]): ParsedHrEmployeeRow[] {
  const active = references.filter((ref) => ref.active);
  const known = (kind: string, value: string) => {
    const wanted = value.trim().toLowerCase();
    return active.some((ref) => ref.kind === kind && (ref.code === wanted || ref.label.toLowerCase() === wanted));
  };
  return rows.map((parsed) => {
    const errors = [...parsed.errors];
    for (const [field, label] of REFERENCE_FIELDS) {
      const value = parsed.row[field]?.trim();
      if (value && !known(field, value)) {
        errors.push(`${label} « ${value} » absent du référentiel de la société (Paramètres RH → Référentiels)`);
      }
    }
    return { ...parsed, errors };
  });
}

type RuleVersionCurrency = { status?: string | null; currency_code?: string | null; effective_from?: string | null };

/** Same source as payroll_tenant_currency: the latest validated rule version, else the legacy payroll settings. */
export function payrollCurrencyOf(versions: RuleVersionCurrency[], legacyCurrency: string | null | undefined): string | null {
  const latest = versions.filter((v) => v.status === "validated" && v.currency_code?.trim())
    .sort((a, b) => (b.effective_from ?? "").localeCompare(a.effective_from ?? ""))[0];
  return latest?.currency_code?.trim().toUpperCase() || legacyCurrency?.trim().toUpperCase() || null;
}

export type MissingHrReference = { kind: "contract_type" | "department" | "job_title"; code: string; label: string };

/** Code accepted by save_hr_movement_reference (^[a-z0-9][a-z0-9._-]{0,79}$), built from the label. */
function referenceCode(label: string): string {
  const slug = label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72);
  return slug || "ref";
}

/**
 * Values of the file absent from the company's references, once per kind and label (case ignored), each with
 * a code that does not collide with an existing one: the database upserts on (kind, code), so a reused code
 * would rename an existing reference instead of creating a new one. Inactive references are not reactivated.
 */
export function missingHrReferences(rows: ParsedHrEmployeeRow[], references: HrReferenceRow[]): MissingHrReference[] {
  const missing: MissingHrReference[] = [];
  const takenCodes = new Set(references.map((ref) => `${ref.kind}:${ref.code}`));
  for (const [field] of REFERENCE_FIELDS) {
    const seen = new Set<string>();
    for (const parsed of rows) {
      const label = parsed.row[field]?.trim();
      if (!label) continue;
      const wanted = label.toLowerCase();
      const known = references.some((ref) => ref.active && ref.kind === field && (ref.code === wanted || ref.label.toLowerCase() === wanted));
      if (known || seen.has(wanted)) continue;
      seen.add(wanted);
      const base = referenceCode(label);
      let code = base;
      for (let n = 2; takenCodes.has(`${field}:${code}`); n++) code = `${base}-${n}`;
      takenCodes.add(`${field}:${code}`);
      missing.push({ kind: field, code, label: label.slice(0, 120) });
    }
  }
  return missing;
}

/**
 * V178 : la simulation reçoit les lignes valides dans l'ordre et répond par leur rang (1, 2, …).
 * Rend, pour chaque ligne du fichier simulée, le verdict de la base.
 */
export function simulationVerdicts(sent: ParsedHrEmployeeRow[], report: { line: number; status: "ok" | "error"; message?: string }[]) {
  const byRank = new Map(report.map((item) => [item.line, item]));
  const verdicts = new Map<number, { ok: boolean; message: string }>();
  sent.forEach((row, index) => {
    const item = byRank.get(index + 1);
    if (item) verdicts.set(row.line, { ok: item.status === "ok", message: item.status === "ok" ? "Accepté par la base" : item.message || "Refusé par la base" });
  });
  return verdicts;
}

/** Clé d'un jeu de lignes : une simulation ne vaut que pour les lignes exactement simulées. */
export function simulationKey(rows: ParsedHrEmployeeRow[]) {
  return JSON.stringify(rows.map((row) => [row.line, row.row]));
}
