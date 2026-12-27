import { CalendarDays } from "lucide-react";
import { useFiscalCalendar } from "@/hooks/use-fiscal-calendar";
import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";

/** Exercice en cours, lu dans le calendrier fiscal de la société (jamais une année écrite dans le code). */
export function useCurrentFiscalYear() {
  const { data } = useFiscalCalendar();
  const today = new Date().toISOString().slice(0, 10);
  return data?.years.find((y) => y.start_date <= today && today <= y.end_date) ?? null;
}

/** « Exercice 2026 (01/01/2026 au 31/12/2026) », dans la langue de l'écran. */
export function fiscalYearText(fy: { code: string; start_date: string; end_date: string } | null) {
  return fy ? tr("common:fiscal_year.current", { code: fy.code, from: formatDate(fy.start_date), to: formatDate(fy.end_date) }) : tr("common:fiscal_year.none");
}

export function FiscalYearLabel({ prefix }: { prefix?: string }) {
  const fy = useCurrentFiscalYear();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="fiscal-year-label">
      <CalendarDays className="w-3.5 h-3.5" />
      {prefix ? `${prefix} · ` : ""}
      {fiscalYearText(fy)}
    </span>
  );
}
