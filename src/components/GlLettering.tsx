import { toast } from "sonner";
import { useMemo, useState } from "react";
import { Link2, Link2Off, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { amount, day, LedgerList } from "@/components/ledger-grid";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import { useLetterableAccounts, useLetterings, useLetteringProposals, useLetterLines, useOpenItems, useUnletter, type GlLettering } from "@/hooks/use-gl-lettering";
import { selectionSummary, toggleLine } from "@/lib/gl-lettering";

import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
const fmt = (n: number | null | undefined) => formatNumber(Number(n) || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const side = (date: string, piece: string | null, label: string | null) => [dateFr(date), piece, label].filter(Boolean).join(" · ");
const dateFr = (d: string | null) => (d ? formatDate(d) : "");

/**
 * V363 — lettrage d'un compte à postes ouverts (fournisseurs, clients, avances, comptes d'attente…).
 * Sélection libre ou propositions de même montant ; partiel = code en minuscules, avec son reste ;
 * délettrage motivé, historique conservé ; « Situation au » relit le compte à une date passée.
 */
export function GlLettering() {
  const { data: access } = useMyAccess();
  const canLetter = (access?.permissions ?? []).includes("accounting.lettering");
  const { data: accounts = [], isPending: accountsPending } = useLetterableAccounts();
  const [accountId, setAccountId] = useState<string>("");
  const [asOf, setAsOf] = useState("");
  const account = accountId || accounts[0]?.id || null;
  const { data: items = [], isPending: itemsPending, error } = useOpenItems(account, asOf);
  const { data: proposals = [] } = useLetteringProposals(asOf ? null : account);
  const { data: history = [] } = useLetterings(account);
  const letter = useLetterLines();
  const unletter = useUnletter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cancelling, setCancelling] = useState<GlLettering | null>(null);
  const [reason, setReason] = useState("");
  const [running, setRunning] = useState(false);
  const summary = useMemo(() => selectionSummary(items, selected), [items, selected]);
  const readOnly = !canLetter || Boolean(asOf);

  async function letterAllProposals() {
    setRunning(true);
    let done = 0;
    try {
      for (const p of proposals) {
        await letter.mutateAsync({ lineIds: [p.debit_line_id, p.credit_line_id], note: tr("gl:lettering.proposition_de_meme_montant") });
        done++;
      }
    } catch { /* message déjà affiché par la mutation */ } finally {
      setRunning(false);
      if (done > 0) toast.success(tr("gl:lettering.done_lettrage_s_passe_s_sur_length", { done: done, length: proposals.length }));
    }
    return done;
  }

  if (accountsPending) return <Loader2 className="h-4 w-4 animate-spin" />;
  if (accounts.length === 0) {
    return <p className="text-xs text-muted-foreground" data-testid="gl-lettering-empty">
      {tr("gl:lettering.aucun_compte_lettrable_cochez_lettrable_dans_la")}
    </p>;
  }

  return (
    <div className="flex flex-col gap-4" data-testid="gl-lettering">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="lettering-account">{tr("gl:lettering.compte")}</Label>
          <select id="lettering-account" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={account ?? ""}
            onChange={(e) => { setAccountId(e.target.value); setSelected(new Set()); }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="lettering-as-of">{tr("gl:lettering.situation_au")}</Label>
          <Input id="lettering-as-of" type="date" className="h-8 w-40 text-xs" value={asOf}
            onChange={(e) => { setAsOf(e.target.value); setSelected(new Set()); }} />
        </div>
        {asOf && <p className="text-xs text-muted-foreground">{tr("gl:lettering.lecture_a_date_le_lettrage_se_fait")}</p>}
        {!canLetter && <p className="text-xs text-muted-foreground">{tr("gl:lettering.droit_requis_pour_lettrer_accounting_lettering")}</p>}
      </div>

      {!asOf && proposals.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm"><Sparkles className="h-4 w-4" />{tr("gl:lettering.propositions")}{proposals.length})</CardTitle>
            <CardDescription>{tr("gl:lettering.un_debit_et_un_credit_non_lettres")}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <LedgerList<(typeof proposals)[number]> id="gl-lettering-proposals" label={tr("gl:lettering.propositions_liste")} testId="lettering-proposals" empty="" scope={account ?? ""} rows={proposals} rowKey={(p) => p.debit_line_id + p.credit_line_id} columns={[
              { key: "debit", label: tr("gl:lettering.debit"), kind: "primary", text: (p) => side(p.debit_date, p.debit_piece, p.debit_label), sort: (p) => p.debit_date, cell: (p) => side(p.debit_date, p.debit_piece, p.debit_label) },
              { key: "credit", label: tr("gl:lettering.credit"), wide: true, text: (p) => side(p.credit_date, p.credit_piece, p.credit_label), sort: (p) => p.credit_date, cell: (p) => side(p.credit_date, p.credit_piece, p.credit_label) },
              amount("amount", tr("gl:lettering.montant"), (p) => p.amount),
              { key: "action", label: "", kind: "actions", pin: "end", cellClassName: "text-right", cell: (p) => <Button size="sm" variant="outline" disabled={readOnly || letter.isPending}
                onClick={() => letter.mutate({ lineIds: [p.debit_line_id, p.credit_line_id] })}>{tr("gl:lettering.lettrer")}</Button> },
            ]} />
            <Button size="sm" className="self-start" data-testid="lettering-accept-all" disabled={readOnly || running}
              onClick={() => void letterAllProposals()}>
              {running && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{tr("gl:lettering.lettrer_toutes_les_propositions")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{tr("gl:lettering.lignes_non_soldees")}{asOf ? ` au ${dateFr(asOf)}` : ""}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {itemsPending ? <Loader2 className="h-4 w-4 animate-spin" />
            : error ? <p className="text-xs text-destructive">{(error as Error).message}</p>
            : items.length === 0 ? <p className="text-xs text-muted-foreground">{tr("gl:lettering.compte_entierement_lettre")}</p>
            : (
              <LedgerList<(typeof items)[number]> id="gl-lettering-items" label={tr("gl:lettering.lignes_non_soldees")} testId="lettering-open-items" empty="" scope={`${account}|${asOf}`} rows={items} rowKey={(l) => l.line_id} onFilter={() => setSelected(new Set())} columns={[
                { key: "select", label: "", kind: "selection", pin: "start", cellClassName: "w-8", cell: (l) => <input type="checkbox" aria-label={tr("gl:lettering.selectionner_v0", { v0: l.piece_number ?? l.line_id })} disabled={readOnly}
                  checked={selected.has(l.line_id)} onChange={() => setSelected(toggleLine(items, selected, l.line_id))} /> },
                { key: "piece", label: tr("gl:lettering.piece"), kind: "primary", text: (l) => l.piece_number, cell: (l) => l.piece_number },
                day("date", tr("gl:lettering.date"), (l) => l.entry_date),
                { key: "label", label: tr("gl:lettering.libelle"), wide: true, text: (l) => l.description, cell: (l) => l.description },
                amount("debit", tr("gl:lettering.debit"), (l) => l.debit, true),
                amount("credit", tr("gl:lettering.credit"), (l) => l.credit, true),
                { key: "code", label: tr("gl:lettering.lettrage"), filter: "values", text: (l) => l.lettering_code, cell: (l) => (l.lettering_code ? `${l.lettering_code} (reste ${fmt(l.group_residual)})` : "") },
              ]} />
            )}
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-3 border-t pt-2 text-xs" data-testid="lettering-footer">
              <span>{tr("gl:lettering.debit")} {fmt(summary.debit)}</span><span>{tr("gl:lettering.credit")} {fmt(summary.credit)}</span><span>{tr("gl:lettering.ecart")} {fmt(summary.residual)}</span>
              <span className="text-muted-foreground">{summary.reason ?? (summary.kind === "full" ? tr("gl:lettering.lettrage_complet") : tr("gl:lettering.lettrage_partiel_le_reste_demeure_ouvert"))}</span>
              <Button size="sm" data-testid="gl-letter" disabled={!summary.kind || letter.isPending}
                onClick={() => letter.mutate({ lineIds: [...selected] }, { onSuccess: () => setSelected(new Set()) })}>
                <Link2 className="mr-1 h-4 w-4" />{tr("gl:lettering.lettrer_la_selection")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{tr("gl:lettering.historique_des_lettrages")}</CardTitle></CardHeader>
        <CardContent>
          {history.length === 0 ? <p className="text-xs text-muted-foreground">{tr("gl:lettering.aucun_lettrage_manuel_sur_ce_compte")}</p> : (
            <Table data-testid="lettering-history">
              <TableHeader><TableRow>
                <TableHead>{tr("gl:lettering.code")}</TableHead><TableHead>{tr("gl:lettering.lettre_le")}</TableHead><TableHead className="text-right">{tr("gl:lettering.debit")}</TableHead>
                <TableHead className="text-right">{tr("gl:lettering.credit")}</TableHead><TableHead className="text-right">{tr("gl:lettering.reste")}</TableHead><TableHead>{tr("gl:lettering.etat")}</TableHead><TableHead />
              </TableRow></TableHeader>
              <TableBody>
                {history.map((g) => (
                  <TableRow key={g.id}>
                    <TableCell className="font-mono">{g.code}</TableCell>
                    <TableCell>{dateFr(g.lettered_on)}</TableCell>
                    <TableCell className="text-right">{fmt(g.debit_total)}</TableCell>
                    <TableCell className="text-right">{fmt(g.credit_total)}</TableCell>
                    <TableCell className="text-right">{fmt(g.residual)}</TableCell>
                    <TableCell className="text-xs">
                      {g.end_reason === "cancelled" ? <>{tr("gl:lettering.delettre_le")} {dateFr(g.ended_on)} : {g.cancel_reason}</>
                        : g.end_reason === "merged" ? <>{tr("gl:lettering.repris_le")} {dateFr(g.ended_on)}</>
                        : <Badge variant={g.kind === "full" ? "default" : "secondary"}>{g.kind === "full" ? tr("gl:lettering.complet") : tr("gl:lettering.partiel")}</Badge>}
                    </TableCell>
                    <TableCell className="text-right">
                      {!g.ended_on && canLetter && (
                        <Button size="sm" variant="outline" data-testid="gl-unletter" onClick={() => { setCancelling(g); setReason(""); }}>
                          <Link2Off className="mr-1 h-4 w-4" />{tr("gl:lettering.delettrer")}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!cancelling} onOpenChange={(o) => { if (!o) setCancelling(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("gl:lettering.delettrer")} {cancelling?.code}</DialogTitle></DialogHeader>
          <Label htmlFor="unletter-reason">{tr("gl:lettering.motif_du_delettrage")}</Label>
          <Textarea id="unletter-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <DialogFooter>
            <Button data-testid="gl-unletter-confirm" disabled={!reason.trim() || unletter.isPending}
              onClick={() => cancelling && unletter.mutate({ id: cancelling.id, reason: reason.trim() }, { onSuccess: () => setCancelling(null) })}>
              {tr("gl:lettering.delettrer")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
