import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SelectAllHead, SelectCell, type Selection } from "@/components/BulkSelection";
import { LedgerList, RIGHT, day, text } from "@/components/ledger-grid";
import { OpportunityFlags } from "@/components/crm/OpportunityFlags";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { Badge } from "@/components/ui/badge";
import { useCrmLists, type CrmOpportunity } from "@/hooks/use-crm-data";
import { opportunityAmount, pipelineTotals } from "@/lib/crm-roles";
import { formatNumber } from "@/lib/locale-format";

/** Les mêmes affaires que le pipeline, à trier et filtrer ; sur téléphone, une fiche par affaire. */
export function OpportunityList({ rows, sel, currency, scope, empty, ordered, onOpen, tools }: {
  rows: CrmOpportunity[]; sel: Selection<CrmOpportunity>; currency: string; scope: string; empty: string;
  ordered: (o: CrmOpportunity) => boolean; onOpen: (id: string) => void;
  /** Export : reçoit les lignes restées après les filtres de colonne. */
  tools: (rows: CrmOpportunity[]) => ReactNode;
}) {
  const { t } = useTranslation("crm");
  const { label } = useCrmLists();
  const status = (o: CrmOpportunity) => t(o.status === "archived" ? "opportunities.archived" : `detail.status_${o.status}`);
  return <LedgerList<CrmOpportunity> id="crm-opportunities" rows={rows} scope={scope} rowKey={(o) => o.id} rowTestId="crm-opportunity-row" label={t("opportunities.breadcrumb")}
    empty={empty} onRow={(o) => onOpen(o.id)} onFilter={sel.clear} tools={tools}
    heads={(_all, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map((o) => o.id)} label={t("contacts.select_page")} /> })}
    columns={[
      { key: "select", label: "", kind: "selection", pin: "start", render: (o) => <SelectCell sel={sel} id={o.id} label={t("shared.select_named", { name: o.name })} /> },
      text("name", t("shared.name"), (o) => o.name, { kind: "primary", cellClassName: "font-medium md:max-w-72",
        cell: (o) => <button type="button" className="text-left hover:underline focus-visible:underline [overflow-wrap:anywhere]">{o.name}</button> }),
      text("number", t("shared.number"), (o) => o.opportunity_number, { cellClassName: "font-mono md:whitespace-nowrap" }),
      text("customer", t("opportunities.customer_or_contact"), (o) => o.customer_name || o.contact_name),
      { key: "stage", label: t("shared.stage"), filter: "values", text: (o) => label("stage", o.stage), cell: (o) => <Badge variant="outline">{label("stage", o.stage)}</Badge> },
      text("owner", t("detail.owner"), (o) => o.owner_name, { filter: "values" }),
      { key: "amount", label: t("shared.amount"), ...RIGHT, text: (o) => `${opportunityAmount(o)} ${o.currency}`, sort: (o) => (o.amount_visible ? Number(o.base_amount ?? o.amount ?? 0) : null) },
      { key: "probability", label: t("shared.probability_pct"), ...RIGHT, text: (o) => formatNumber(o.probability), sort: (o) => o.probability },
      day("close", t("shared.expected_close"), (o) => o.expected_close_date),
      { key: "status", label: t("shared.status"), filter: "values", text: status, cell: (o) => <span className="flex flex-wrap items-center gap-1">{o.status !== "archived" && status(o)}<OpportunityFlags opportunity={o} ordered={ordered(o)} /></span> },
    ]}
    total={(list) => {
      const totals = pipelineTotals(list.filter((o) => o.status !== "archived"));
      return <div className="flex flex-wrap items-start justify-end gap-x-6 gap-y-1 border-t border-border bg-muted/30 px-4 py-3 text-sm" data-testid="crm-list-total">
        <span className="mr-auto font-semibold">{t("shared.total")}</span><PipelineAmount totals={totals} amount={totals.total} currency={currency} className="text-right font-semibold" />
      </div>;
    }} />;
}
