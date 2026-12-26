import { useState, type ReactNode } from "react";
import { LinesTable } from "@/components/maintenance/common/lines";
import { formatHours, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMaintenanceOrder } from "@/hooks/use-maintenance";
import { returnable, type MaintenanceOrder } from "@/lib/maintenance";
import { tr } from "@/i18n";

export interface PartTab { key: string; label: string; count?: number; content: ReactNode }

/** Onglets d'une fiche ou d'un panneau, avec leur nombre de lignes. Au téléphone, la barre défile sans élargir la page. */
export function PartTabs({ label, tabs, value, onValueChange, testId }: {
  label: string; tabs: PartTab[]; value?: string; onValueChange?: (key: string) => void; testId?: string;
}) {
  const [own, setOwn] = useState(tabs[0].key);
  const current = value ?? own;
  return <Tabs value={tabs.some((x) => x.key === current) ? current : tabs[0].key} onValueChange={onValueChange ?? setOwn} data-testid={testId}>
    <TabsList aria-label={label} className="h-auto max-w-full justify-start overflow-x-auto">
      {tabs.map((x) => <TabsTrigger key={x.key} value={x.key} className="shrink-0 gap-2 max-md:min-h-11">{x.label}
        {x.count !== undefined && <Badge variant={x.count > 0 ? "secondary" : "outline"}>{x.count}</Badge>}</TabsTrigger>)}
    </TabsList>
    {tabs.map((x) => <TabsContent key={x.key} value={x.key} className="space-y-4">{x.content}</TabsContent>)}
  </Tabs>;
}

/** Opérations et composants d'un ordre, en lecture : l'essentiel à vue pendant une correction. */
export function orderLineTabs(o: MaintenanceOrder, more?: ReactNode): PartTab[] {
  return [
    { key: "operations", label: tr("maintenance:transactions.operations"), count: o.operations.length, content: <>
      <LinesTable label={tr("maintenance:transactions.operations")} empty={tr("maintenance:order_sections.no_operation")}
        columns={[{ label: tr("maintenance:ui.operation"), primary: true }, { label: tr("maintenance:ui.center") }, { label: tr("maintenance:ui.planned"), numeric: true }, { label: tr("maintenance:ui.actual"), numeric: true }]}
        rows={o.operations.map((op) => ({ key: op.id, cells: [`${op.seq}. ${op.description}`, op.work_center_code ?? "—", formatHours(op.planned_hours), formatHours(op.actual_hours)] }))} />{more}</> },
    { key: "components", label: tr("maintenance:order_sections.components"), count: o.materials.length, content: <>
      <LinesTable label={tr("maintenance:order_sections.components")} empty={tr("maintenance:transactions.aucune_piece_prevue")}
        columns={[{ label: tr("maintenance:ui.part"), primary: true }, { label: tr("maintenance:transactions.depot") }, { label: tr("maintenance:ui.planned"), numeric: true }, { label: tr("maintenance:ui.issued"), numeric: true }]}
        rows={o.materials.map((m) => ({ key: m.id, cells: [`${m.item_code} ${m.item_name}`, m.warehouse_name, formatQuantity(m.planned_quantity), formatQuantity(returnable(m))] }))} />{more}</> },
  ];
}

/** Même lecture depuis un avis : ses opérations et ses composants vivent dans l'ordre créé pour lui. */
export function useNoticeOrderTabs(tenantId: string, orderId: string | null | undefined): PartTab[] {
  const order = useMaintenanceOrder(tenantId, orderId ?? null);
  if (order.data) return orderLineTabs(order.data);
  const content = !orderId ? <p className="text-sm text-muted-foreground">{tr("maintenance:order_sections.no_order")}</p>
    : order.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:transactions.chargement")}</p> : <LoadError query={order} />;
  return [{ key: "operations", label: tr("maintenance:transactions.operations"), content }, { key: "components", label: tr("maintenance:order_sections.components"), content }];
}
