import { tr } from "@/i18n";

/**
 * Prévisions de trésorerie saisies par semaine (table `cashflow_forecasts`, droit `treasury.edit_forecast`).
 * Une prévision est rattachée au lundi de sa semaine : c'est la clé de l'horizon de 13 semaines du tableau de bord.
 */

/** Lundi (AAAA-MM-JJ) de la semaine d'une date AAAA-MM-JJ, calculé en UTC pour éviter les décalages de fuseau. */
function isCalendarDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || iso.startsWith("0000")) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function mondayOf(iso: string): string {
  if (!isCalendarDate(iso)) return iso;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const shift = (d.getUTCDay() + 6) % 7; // lundi = 0
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

export interface ForecastDraft {
  week: string;
  category: string;
  direction: "inflow" | "outflow" | "";
  amount: string;
}

/** Message d'erreur de saisie, ou null si la prévision peut être enregistrée. */
export function forecastIssue(f: ForecastDraft): string | null {
  if (!isCalendarDate(f.week)) return tr("treasury:forecast.week_missing");
  if (!f.category.trim()) return tr("treasury:forecast.category_missing");
  if (f.direction !== "inflow" && f.direction !== "outflow") return tr("treasury:forecast.direction_missing");
  const n = parseAmount(f.amount);
  if (!Number.isFinite(n) || n <= 0) return tr("treasury:forecast.amount_positive");
  return null;
}

/** Montant saisi en français (« 1 250 000,50 ») vers nombre. */
export function parseAmount(s: string): number {
  const decimal = s.trim().replace(/[ \u00a0\u202f]/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(decimal)) return NaN;
  const amount = Number(decimal);
  return amount <= Number.MAX_SAFE_INTEGER / 100 ? amount : NaN;
}

export function isInForecastHorizon(week: string, today: string): boolean {
  if (!isCalendarDate(week) || !isCalendarDate(today)) return false;
  const first = mondayOf(today);
  const end = new Date(`${first}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 91);
  return week >= first && week < end.toISOString().slice(0, 10);
}

type StoredForecast = { week_start: string; category: string; direction: string; amount_forecast: number };
export function isUsableForecast(row: StoredForecast): boolean {
  return isCalendarDate(row.week_start) && !!row.category.trim() && Number.isFinite(Number(row.amount_forecast)) && Number(row.amount_forecast) > 0;
}

/** Match the server's filter without hiding legacy rows that still need correction. */
export function summarizeForecasts(rows: ReadonlyArray<StoredForecast>, today: string) {
  let ins = 0;
  let outs = 0;
  for (const row of rows) {
    const amount = Number(row.amount_forecast);
    if (!isInForecastHorizon(row.week_start, today) || !isUsableForecast(row)) continue;
    if (row.direction === "inflow") ins += amount;
    if (row.direction === "outflow") outs += amount;
  }
  return { ins, outs };
}

/* ── Import et export des prévisions (modèle = export : on ré-importe ce qu'on a exporté) ── */

export const FORECAST_FILE_COLUMNS = ["Semaine du", "Catégorie", "Sens", "Prévu", "Réalisé", "Notes"] as const;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s*\(.*\)\s*$/, "").trim();
const HEADERS: Record<"week" | "category" | "direction" | "amount" | "inflow" | "outflow" | "notes", string[]> = {
  week: ["semaine du", "week of", "semaine", "date", "week", "week start"],
  category: ["categorie", "category", "libelle", "rubrique"],
  direction: ["sens", "type", "direction"],
  amount: ["prevu", "montant", "montant prevu", "amount", "forecast"],
  inflow: ["encaissement", "encaissements", "entree", "entrees", "inflow"],
  outflow: ["decaissement", "decaissements", "sortie", "sorties", "outflow"],
  notes: ["notes", "note", "commentaire", "observations"],
};

/** Date du fichier (JJ/MM/AAAA, AAAA-MM-JJ, numéro de série Excel) vers AAAA-MM-JJ, ou "" si illisible. */
function fileDate(raw: string): string {
  const s = raw.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  if (/^\d{5}$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86_400_000); return d.toISOString().slice(0, 10); }
  return "";
}

function fileDirection(raw: string): "inflow" | "outflow" | "" {
  const s = norm(raw);
  if (/^(encaissement|entree|recette|inflow|in|\+)/.test(s)) return "inflow";
  if (/^(decaissement|sortie|depense|outflow|out|-)/.test(s)) return "outflow";
  return "";
}

export type ForecastImportRow = { line: number; week_start: string; category: string; direction: "inflow" | "outflow"; amount_forecast: number; notes: string | null };

/**
 * Lignes d'un fichier de prévisions → prévisions à créer. Colonnes reconnues sans casse ni accents (français, anglais) ;
 * le sens vient de la colonne « Sens », sinon de colonnes Encaissement / Décaissement, sinon du signe du montant.
 * Tout ou rien côté écran : chaque ligne fautive est listée avec son numéro (ligne 2 = première ligne de données).
 */
export function forecastImportRows(headers: string[], records: Record<string, string>[]): { rows: ForecastImportRow[]; errors: string[]; missing: string[] } {
  const find = (k: keyof typeof HEADERS) => headers.find((h) => HEADERS[k].includes(norm(h)));
  const col = { week: find("week"), category: find("category"), direction: find("direction"), amount: find("amount"), inflow: find("inflow"), outflow: find("outflow"), notes: find("notes") };
  const missing = [!col.week && tr("treasury:forecast.week_of"), !col.category && tr("treasury:forecast.category"), !col.amount && !col.inflow && !col.outflow && tr("treasury:forecast.planned")].filter(Boolean) as string[];
  if (missing.length) return { rows: [], errors: [], missing };
  const rows: ForecastImportRow[] = [];
  const errors: string[] = [];
  records.forEach((r, i) => {
    const line = i + 2;
    const get = (c?: string) => (c ? String(r[c] ?? "").trim() : "");
    if (Object.values(r).every((v) => !String(v ?? "").trim())) return;
    let direction = fileDirection(get(col.direction));
    let amount = get(col.amount);
    if (!amount && (get(col.inflow) || get(col.outflow))) { direction = get(col.inflow) ? "inflow" : "outflow"; amount = get(col.inflow) || get(col.outflow); }
    if (amount.startsWith("-")) { amount = amount.slice(1); if (!direction) direction = "outflow"; }
    else if (!direction && amount) direction = "inflow";
    const week = fileDate(get(col.week));
    const issue = forecastIssue({ week, category: get(col.category), direction, amount });
    if (issue) { errors.push(tr("treasury:forecast.line_issue", { line, issue })); return; }
    rows.push({ line, week_start: mondayOf(week), category: get(col.category), direction: direction as "inflow" | "outflow", amount_forecast: parseAmount(amount), notes: get(col.notes) || null });
  });
  return { rows, errors, missing };
}
