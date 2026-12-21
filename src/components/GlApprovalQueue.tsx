import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { JournalEntryApproval } from "@/components/JournalEntryApproval";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useGlControlSettings } from "@/hooks/use-gl-controls";
import { AFTER_DECISION, decideJournalEntry, useJournalEntries, type JournalEntry } from "@/hooks/use-journal-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { tr } from "@/i18n";
import { appPrompt } from "@/lib/app-dialogs";
import { approvalQueue, canDecide, totalDebit, type ApprovalFilter } from "@/lib/gl-approval";
import { entryStatusLabel } from "@/lib/gl-labels";
import { formatDate, formatNumber } from "@/lib/locale-format";

const entryId = (e: JournalEntry) => e.id;
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/**
 * V361 — écritures manuelles soumises à approbation, réunies en une liste. Chaque écriture garde sa propre
 * décision (décision G-11 : pas de statut de lot) ; l'action groupée appelle la même fonction, pièce par pièce.
 */
export function GlApprovalQueue() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const { data: settings } = useGlControlSettings();
  const { data: entries = [], isPending, error } = useJournalEntries();
  const { data: profiles = [] } = useTenantProfiles();
  const bulk = useBulkRun();
  const [filter, setFilter] = useState<ApprovalFilter>("submitted");
  const [openId, setOpenId] = useState<string | null>(null);

  const permissions = access?.permissions ?? [];
  const rows = useMemo(() => approvalQueue(entries, filter), [entries, filter]);
  const sel = useSelection<JournalEntry>(rows, entryId);
  const decidable = (e: JournalEntry) => canDecide(e, user?.id, permissions);
  const chosen = sel.chosen.filter(decidable).map(entryId);
  // Relue dans la liste à jour : la fenêtre suit la décision qui vient d'être prise.
  const opened = entries.find((e) => e.id === openId) ?? null;

  const nameOf = (id?: string | null) => profiles.find((p) => p.id === id)?.full_name || "—";

  const decide = (approve: boolean, comment?: string) => bulk.mutate({
    ids: chosen, invalidate: AFTER_DECISION,
    done: tr(approve ? "gl:approval.ecriture_s_approuvee_s" : "gl:approval.ecriture_s_rejetee_s"),
    run: async (id) => { await decideJournalEntry({ entryId: id, approve, comment }); },
  }, { onSuccess: sel.clear });

  return (
    <div className="space-y-3" data-testid="gl-approval-queue">
      {settings && !settings.manual_approval && (
        <p className="rounded-md border border-border bg-muted/30 p-3 text-xs" data-testid="gl-approval-off">
          {tr("gl:approval.approbation_desactivee")}{" "}
          <Link className="text-primary underline" to="/journal/settings?tab=controls">{tr("gl:approval.ouvrir_les_parametres")}</Link>
        </p>
      )}
      <select aria-label={tr("gl:approval.etat")} className="h-8 px-2 rounded-md border border-input bg-background text-xs"
        value={filter} onChange={(e) => { setFilter(e.target.value as ApprovalFilter); sel.clear(); }}>
        <option value="submitted">{tr("gl:approval.en_attente")}</option>
        <option value="rejected">{tr("gl:approval.rejetees")}</option>
      </select>
      <div className="rounded-md border border-border overflow-x-auto">
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-approval">
          <BulkButton count={chosen.length} label={tr("gl:approval.approuver_et_comptabiliser")} disabled={bulk.isPending} onClick={() => decide(true)} />
          <BulkButton count={chosen.length} label={tr("gl:approval.rejeter")} danger disabled={bulk.isPending}
            onClick={async () => {
              const reason = (await appPrompt(tr("gl:approval.motif_du_rejet")))?.trim();
              if (reason) decide(false, reason);
            }} />
        </BulkBar>
        <Table aria-label={tr("gl:approval.ecritures_a_approuver")} className="text-xs">
          <TableHeader>
            <TableRow>
              <SelectAllHead sel={sel} pageIds={rows.filter(decidable).map(entryId)} label={tr("gl:approval.tout_selectionner")} />
              <TableHead>{tr("gl:approval.ecriture")}</TableHead><TableHead>{tr("gl:approval.date")}</TableHead>
              <TableHead>{tr("gl:approval.libelle")}</TableHead><TableHead>{tr("gl:approval.soumise_par")}</TableHead><TableHead className="text-right">{tr("gl:approval.montant")}</TableHead>
              <TableHead>{tr("gl:approval.etat")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isPending ? (
              <TableRow><TableCell colSpan={7} className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></TableCell></TableRow>
            ) : error ? (
              <TableRow><TableCell colSpan={7} className="p-6 text-center text-destructive">{(error as Error).message}</TableCell></TableRow>
            ) : rows.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="p-6 text-center text-muted-foreground">{tr("gl:approval.aucune_ecriture")}</TableCell></TableRow>
            ) : rows.map((e) => (
              <TableRow key={e.id} data-testid="gl-approval-row">
                {decidable(e) ? <SelectCell sel={sel} id={e.id} label={tr("gl:approval.selectionner", { n: e.entry_number })} /> : <TableCell className="w-8" />}
                <TableCell><Button type="button" variant="link" className="h-auto min-h-11 p-0 font-mono text-xs md:min-h-0" onClick={() => setOpenId(e.id)}>{e.entry_number}</Button></TableCell>
                <TableCell className="tabular-nums">{formatDate(e.entry_date)}</TableCell>
                <TableCell className="min-w-40">
                  {e.description ?? "—"}
                  {e.approval_status === "rejected" && e.approval_comment && <p className="text-muted-foreground">{tr("gl:approval.motif")} {e.approval_comment}</p>}
                  {e.approval_status === "submitted" && (user?.id === e.created_by || user?.id === e.submitted_by)
                    && <p className="text-muted-foreground">{tr("gl:approval.vous_etes_l_auteur_une_autre_personne")}</p>}
                </TableCell>
                <TableCell>{nameOf(e.submitted_by)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(totalDebit(e))}</TableCell>
                <TableCell><StatusBadge status={e.approval_status === "rejected" ? "warning" : "info"} label={entryStatusLabel(e)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Dialog open={!!opened} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        {opened && (
          <DialogContent className="max-w-3xl">
            <DialogHeader><DialogTitle className="text-sm">{tr("gl:approval.ecriture")} {opened.entry_number} · {formatDate(opened.entry_date)}</DialogTitle></DialogHeader>
            {opened.description && <p className="text-xs">{opened.description}</p>}
            <div className="overflow-x-auto">
              <Table aria-label={tr("gl:approval.lignes")} className="text-xs">
                <TableHeader><TableRow>
                  <TableHead>{tr("gl:approval.compte")}</TableHead><TableHead>{tr("gl:approval.libelle")}</TableHead>
                  <TableHead className="text-right">{tr("gl:approval.debit")}</TableHead><TableHead className="text-right">{tr("gl:approval.credit")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {opened.lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>{l.account ? `${l.account.code} ${l.account.name}` : "—"}</TableCell><TableCell>{l.description ?? ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{Number(l.debit) ? fmt(Number(l.debit)) : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{Number(l.credit) ? fmt(Number(l.credit)) : ""}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <JournalEntryApproval entry={opened} />
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
