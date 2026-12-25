import { useState } from "react";
import { FieldSelect, formatDate, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { ReasonDialog } from "@/components/maintenance/orders/OrderDialogs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMaintenanceRead } from "@/hooks/use-maintenance";
import { tr } from "@/i18n";
import { personName, type MaintenanceOrder } from "@/lib/maintenance";
import { moveLabel, placeText, returnLines, returnRows, type PartMove, type PartMoves, type ReturnEntry } from "@/lib/maintenance-part-moves";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:part_moves.${key}`, values);

/** Mouvements de pièces de l'ordre, la dernière en tête, avec « Annuler la sortie » là où c'est encore possible. */
export function PartMovesSection({ tenantId, order, canExecute, busy, onCancelIssue }: {
  tenantId: string; order: MaintenanceOrder; canExecute: boolean; busy: boolean; onCancelIssue: (issueId: string, reason: string) => Promise<boolean>;
}) {
  const any = (order.issues ?? []).length > 0;
  const query = useMaintenanceRead<PartMoves>(tenantId, "read_part_moves", { id: order.id }, any);
  const [cancelling, setCancelling] = useState<PartMove | null>(null);
  if (!any) return null;
  const moves = query.data?.moves ?? [];
  return <div id="eam-order-sec-moves" className="scroll-mt-24"><Section title={t("title")}>
    <LoadError query={query} />
    {query.data && <LinesTable label={t("title")} testId="eam-order-part-moves" empty={t("none")}
      columns={[{ label: tr("maintenance:ui.part"), primary: true }, { label: t("date_by") }, { label: t("kind"), wide: true }, { label: t("place"), wide: true },
        { label: tr("maintenance:ui.quantity"), numeric: true }]}
      rows={moves.map((m) => ({ key: m.id, cells: [<>{m.item_code} {m.item_name}</>,
        <><span className="whitespace-nowrap">{formatDate(m.movement_date)}</span><div className="text-xs text-muted-foreground">{personName(m.by)}</div></>,
        <>{moveLabel(m)}{m.cancelled && <Badge variant="outline" className="ml-1">{t("cancelled")}</Badge>}
          {m.reason && <div className="text-xs text-muted-foreground">{m.reason}</div>}
          {canExecute && m.cancellable && <div className="mt-1"><Button size="sm" variant="outline" disabled={busy} className="max-md:min-h-11" onClick={() => setCancelling(m)}>
            {t("cancel_issue")}<span className="sr-only"> {m.item_code}</span></Button></div>}</>,
        placeText(m), formatQuantity(m.quantity)] }))} />}
    {cancelling && <ReasonDialog title={t("cancel_title", { quantity: formatQuantity(cancelling.quantity), item: cancelling.item_code })} busy={busy} maxLength={500}
      help={t("cancel_help")} onClose={() => setCancelling(null)}
      onSubmit={async (reason) => { if (await onCancelIssue(cancelling.id, reason)) setCancelling(null); }} />}
  </Section></div>;
}

/** Retour de pièces non utilisées : une ligne par lot, des cases pour les numéros de série, et l'emplacement si le dépôt en gère. */
export function ReturnDialog({ tenantId, order, busy, onClose, onSubmit }: {
  tenantId: string; order: MaintenanceOrder; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const query = useMaintenanceRead<PartMoves>(tenantId, "read_part_moves", { id: order.id });
  const [entries, setEntries] = useState<Record<string, ReturnEntry>>({});
  const [reason, setReason] = useState("");
  const rows = returnRows(order.materials, query.data?.returnable ?? []);
  const set = (key: string, change: ReturnEntry) => setEntries((old) => ({ ...old, [key]: { ...old[key], ...change } }));
  const lines = returnLines(rows, entries);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent data-testid="eam-return-dialog">
      <DialogHeader><DialogTitle>{tr("maintenance:transactions.retourner_des_pieces_au_stock")}</DialogTitle>
        <DialogDescription>{t("return_help")}</DialogDescription></DialogHeader>
      <LoadError query={query} />
      <div className="space-y-4">
        {rows.map((r) => <fieldset key={r.key} className="space-y-2 border-b pb-3 last:border-b-0">
          <legend className="text-sm font-medium">{r.material.item_code} {r.material.item_name}{r.note && <span className="font-normal text-muted-foreground"> · {r.note}</span>}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {r.serials.length > 0 ? <div className="space-y-1">
              <p className="text-sm">{t("serials_back")}</p>
              {r.serials.map((s) => <label key={s} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm max-md:min-h-11">
                <Checkbox checked={entries[r.key]?.serials?.includes(s) ?? false} onCheckedChange={(on) => set(r.key, {
                  serials: on === true ? [...(entries[r.key]?.serials ?? []), s] : (entries[r.key]?.serials ?? []).filter((x) => x !== s) })} />
                <span className="font-mono text-xs">{s}</span></label>)}
            </div> : <div className="space-y-1">
              <Label htmlFor={`eam-return-${r.key}`}>{t("quantity_back", { max: formatQuantity(r.max) })}</Label>
              <Input id={`eam-return-${r.key}`} inputMode="decimal" value={entries[r.key]?.quantity ?? ""} onChange={(e) => set(r.key, { quantity: e.target.value })} />
            </div>}
            {r.bins.length > 0 && <FieldSelect id={`eam-return-bin-${r.key}`} label={t("bin_back")} value={entries[r.key]?.bin ?? ""} placeholder={t("bin_usual")}
              onChange={(bin) => set(r.key, { bin })} options={r.bins.map((b) => ({ value: b.id, label: b.code }))} />}
          </div>
        </fieldset>)}
        <div className="space-y-1"><Label htmlFor="eam-return-reason">{t("reason_optional")}</Label>
          <Input id="eam-return-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
      </div>
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.annuler")}</GuardedCancel>
        <Button disabled={busy || !lines} onClick={() => onSubmit({ lines, ...(reason.trim() ? { reason: reason.trim() } : {}) })}>{tr("maintenance:transactions.retourner")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
