import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useMyAccess } from "@/hooks/use-my-access";
import { usePurchaseRemainder } from "@/hooks/use-procurement-data";
import { isReceivable, type LineToReceive } from "@/lib/goods-receipt";
import { formatNumber } from "@/lib/locale-format";

/**
 * Reliquat d'une commande livrée en partie (V618 ; SAP « livraison terminée ») : le solder avec un motif, sur toutes les
 * lignes en attente ou sur certaines, ou le rouvrir. Une commande dont rien n'est reçu s'annule, elle ne se solde pas.
 */
export function PurchaseRemainder({ po, lines }: { po: { id: string; po_number: string; status: string }; lines: LineToReceive[] }) {
  const { t } = useTranslation("procurement");
  const { data: access } = useMyAccess();
  const run = usePurchaseRemainder();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [mode, setMode] = useState<null | "close" | "reopen">(null);
  const [reason, setReason] = useState("");
  const [skipped, setSkipped] = useState<string[]>([]);
  if (!(access?.permissions ?? []).includes("procurement.followup")) return null;

  const open = lines.filter((l) => l.remaining > 0);
  const closed = lines.filter((l) => Number(l.quantity_closed ?? 0) > 0);
  const chosen = open.filter((l) => !skipped.includes(l.id));
  const canClose = isReceivable(po.status) && open.length > 0 && lines.some((l) => l.received > 0);
  const canReopen = closed.length > 0 && (isReceivable(po.status) || po.status === "received");
  const start = (m: "close" | "reopen", el: HTMLButtonElement) => { trigger.current = el; setReason(""); setSkipped([]); setMode(m); };
  const btn = "h-6 text-[10px] max-md:min-h-11";

  return (
    <>
      {canClose && <Button size="sm" variant="ghost" className={btn} onClick={(e) => start("close", e.currentTarget)}>{t("remainder.close")}</Button>}
      {canReopen && <Button size="sm" variant="ghost" className={btn} onClick={(e) => start("reopen", e.currentTarget)}>{t("remainder.reopen")}</Button>}
      <Dialog open={mode !== null} onOpenChange={(o) => { if (!o) setMode(null); }}>
        <DialogContent className="max-w-md" returnFocusRef={trigger}>
          <DialogHeader>
            <DialogTitle className="text-sm">{t(mode === "reopen" ? "remainder.reopen_title" : "remainder.close_title", { po_number: po.po_number })}</DialogTitle>
            <DialogDescription className="text-xs">{t(mode === "reopen" ? "remainder.reopen_help" : "remainder.close_help")}</DialogDescription>
          </DialogHeader>
          <ul className="max-h-60 space-y-2 overflow-y-auto text-xs" data-testid="remainder-lines">
            {(mode === "reopen" ? closed : open).map((l) => (
              <li key={l.id} className="flex items-center gap-2">
                {mode === "close" && open.length > 1 && <Checkbox id={`rem-${l.id}`} checked={!skipped.includes(l.id)}
                  onCheckedChange={(c) => setSkipped((s) => (c ? s.filter((x) => x !== l.id) : [...s, l.id]))} />}
                <label htmlFor={`rem-${l.id}`} className="min-w-0 flex-1 break-words">{l.description}</label>
                <span className="tabular-nums">{formatNumber(mode === "reopen" ? Number(l.quantity_closed) : l.remaining)}</span>
              </li>
            ))}
          </ul>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="remainder-reason">{t("shared.reason_required")}</Label>
            <Textarea id="remainder-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setMode(null)}>{t("lifecycle.back")}</Button>
            <Button size="sm" disabled={!reason.trim() || run.isPending || (mode === "close" && chosen.length === 0)}
              onClick={() => mode && run.mutate({ action: mode, id: po.id, reason: reason.trim(), lineIds: chosen.map((l) => l.id) }, { onSuccess: () => setMode(null) })}>
              {t(mode === "reopen" ? "remainder.reopen" : "remainder.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
