import { toast } from "sonner";
import { useMemo, useState } from "react";
import { Link2, Link2Off, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import { useLetterableAccounts, useLetterings, useLetteringProposals, useLetterLines, useOpenItems, useUnletter, type GlLettering } from "@/hooks/use-gl-lettering";
import { selectionSummary, toggleLine } from "@/lib/gl-lettering";

const fmt = (n: number | null | undefined) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0);
const dateFr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "");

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
        await letter.mutateAsync({ lineIds: [p.debit_line_id, p.credit_line_id], note: "Proposition de même montant" });
        done++;
      }
    } catch { /* message déjà affiché par la mutation */ } finally {
      setRunning(false);
      if (done > 0) toast.success(`${done} lettrage(s) passé(s) sur ${proposals.length} proposition(s)`);
    }
    return done;
  }

  if (accountsPending) return <Loader2 className="h-4 w-4 animate-spin" />;
  if (accounts.length === 0) {
    return <p className="text-xs text-muted-foreground" data-testid="gl-lettering-empty">
      Aucun compte lettrable : cochez « Lettrable » dans la fiche d'un compte, ou affectez-le à un rôle de tiers.
    </p>;
  }

  return (
    <div className="flex flex-col gap-4" data-testid="gl-lettering">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="lettering-account">Compte</Label>
          <select id="lettering-account" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={account ?? ""}
            onChange={(e) => { setAccountId(e.target.value); setSelected(new Set()); }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="lettering-as-of">Situation au</Label>
          <Input id="lettering-as-of" type="date" className="h-8 w-40 text-xs" value={asOf}
            onChange={(e) => { setAsOf(e.target.value); setSelected(new Set()); }} />
        </div>
        {asOf && <p className="text-xs text-muted-foreground">Lecture à date : le lettrage se fait sur la situation du jour.</p>}
        {!canLetter && <p className="text-xs text-muted-foreground">Droit requis pour lettrer : « accounting.lettering ».</p>}
      </div>

      {!asOf && proposals.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm"><Sparkles className="h-4 w-4" />Propositions ({proposals.length})</CardTitle>
            <CardDescription>Un débit et un crédit non lettrés de même montant, les plus anciens d'abord. Vérifiez le tiers avant de lettrer.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Table data-testid="lettering-proposals">
              <TableHeader><TableRow>
                <TableHead>Montant</TableHead><TableHead>Débit</TableHead><TableHead>Crédit</TableHead><TableHead />
              </TableRow></TableHeader>
              <TableBody>
                {proposals.map((p) => (
                  <TableRow key={p.debit_line_id + p.credit_line_id}>
                    <TableCell className="font-medium">{fmt(p.amount)}</TableCell>
                    <TableCell className="text-xs">{dateFr(p.debit_date)} · {p.debit_piece} · {p.debit_label}</TableCell>
                    <TableCell className="text-xs">{dateFr(p.credit_date)} · {p.credit_piece} · {p.credit_label}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="outline" disabled={readOnly || letter.isPending}
                        onClick={() => letter.mutate({ lineIds: [p.debit_line_id, p.credit_line_id] })}>Lettrer</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Button size="sm" className="self-start" data-testid="lettering-accept-all" disabled={readOnly || running}
              onClick={() => void letterAllProposals()}>
              {running && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Lettrer toutes les propositions
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Lignes non soldées{asOf ? ` au ${dateFr(asOf)}` : ""}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {itemsPending ? <Loader2 className="h-4 w-4 animate-spin" />
            : error ? <p className="text-xs text-destructive">{(error as Error).message}</p>
            : items.length === 0 ? <p className="text-xs text-muted-foreground">Compte entièrement lettré.</p>
            : (
              <Table data-testid="lettering-open-items">
                <TableHeader><TableRow>
                  <TableHead className="w-8" /><TableHead>Date</TableHead><TableHead>Pièce</TableHead><TableHead>Libellé</TableHead>
                  <TableHead className="text-right">Débit</TableHead><TableHead className="text-right">Crédit</TableHead><TableHead>Lettrage</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {items.map((l) => (
                    <TableRow key={l.line_id}>
                      <TableCell>
                        <input type="checkbox" aria-label={`Sélectionner ${l.piece_number ?? l.line_id}`} disabled={readOnly}
                          checked={selected.has(l.line_id)} onChange={() => setSelected(toggleLine(items, selected, l.line_id))} />
                      </TableCell>
                      <TableCell>{dateFr(l.entry_date)}</TableCell>
                      <TableCell className="text-xs">{l.piece_number}</TableCell>
                      <TableCell className="text-xs">{l.description}</TableCell>
                      <TableCell className="text-right">{l.debit ? fmt(l.debit) : ""}</TableCell>
                      <TableCell className="text-right">{l.credit ? fmt(l.credit) : ""}</TableCell>
                      <TableCell className="text-xs">{l.lettering_code ? `${l.lettering_code} (reste ${fmt(l.group_residual)})` : ""}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-3 border-t pt-2 text-xs" data-testid="lettering-footer">
              <span>Débit {fmt(summary.debit)}</span><span>Crédit {fmt(summary.credit)}</span><span>Écart {fmt(summary.residual)}</span>
              <span className="text-muted-foreground">{summary.reason ?? (summary.kind === "full" ? "Lettrage complet" : "Lettrage partiel : le reste demeure ouvert")}</span>
              <Button size="sm" data-testid="gl-letter" disabled={!summary.kind || letter.isPending}
                onClick={() => letter.mutate({ lineIds: [...selected] }, { onSuccess: () => setSelected(new Set()) })}>
                <Link2 className="mr-1 h-4 w-4" />Lettrer la sélection
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Historique des lettrages</CardTitle></CardHeader>
        <CardContent>
          {history.length === 0 ? <p className="text-xs text-muted-foreground">Aucun lettrage manuel sur ce compte.</p> : (
            <Table data-testid="lettering-history">
              <TableHeader><TableRow>
                <TableHead>Code</TableHead><TableHead>Lettré le</TableHead><TableHead className="text-right">Débit</TableHead>
                <TableHead className="text-right">Crédit</TableHead><TableHead className="text-right">Reste</TableHead><TableHead>État</TableHead><TableHead />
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
                      {g.end_reason === "cancelled" ? <>Délettré le {dateFr(g.ended_on)} : {g.cancel_reason}</>
                        : g.end_reason === "merged" ? <>Repris le {dateFr(g.ended_on)}</>
                        : <Badge variant={g.kind === "full" ? "default" : "secondary"}>{g.kind === "full" ? "Complet" : "Partiel"}</Badge>}
                    </TableCell>
                    <TableCell className="text-right">
                      {!g.ended_on && canLetter && (
                        <Button size="sm" variant="outline" data-testid="gl-unletter" onClick={() => { setCancelling(g); setReason(""); }}>
                          <Link2Off className="mr-1 h-4 w-4" />Délettrer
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
          <DialogHeader><DialogTitle>Délettrer {cancelling?.code}</DialogTitle></DialogHeader>
          <Label htmlFor="unletter-reason">Motif du délettrage</Label>
          <Textarea id="unletter-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <DialogFooter>
            <Button data-testid="gl-unletter-confirm" disabled={!reason.trim() || unletter.isPending}
              onClick={() => cancelling && unletter.mutate({ id: cancelling.id, reason: reason.trim() }, { onSuccess: () => setCancelling(null) })}>
              Délettrer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
