import { AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";
import { useFiscalCalendar } from "@/hooks/use-fiscal-calendar";
import { useMyAccess } from "@/hooks/use-my-access";
import { fiscalNotice } from "@/lib/fiscal-notice";
import { formatDate, localIsoDate } from "@/lib/locale-format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

/** Avis d'exercice manquant ou bientôt fini. Un blocage est montré à tous ; l'annonce, à qui gère le calendrier. */
export function FiscalNotice() {
  const { data } = useFiscalCalendar();
  const access = useMyAccess();
  const notice = data ? fiscalNotice(data.years, localIsoDate()) : null;
  const canManage = Boolean(access.data?.permissions.includes("periods.close"));
  if (!notice || (notice.kind === "ending" && !canManage)) return null;
  const blocked = notice.kind !== "ending";
  const text = notice.kind === "none_today" ? tr("common:fiscal_notice.none_today")
    : notice.kind === "not_open" ? tr("common:fiscal_notice.not_open", { code: notice.code })
    : tr(`common:fiscal_notice.ending_${notice.next}`, { code: notice.code, date: formatDate(notice.end) });
  return (
    <p role="status" data-testid="fiscal-notice" className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-3 py-2 text-xs",
      blocked ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-warning/40 bg-warning/10 text-foreground")}>
      <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {canManage && <Link to="/settings?tab=fiscal" className="font-medium underline underline-offset-4">{tr("common:fiscal_notice.action")}</Link>}
    </p>
  );
}
