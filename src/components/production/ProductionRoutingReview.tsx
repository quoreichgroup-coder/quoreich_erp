import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDate } from "@/lib/locale-format";
import { productionSiteToday, type ProductionRouting, type ProductionRoutingContext } from "@/lib/production";

interface Props {
  routing: ProductionRouting; context: ProductionRoutingContext; userId?: string; pending: boolean; error: string;
  returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: () => void; onRefresh: () => void;
  onAction: (action: "submit" | "approve" | "reject" | "reopen", data: Record<string, unknown>) => void;
}
export function ProductionRoutingReview({ routing: r, context, userId, pending, error, returnFocusRef, onClose, onRefresh, onAction }: Props) {
  const { t } = useTranslation("production");
  const today = productionSiteToday(r.site_timezone ?? "UTC");
  const initialFrom = r.valid_from || r.source?.valid_until || (r.source_bom_snapshot.valid_from > today ? r.source_bom_snapshot.valid_from : today);
  const end = r.valid_until || r.source_bom_snapshot.valid_until || "";
  const [from, setFrom] = useState(initialFrom);
  const [until, setUntil] = useState(end && end > initialFrom ? end : "");
  const [reason, setReason] = useState("");
  const dateError = !!(from && until && until <= from);
  const overlap = !!(r.source?.valid_from && from && (!until || r.source.valid_from < until)
    && (!r.source.valid_until || from < r.source.valid_until));
  const contributor = !!userId && (userId === r.created_by || userId === r.updated_by || userId === r.submitted_by
    || !!r.events?.some(e => e.actor_id === userId && ["create", "save", "revise", "submit"].includes(e.action)));
  const act = (action: "submit" | "approve" | "reject" | "reopen", data: Record<string, unknown> = {}) => {
    if (!pending) onAction(action, { id: r.id, row_version: r.row_version, ...data });
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent returnFocusRef={returnFocusRef} onEscapeKeyDown={e => { if (pending) e.preventDefault(); }} onPointerDownOutside={e => { if (pending) e.preventDefault(); }}>
      <DialogHeader><DialogTitle>{t("routingReview.title", { code: r.code, revision: r.revision, state: t(`state.${r.state}`) })}</DialogTitle>
        <DialogDescription>{t("independentReviewHint")}</DialogDescription></DialogHeader>
      {error && <div role="alert"><p>{error}</p><Button variant="outline" disabled={pending} onClick={onRefresh}>{t("routings.reload")}</Button></div>}
      <p>{r.item_name} · {r.site_name}</p>
      {r.source && <p>{t("routingReview.source", { code: r.source.code, revision: r.source.revision })}</p>}
      {r.state === "draft" ? <div className="space-y-3">
        <label className="block">{t("validFrom")}<Input type="date" value={from} disabled={pending} onChange={e => setFrom(e.target.value)} /></label>
        <label className="block">{t("validUntil")}<Input type="date" value={until} disabled={pending} onChange={e => setUntil(e.target.value)} aria-invalid={dateError} /></label>
        {dateError && <p role="alert">{t("invalidValidity")}</p>}
        <p className="text-sm text-muted-foreground">{t("routingReview.periodHint")}</p>
        {overlap && <p role="alert">{t("routingReview.overlap")}</p>}
      </div> : <p>{formatDate(r.valid_from)} → {r.valid_until ? formatDate(r.valid_until) : t("indefinite")}</p>}
      {r.state === "submitted" && contributor && <p role="note">{t("routingReview.contributor")}</p>}
      {r.operations.some(op => !op.resource_valid) && <p role="note">{t("routings.staleResource")}</p>}
      {["submitted", "rejected"].includes(r.state) && <label className="block">{t("reason")}<Input value={reason} maxLength={1000} disabled={pending} onChange={e => setReason(e.target.value)} /></label>}
      <DialogFooter><Button variant="outline" disabled={pending} onClick={onClose}>{t("close")}</Button>
        {r.state === "draft" && context.can_manage && <Button disabled={pending || !from || dateError || overlap || r.is_latest === false || r.operations.some(op => !op.resource_valid)}
          onClick={() => act("submit", { valid_from: from, valid_until: until || null })}>{t("submit")}</Button>}
        {r.state === "submitted" && context.can_approve && <>
          <Button variant="outline" disabled={pending || contributor || !reason.trim()} onClick={() => act("reject", { reason: reason.trim() })}>{t("reject")}</Button>
          <Button disabled={pending || contributor || r.operations.some(op => !op.resource_valid)} onClick={() => act("approve")}>{t("approve")}</Button></>}
        {r.state === "rejected" && context.can_manage && <Button disabled={pending || !reason.trim()} onClick={() => act("reopen", { reason: reason.trim() })}>{t("reopen")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
