import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import type { Selection } from "@/components/BulkSelection";
import { OpportunityFlags } from "@/components/crm/OpportunityFlags";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { useCrmLists, type CrmOpportunity } from "@/hooks/use-crm-data";
import { isClosedStage } from "@/lib/crm-lists";
import { opportunityAmount, pipelineTotals } from "@/lib/crm-roles";
import { formatDate } from "@/lib/locale-format";

/** Une colonne par étape ; une carte se glisse vers une autre étape. */
export function OpportunityBoard({ rows, sel, currency, canEdit, ordered, onOpen, onMove }: {
  rows: CrmOpportunity[]; sel: Selection<CrmOpportunity>; currency: string; canEdit: boolean;
  ordered: (o: CrmOpportunity) => boolean; onOpen: (id: string) => void; onMove: (o: CrmOpportunity, stage: string) => void;
}) {
  const { t } = useTranslation("crm");
  const { label, stageColumns } = useCrmLists();
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const grouped = useMemo(() => {
    const map = new Map<string, CrmOpportunity[]>(stageColumns(rows.map((o) => o.stage)).map((s) => [s, []]));
    rows.forEach((o) => map.get(o.stage)?.push(o));
    return map;
  }, [rows, stageColumns]);

  function drop(stage: string) {
    const opp = canEdit ? rows.find((o) => o.id === draggedId) : undefined;
    setDraggedId(null);
    if (opp && opp.stage !== stage) onMove(opp, stage);
  }

  return (
    <div className="w-full min-w-0 overflow-x-auto pb-2">
      <div className="grid w-max grid-flow-col auto-cols-[240px] gap-2 lg:w-full lg:auto-cols-[minmax(170px,1fr)]">
        {[...grouped].map(([stage, list]) => {
          // Une affaire archivée reste visible mais ne compte plus dans les totaux.
          const totals = pipelineTotals(list.filter((o) => o.status !== "archived"));
          return (
            <section key={stage} aria-label={label("stage", stage)} onDragOver={(e) => e.preventDefault()} onDrop={() => drop(stage)} className="bg-muted/40 rounded p-2 min-h-[300px]">
              <div className="flex flex-wrap items-center justify-between mb-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide">{label("stage", stage)}</span>
                <Badge variant="outline" className="text-[10px]">{list.length}</Badge>
              </div>
              <PipelineAmount totals={totals} amount={totals.total} currency={currency} className="mb-2 text-[10px] text-muted-foreground" />
              <div className="space-y-1.5">
                {list.map((o) => (
                  <Card key={o.id} draggable={canEdit && !isClosedStage(o.stage)} onDragStart={() => setDraggedId(o.id)} onClick={() => onOpen(o.id)}
                    className={`cursor-pointer hover:border-primary transition ${sel.has(o.id) ? "border-primary ring-1 ring-primary" : ""}`}>
                    <CardContent className="p-2 space-y-1">
                      <div className="flex items-start gap-1.5">
                        <Checkbox aria-label={t("shared.select_named", { name: o.name })} checked={sel.has(o.id)} onClick={(e) => e.stopPropagation()} onCheckedChange={() => sel.toggle(o.id)} className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left text-xs" onClick={(event) => { event.stopPropagation(); onOpen(o.id); }}>{o.name}</Button>
                          <div className="font-mono text-[10px] text-muted-foreground">{o.opportunity_number}</div>
                          {(o.customer_name || o.contact_name) && <div className="text-[10px] text-muted-foreground">{o.customer_name || o.contact_name}</div>}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between text-[10px]">
                        <span className="font-mono">{opportunityAmount(o)} {o.currency}</span>
                        <Badge variant="secondary" className="text-[9px]">{o.probability}%</Badge>
                      </div>
                      {o.expected_close_date && <div className="text-[10px] text-muted-foreground">→ {formatDate(o.expected_close_date)}</div>}
                      <OpportunityFlags opportunity={o} ordered={ordered(o)} />
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
