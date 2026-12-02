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
  if (!isCalendarDate(f.week)) return "Indiquez la semaine (une date valide de la semaine).";
  if (!f.category.trim()) return "Indiquez la catégorie (par exemple « Encaissements clients »).";
  if (f.direction !== "inflow" && f.direction !== "outflow") return "Choisissez encaissement ou décaissement.";
  const n = parseAmount(f.amount);
  if (!Number.isFinite(n) || n <= 0) return "Le montant prévu doit être positif.";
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
