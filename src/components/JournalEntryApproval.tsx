import { useState } from "react";
import { Check, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlControlSettings } from "@/hooks/use-gl-controls";
import { useDecideJournalEntry, useSubmitJournalEntry, type JournalEntry } from "@/hooks/use-journal-data";
import { approvalLabel } from "@/lib/gl-labels";

import { tr } from "@/i18n";
/**
 * V361 — circuit d'approbation d'une écriture manuelle, dans le détail de l'écriture.
 * La base décide (seuil, droit, séparation des tâches) ; l'écran n'affiche que les actions possibles.
 */
export function JournalEntryApproval({ entry }: { entry: JournalEntry }) {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const { data: settings } = useGlControlSettings();
  const submit = useSubmitJournalEntry();
  const decide = useDecideJournalEntry();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  if (entry.source !== "manual") return null;
  const status = entry.approval_status ?? null;
  const isAuthor = user?.id === entry.created_by || user?.id === entry.submitted_by;
  const canApprove = (access?.permissions ?? []).includes("accounting.approve_entry") && !isAuthor;
  // Soumettre relève du droit de saisie (V498) ; approuver garde le sien.
  const canSubmit = (access?.permissions ?? []).includes("accounting.entry") && entry.status === "draft" && status !== "submitted" && Boolean(settings?.manual_approval);
  if (!status && !canSubmit) return null;

  return (
    <div className="rounded-md border border-border p-3 space-y-2" data-testid="je-approval">
      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("gl:approval.approbation")}</p>
      {status && <p className="text-sm font-medium" data-testid="je-approval-status">{approvalLabel(status)}</p>}
      {status === "rejected" && entry.approval_comment && <p className="text-xs text-muted-foreground">{tr("gl:approval.motif")} {entry.approval_comment}</p>}
      {status === "submitted" && isAuthor && <p className="text-xs text-muted-foreground">{tr("gl:approval.vous_etes_l_auteur_une_autre_personne")}</p>}
      <div className="flex flex-wrap gap-2">
        {canSubmit && (
          <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" data-testid="je-submit" disabled={submit.isPending}
            onClick={() => submit.mutate(entry.id)}>
            {submit.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
            {status === "rejected" ? tr("gl:approval.soumettre_a_nouveau") : tr("gl:approval.soumettre_a_approbation")}
          </Button>
        )}
        {status === "submitted" && canApprove && (
          <>
            <Button size="sm" className="h-7 text-[11px] gap-1" data-testid="je-approve" disabled={decide.isPending}
              onClick={() => decide.mutate({ entryId: entry.id, approve: true })}>
              {decide.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />} {tr("gl:approval.approuver_et_comptabiliser")}
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-[11px] gap-1" data-testid="je-reject" disabled={decide.isPending}
              onClick={() => { setReason(""); setRejecting(true); }}>
              <X className="w-3 h-3" /> {tr("gl:approval.rejeter")}
            </Button>
          </>
        )}
      </div>
      <Dialog open={rejecting} onOpenChange={setRejecting}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("gl:approval.rejeter_l_ecriture")} {entry.entry_number}</DialogTitle></DialogHeader>
          <label htmlFor="je-reject-reason" className="text-xs font-medium">{tr("gl:approval.motif_du_rejet")}</label>
          <Textarea id="je-reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRejecting(false)}>{tr("gl:approval.annuler")}</Button>
            <Button size="sm" data-testid="je-reject-confirm" disabled={!reason.trim() || decide.isPending}
              onClick={() => decide.mutate({ entryId: entry.id, approve: false, comment: reason.trim() }, { onSuccess: () => setRejecting(false) })}>
              {tr("gl:approval.rejeter")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
