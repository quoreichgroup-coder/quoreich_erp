import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Table } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { useMaintenanceGlReconciliation, useEntryMaintenanceOrders } from "@/hooks/use-gl-controls";
import { useMyAccess } from "@/hooks/use-my-access";
import { useActiveModules } from "@/hooks/use-active-modules";
import { gapOf, rowState, rowsToExplain, totals } from "@/lib/maintenance-gl";
import { formatNumber } from "@/lib/locale-format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = () => { const d = new Date(); return iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), 1))); };

/**
 * Même règle que la base : module Maintenance actif dans la société, et administrateur ou titulaire d'un droit
 * maintenance (décision D-D). Sans cela le bloc et le lien ne s'affichent pas, et aucune requête ne part.
 */
function useCanSeeMaintenance() {
  const { data } = useMyAccess();
  const { data: modules } = useActiveModules();
  return Boolean(data && modules?.includes("Maintenance")
    && (data.roles.includes("admin") || data.permissions.some((p) => p.startsWith("maintenance."))));
}

/**
 * Concordance du coût réel des ordres de maintenance avec le grand livre, par nature (V478, audit 65 D8).
 * Les écarts dus à un réglage (main-d'œuvre non comptabilisée, inventaire intermittent) sont nommés, pas signalés en anomalie.
 */
export function MaintenanceGlConcordance() {
  const allowed = useCanSeeMaintenance();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(iso(new Date()));
  const q = useMaintenanceGlReconciliation(from, to, allowed);
  if (!allowed) return null;
  const rows = q.data ?? [];
  const detail = rowsToExplain(rows);
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.maint_title")} data-testid="maintenance-gl-concordance">
      <div className="p-3 border-b border-border space-y-2">
        <h3 className="text-sm font-medium">{tr("gl:control.maint_title")}</h3>
        <p className="text-[11px] text-muted-foreground">{tr("gl:control.maint_hint")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs text-muted-foreground" htmlFor="maint-recon-from">{tr("gl:control.maint_from")}</label>
          <Input id="maint-recon-from" type="date" className="h-8 w-40 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="text-xs text-muted-foreground" htmlFor="maint-recon-to">{tr("gl:control.maint_to")}</label>
          <Input id="maint-recon-to" type="date" className="h-8 w-40 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      {from > to ? <p className="p-4 text-xs text-destructive" role="alert">{tr("gl:control.maint_bad_period")}</p>
        : q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <p className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</p>
        : rows.length === 0 ? <p className="p-4 text-xs text-muted-foreground" data-testid="maintenance-gl-empty">{tr("gl:control.maint_empty")}</p>
        : (
          <>
            <div className="overflow-x-auto">
              <Table aria-label={tr("gl:control.maint_title")} className="w-full text-xs" data-testid="maintenance-gl-totals">
                <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="px-3 py-2 text-left">{tr("gl:control.maint_nature")}</th>
                  <th className="text-right">{tr("gl:control.maint_orders")}</th><th className="text-right">{tr("gl:control.grand_livre")}</th>
                  <th className="text-right">{tr("gl:control.maint_pending")}</th><th className="text-right">{tr("gl:control.maint_other_period")}</th>
                  <th className="text-right pr-3">{tr("gl:control.ecart")}</th>
                </tr></thead>
                <tbody>
                  {totals(rows).map((t) => (
                    <tr key={t.nature} data-testid={`maintenance-gl-total-${t.nature}`} className="border-b border-border/50">
                      <td className="px-3 py-2">{tr(`gl:control.maint_nature_${t.nature}`)}
                        {t.unvalued_hours !== 0 && <span className="ml-2 text-muted-foreground">{tr("gl:control.maint_unvalued", { hours: fmt(t.unvalued_hours) })}</span>}</td>
                      <td className="text-right tabular-nums">{fmt(t.order_amount)}</td><td className="text-right tabular-nums">{fmt(t.gl_amount)}</td>
                      <td className="text-right tabular-nums">{fmt(t.pending_amount)}</td><td className="text-right tabular-nums">{fmt(t.other_period_amount)}</td>
                      <td className={cn("text-right tabular-nums pr-3", t.gap !== 0 && "font-medium")}>{fmt(t.gap)}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            {detail.length === 0 ? <p className="p-3 text-xs text-success" data-testid="maintenance-gl-all-ok">{tr("gl:control.maint_all_ok")}</p> : (
              <div className="overflow-x-auto border-t border-border">
                <Table aria-label={tr("gl:control.maint_detail")} className="w-full text-xs" data-testid="maintenance-gl-detail">
                  <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                    <th className="px-3 py-2 text-left">{tr("gl:control.maint_order")}</th><th className="text-left">{tr("gl:control.maint_nature")}</th>
                    <th className="text-right">{tr("gl:control.ecart")}</th><th className="text-left pl-3">{tr("gl:control.etat")}</th>
                    <th className="text-left">{tr("gl:control.explication")}</th>
                  </tr></thead>
                  <tbody>
                    {detail.map((r) => (
                      <tr key={`${r.order_id}-${r.nature}`} data-testid="maintenance-gl-row" className="border-b border-border/50">
                        <td className="px-3 py-2 font-mono">{r.order_number}</td><td>{tr(`gl:control.maint_nature_${r.nature}`)}</td>
                        <td className="text-right tabular-nums">{fmt(gapOf(r))}</td>
                        <td className="pl-3">{rowState(r) === "anomaly"
                          ? <StatusBadge status="warning" label={tr("gl:control.maint_state_anomaly")} />
                          : <StatusBadge status="info" label={tr("gl:control.maint_state_expected")} />}</td>
                        <td className="text-muted-foreground max-w-[26rem]">{tr(`gl:control.maint_reason_${r.reason}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </>
        )}
    </section>
  );
}

/** Ordres de maintenance liés à une écriture (audit 65 D10). Rien n'est montré sans accès à la Maintenance. */
export function EntryMaintenanceOrders({ entryId }: { entryId: string | null | undefined }) {
  // Montré sous l'écriture d'une facture, dans des écrans qui ne chargent pas ces libellés.
  useTranslation("gl");
  const allowed = useCanSeeMaintenance();
  const q = useEntryMaintenanceOrders(allowed ? entryId : null);
  if (!q.data?.length) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="entry-maintenance-orders">
      {tr("gl:control.maint_entry_orders")}{" "}
      {q.data.map((o, i) => (
        <span key={`${o.order_id}-${o.nature}`}>{i > 0 && ", "}
          <span className="font-mono text-foreground">{o.order_number}</span> ({tr(`gl:control.maint_nature_${o.nature}`)})</span>
      ))}
    </p>
  );
}
