import { useTranslation } from "react-i18next";
import { formatNumber } from "@/lib/locale-format";
import type { pipelineTotals } from "@/lib/crm-roles";

/** Total en devise de la société ; dit combien d'affaires n'y sont pas (montant masqué, cours absent). */
export function PipelineAmount({ totals, amount, currency, className }: {
  totals: ReturnType<typeof pipelineTotals>; amount: number; currency: string; className?: string;
}) {
  const { t } = useTranslation("crm");
  return (
    <div className={className}>
      <span className="tabular-nums">{formatNumber(Math.round(amount))} {currency}</span>
      {totals.hidden > 0 && <span className="block text-[10px] font-normal text-muted-foreground">{t("totals.hidden", { count: totals.hidden })}</span>}
      {totals.withoutRate > 0 && <span className="block text-[10px] font-normal text-warning">{t("totals.without_rate", { count: totals.withoutRate })}</span>}
    </div>
  );
}
