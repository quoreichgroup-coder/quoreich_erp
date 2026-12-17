import { tr } from "@/i18n";
function validMonth(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

function validDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function validatePayrollRunInput(period: string, payDate: string): string | null {
  if (!validMonth(period)) return tr("hr:hr_periods.periode_invalide_aaaa_mm");
  if (!validDate(payDate)) return tr("hr:hr_periods.date_de_paie_invalide");
  return null;
}

export function validatePayrollReportRange(from: string, to: string): string | null {
  if (!validMonth(from) || !validMonth(to)) return tr("hr:hr_periods.periodes_invalides_aaaa_mm");
  if (from > to) return tr("hr:hr_periods.la_periode_de_debut_doit_preceder");
  return null;
}
