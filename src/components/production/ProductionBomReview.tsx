import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatDate } from "@/lib/locale-format";
import { productionSiteToday, type ProductionBom, type ProductionContext } from "@/lib/production";

interface Props {
  bom: ProductionBom; context: ProductionContext; userId?: string; pending: boolean; error: string;
  returnFocusRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void; onRefresh: () => void;
  onAction: (action: "submit" | "approve" | "reject" | "reopen", values: Record<string, unknown>) => void;
}

export function ProductionBomReview({ bom, context, userId, pending, error, returnFocusRef, onClose, onRefresh, onAction }: Props) {
  const { t } = useTranslation("production");
  const site = context.sites.find(value => value.id === bom.site_id);
  const today = productionSiteToday(site?.timezone || "UTC");
  const constraints = bom.review_constraints;
  const initialFrom = bom.valid_from || bom.source?.valid_until || (bom.source?.valid_from && bom.source.valid_from >= today ? "" : today);
  const inheritedFrom = initialFrom && constraints?.valid_from && initialFrom < constraints.valid_from ? constraints.valid_from : initialFrom;
  const [validFrom, setValidFrom] = useState(!bom.valid_from && inheritedFrom && constraints?.valid_until && inheritedFrom >= constraints.valid_until ? "" : inheritedFrom);
  const [validUntil, setValidUntil] = useState(bom.valid_until || constraints?.valid_until || "");
  const [reason, setReason] = useState("");
  const from = bom.state === "draft" ? validFrom : bom.valid_from;
  const dateError = Boolean(validFrom && validUntil && validUntil <= validFrom);
  const outsideChildren = Boolean(constraints?.children.length && (constraints.has_common_period === false
    || constraints.children.some(child => child.state !== "approved")
    || (constraints.valid_from && validFrom && validFrom < constraints.valid_from)
    || (constraints.valid_until && (!validUntil || validUntil > constraints.valid_until || (validFrom && validFrom >= constraints.valid_until)))));
  const contributed = Boolean(userId && (bom.created_by === userId || bom.updated_by === userId || bom.submitted_by === userId
    || bom.events?.some(event => event.actor_id === userId && ["create", "save", "revise"].includes(event.action))));
  const closesSource = Boolean(bom.source && from && (!bom.source.valid_until || from < bom.source.valid_until));
  const act = (action: "submit" | "approve" | "reject" | "reopen", values: Record<string, unknown> = {}) => {
    if (!pending) onAction(action, { id: bom.id, row_version: bom.row_version, ...values });
  };
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent returnFocusRef={returnFocusRef} onEscapeKeyDown={event => { if (pending) event.preventDefault(); }}
      onPointerDownOutside={event => { if (pending) event.preventDefault(); }}>
      <DialogHeader>
        <DialogTitle>{t("reviewTitle", { code: bom.code, revision: bom.revision, state: t(`state.${bom.state}`) })}</DialogTitle>
        <DialogDescription>{t("independentReviewHint")}</DialogDescription>
      </DialogHeader>
      {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p>
        <Button type="button" variant="outline" disabled={pending} onClick={onRefresh}>{t("reloadBom")}</Button>
      </div>}
      {bom.source && <p className="text-sm text-muted-foreground">{t("sourceRevision", { code: bom.source.code, revision: bom.source.revision })}</p>}
      {bom.state === "draft" ? <div className="space-y-3">
        <label className="block">{t("validFrom")}<Input type="date" value={validFrom} disabled={pending}
          onChange={event => setValidFrom(event.target.value)} /></label>
        <label className="block">{t("validUntil")}<Input type="date" value={validUntil} disabled={pending} aria-invalid={dateError}
          onChange={event => setValidUntil(event.target.value)} /></label>
        {dateError && <p role="alert" className="text-sm text-destructive">{t("invalidValidity")}</p>}
        <p className="text-sm text-muted-foreground">{t("validityHint")}</p>
        {!!constraints?.children.length && <section className="rounded border bg-muted p-3 text-sm space-y-2" aria-label={t("childValidityTitle")}>
          <p>{t("childValidityHint")}</p>
          <ul>{constraints.children.map(child => <li key={child.id}>{child.code} · {t("revision", { number: child.revision })} : {formatDate(child.valid_from)} → {child.valid_until ? formatDate(child.valid_until) : t("indefinite")}</li>)}</ul>
          {outsideChildren && <p role="alert">{t("outsideChildValidity")}</p>}
        </section>}
      </div> : <p className="text-sm">{bom.valid_from ? formatDate(bom.valid_from) : "—"} → {bom.valid_until ? formatDate(bom.valid_until) : t("indefinite")}</p>}
      {closesSource && bom.source && from && <p role="note" className="rounded border bg-muted p-3 text-sm">
        {t("replacementApprovalHint", { revision: bom.source.revision, date: formatDate(from) })}
      </p>}
      {bom.state === "submitted" && contributed && <p role="note" className="text-sm text-muted-foreground">{t("contributorCannotApprove")}</p>}
      {["submitted", "rejected"].includes(bom.state) && <label className="block">{t("reason")}
        <Input value={reason} disabled={pending} onChange={event => setReason(event.target.value)} />
      </label>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onClose}>{t("close")}</Button>
        {bom.state === "draft" && context.can_manage && <Button type="button" disabled={pending || !validFrom || dateError || outsideChildren || bom.is_latest === false}
          onClick={() => act("submit", { valid_from: validFrom, valid_until: validUntil || null })}>{t("submit")}</Button>}
        {bom.state === "submitted" && context.can_approve && <>
          <Button type="button" variant="outline" disabled={pending || contributed || !reason.trim()}
            onClick={() => act("reject", { reason: reason.trim() })}>{t("reject")}</Button>
          <Button type="button" disabled={pending || contributed} onClick={() => act("approve")}>{t("approve")}</Button>
        </>}
        {bom.state === "rejected" && context.can_manage && <Button type="button" disabled={pending || !reason.trim()}
          onClick={() => act("reopen", { reason: reason.trim() })}>{t("reopen")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
