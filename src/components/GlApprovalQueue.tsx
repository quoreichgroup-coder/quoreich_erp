import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { JournalEntryApproval } from "@/components/JournalEntryApproval";
import { useGrid } from "@/components/maintenance/common/grid";
import { amount, ClearGrid, day, LedgerTable, useLedgerPage } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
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

  const grid = useGrid<JournalEntry>("gl-approval", [
    { key: "select", label: "", kind: "selection", pin: "start", render: (e) => decidable(e)
      ? <SelectCell sel={sel} id={e.id} label={tr("gl:approval.selectionner", { n: e.entry_number })} /> : <TableCell className="w-8 max-md:hidden" /> },
    { key: "entry", label: tr("gl:approval.ecriture"), kind: "primary", text: (e) => e.entry_number,
      cell: (e) => <Button type="button" variant="link" className="h-auto min-h-11 p-0 font-mono text-xs md:min-h-0" onClick={() => setOpenId(e.id)}>{e.entry_number}</Button> },
    day("date", tr("gl:approval.date"), (e) => e.entry_date),
    { key: "label", label: tr("gl:approval.libelle"), wide: true, cellClassName: "min-w-40", text: (e) => e.description, cell: (e) => <>
      {e.description ?? "—"}
      {e.approval_status === "rejected" && e.approval_comment && <p className="text-muted-foreground">{tr("gl:approval.motif")} {e.approval_comment}</p>}
      {e.approval_status === "submitted" && (user?.id === e.created_by || user?.id === e.submitted_by)
        && <p className="text-muted-foreground">{tr("gl:approval.vous_etes_l_auteur_une_autre_personne")}</p>}</> },
    { key: "author", label: tr("gl:approval.soumise_par"), filter: "values", text: (e) => nameOf(e.submitted_by), cell: (e) => nameOf(e.submitted_by) },
    amount("amount", tr("gl:approval.montant"), totalDebit),
    { key: "state", label: tr("gl:approval.etat"), filter: "values", text: entryStatusLabel, cell: (e) => <StatusBadge status={e.approval_status === "rejected" ? "warning" : "info"} label={entryStatusLabel(e)} /> },
  ], rows);
  const page = useLedgerPage(grid, filter);
  // Une écriture masquée par un filtre ne reste pas dans une décision groupée.
  const { clear } = sel;
  useEffect(() => { clear(); }, [grid.filterKey, clear]);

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
      <div className="min-w-0 rounded-md border border-border">
        <div className="flex justify-end empty:hidden"><ClearGrid grid={grid} /></div>
        <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-approval">
          <BulkButton count={chosen.length} label={tr("gl:approval.approuver_et_comptabiliser")} disabled={bulk.isPending} onClick={() => decide(true)} />
          <BulkButton count={chosen.length} label={tr("gl:approval.rejeter")} danger disabled={bulk.isPending}
            onClick={async () => {
              const reason = (await appPrompt(tr("gl:approval.motif_du_rejet")))?.trim();
              if (reason) decide(false, reason);
            }} />
        </BulkBar>
        {isPending ? <p role="status" className="p-6 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></p>
          : error ? <p role="alert" className="p-6 text-center text-destructive">{(error as Error).message}</p>
          : <LedgerTable grid={grid} page={page} label={tr("gl:approval.ecritures_a_approuver")} empty={tr("gl:approval.aucune_ecriture")} rowKey={entryId} rowTestId="gl-approval-row"
              heads={{ select: <SelectAllHead sel={sel} pageIds={page.rows.filter(decidable).map(entryId)} label={tr("gl:approval.tout_selectionner")} /> }} />}
      </div>
      <Dialog open={!!opened} onOpenChange={(o) => { if (!o) setOpenId(null); }}>
        {opened && (
          <SidePanelContent size="document" readOnly>
            <DialogHeader><DialogTitle className="text-sm">{tr("gl:approval.ecriture")} {opened.entry_number} · {formatDate(opened.entry_date)}</DialogTitle></DialogHeader>
            {opened.description && <p className="text-xs">{opened.description}</p>}
            <div className="min-w-0">
              <Table mobileColumns={[{ label: tr("gl:approval.compte"), kind: "primary" }, { label: tr("gl:approval.libelle"), wide: true }, { label: tr("gl:approval.debit") }, { label: tr("gl:approval.credit") }]} aria-label={tr("gl:approval.lignes")} className="text-xs">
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
          </SidePanelContent>
        )}
      </Dialog>
    </div>
  );
}
