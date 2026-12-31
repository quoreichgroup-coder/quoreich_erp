import { budgetCanBlock, isMissingBudget } from "@/lib/budget-warning";
import { useTranslation } from "react-i18next";
import { appPrompt, appConfirm } from "@/lib/app-dialogs";
import { useBudgetControlSettings, useBudgetOverrideDocument } from "@/hooks/use-budget-control";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useMyDelegatedApprovals } from "@/hooks/use-approval-delegations";
import { useMemberName } from "@/hooks/use-member-name";
import { decisionAuthority, wroteDocument } from "@/lib/approval-separation";
import {
  useApproveStep, useCancelProcurement, useDeleteProcurementDraft, useProcurementSettings, useRecallProcurement, useRejectStep, useSubmitProcurement,
  type ProcurementDocType,
} from "@/hooks/use-procurement-data";

/**
 * Actions d'une pièce d'achat selon son statut et selon la personne qui la regarde (V39) :
 * brouillon ou rejetée → Modifier, Soumettre, Supprimer ; soumise → niveau en cours, et pour un
 * tiers habilité Approuver / Rejeter ; approuvée → Annuler (tant que rien n'est reçu ou converti).
 * L'écran ne fait que proposer : la base applique les seuils, l'ordre et la séparation des tâches.
 */
export function ProcurementLifecycleActions({ docType, doc, approvals, onEdit, extra, guidance = false }: {
  docType: ProcurementDocType;
  doc: any;
  approvals: any[];
  onEdit: (trigger: HTMLButtonElement) => void;
  extra?: React.ReactNode;
  guidance?: boolean;
}) {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const submit = useSubmitProcurement();
  const approve = useApproveStep();
  const reject = useRejectStep();
  const cancel = useCancelProcurement();
  const recall = useRecallProcurement();
  const { data: settings } = useProcurementSettings();
  const remove = useDeleteProcurementDraft();
  const [reason, setReason] = useState<null | "reject" | "cancel">(null);
  const [text, setText] = useState("");
  const reasonTrigger = useRef<HTMLButtonElement | null>(null);

  const creator = docType === "PR" ? doc.requested_by : doc.created_by;
  const isCreator = !!user && user.id === creator;
  const pending = approvals
    .filter((a) => a.doc_id === doc.id && a.status === "pending")
    .sort((a, b) => a.level_order - b.level_order)[0];
  const { data: delegated } = useMyDelegatedApprovals();
  const memberName = useMemberName();
  const wrote = wroteDocument(settings?.approval_separation, user?.id, creator, doc.edited_by);
  const authority = pending ? decisionAuthority({ userId: user?.id, permissions: access?.permissions ?? [], delegated, kind: docType, level: pending.level_order,
    rule: settings?.approval_separation, author: creator, editors: doc.edited_by, steps: approvals.filter((a) => a.doc_id === doc.id) }) : null;
  const canDecide = authority !== null;
  // Même droit que la base (V416) : sans lui, modifier, soumettre et supprimer seraient refusés.
  const canWrite = (access?.permissions ?? []).includes(docType === "PR" ? "procurement.requisition" : "procurement.order");
  const s = doc.status as string;
  const btn = "h-6 text-[10px]";
  const overrideBudget = useBudgetOverrideDocument();
  const { data: budgetSettings } = useBudgetControlSettings();
  // Dérogation utile seulement si le contrôle bloque (en avertissement, la pièce passe déjà).
  const canOverride = budgetCanBlock(budgetSettings) && (access?.permissions ?? []).includes("budget.override") && !doc.budget_override_reason
    && ["draft", "rejected", "pending_approval"].includes(s);

  return (
    <>
      {doc.budget_warning && (
        <span className="text-[10px] text-warning" data-testid="budget-warning" title={doc.budget_warning}>{t(isMissingBudget(doc.budget_warning) ? "lifecycle.budget_missing" : "lifecycle.budget_exceeded")}{doc.budget_override_reason ? t("lifecycle.authorised") : ""}</span>
      )}
      {canOverride && !guidance && (
        <Button size="sm" variant="ghost" className={btn} disabled={overrideBudget.isPending}
          onClick={async () => { const r = (await appPrompt(t("lifecycle.reason_authorising_budget_overrun"))); if (r && r.trim()) overrideBudget.mutate({ docType, id: doc.id, reason: r.trim() }); }}>{t("lifecycle.authorise_overrun")}</Button>
      )}
      {canWrite && (s === "draft" || s === "rejected") && (
        <>
          {(!guidance || s === "rejected") && <Button size="sm" variant={guidance ? "default" : "ghost"} className={btn} onClick={event => onEdit(event.currentTarget)}>{guidance ? t("lifecycle.correct_document") : t("lifecycle.edit")}</Button>}
          {(!guidance || s === "draft") && <Button size="sm" variant={guidance ? "default" : "ghost"} className={guidance ? btn : `${btn} text-primary`} disabled={submit.isPending}
            onClick={() => submit.mutate({ docType, id: doc.id })}>{guidance ? t("lifecycle.submit_for_approval") : t("shared.submit")}</Button>}
          {!guidance && <Button size="sm" variant="ghost" className={`${btn} text-destructive`} disabled={remove.isPending}
            onClick={async () => { if ((await appConfirm(t("lifecycle.delete_this_document")))) remove.mutate({ docType, id: doc.id }); }}>{t("shared.delete")}</Button>}
        </>
      )}
      {s === "pending_approval" && pending && (
        <>
          <span className="text-[10px] text-muted-foreground" data-testid="approval-level">
            {pending.level_label}{isCreator ? t("lifecycle.you_are_the_author") : wrote ? t("lifecycle.you_edited_it") : ""}
            {canDecide && authority !== user?.id ? t("lifecycle.on_behalf_of", { name: memberName(authority) }) : ""}
          </span>
          {isCreator && <Button size="sm" variant={guidance ? "outline" : "ghost"} className={btn} disabled={recall.isPending}
            onClick={async () => { if (await appConfirm(t("lifecycle.recall_q"))) recall.mutate({ docType, id: doc.id }); }}>{t("lifecycle.recall")}</Button>}
          {canDecide && (
            <>
              <Button size="sm" variant={guidance ? "default" : "ghost"} className={guidance ? btn : `${btn} text-success`} disabled={approve.isPending}
                onClick={() => approve.mutate({ id: pending.id })}>{t("shared.approve")}</Button>
              {!guidance && <Button size="sm" variant="ghost" className={`${btn} text-destructive`}
                onClick={event => { reasonTrigger.current = event.currentTarget; setText(""); setReason("reject"); }}>{t("shared.reject")}</Button>}
            </>
          )}
        </>
      )}
      {!guidance && (s === "approved" || s === "ordered" || s === "pending_approval") && !(docType === "PR" && doc.po_id) && (
        <Button size="sm" variant="ghost" className={btn} onClick={event => { reasonTrigger.current = event.currentTarget; setText(""); setReason("cancel"); }}>{t("common:actions.cancel")}</Button>
      )}
      {extra}

      <Dialog open={reason !== null} onOpenChange={(o) => { if (!o) setReason(null); }}>
        <DialogContent className="max-w-md" returnFocusRef={reasonTrigger}>
          <DialogHeader>
            <DialogTitle className="text-sm">{reason === "reject" ? t("lifecycle.reject_document") : t("lifecycle.cancel_document")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="lifecycle-reason">{t("shared.reason_required")}</Label>
            <Textarea id="lifecycle-reason" value={text} onChange={(e) => setText(e.target.value)} rows={3} />
          </div>
          <DialogFooter>
            <Button size="sm" variant="outline" onClick={() => setReason(null)}>{t("lifecycle.back")}</Button>
            <Button size="sm" variant="destructive" disabled={!text.trim() || reject.isPending || cancel.isPending}
              onClick={() => {
                const done = { onSuccess: () => setReason(null) };
                if (reason === "reject" && pending) reject.mutate({ id: pending.id, comment: text.trim() }, done);
                else cancel.mutate({ docType, id: doc.id, reason: text.trim() }, done);
              }}>
              {reason === "reject" ? t("shared.reject") : t("lifecycle.cancel_document")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
