import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { CrmOpportunity } from "@/hooks/use-crm-data";

/** Archivée, devis et commande : les mêmes repères sur la carte et dans la liste. */
export function OpportunityFlags({ opportunity: o, ordered }: { opportunity: CrmOpportunity; ordered: boolean }) {
  const { t } = useTranslation("crm");
  return <span className="flex flex-wrap gap-1 empty:hidden">
    {o.status === "archived" && <Badge variant="outline" className="text-[9px]">{t("opportunities.archived")}</Badge>}
    {o.converted_quotation_id && !o.conversion_link_verified && <Badge variant="outline">{t("opportunities.link_to_check")}</Badge>}
    {o.conversion_link_verified && <Badge variant="default" className="text-[9px] bg-success">{t("opportunities.quote_done")}</Badge>}
    {ordered && <Badge variant="default" className="text-[9px] bg-info text-info-foreground">{t("opportunities.order_done")}</Badge>}
  </span>;
}
