import { toast } from "sonner";
import { useState } from "react";
import { CheckCircle2, AlertTriangle, Loader2, Lock, ShieldCheck, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportMenu } from "@/components/ExportMenu";
import { useMyAccess } from "@/hooks/use-my-access";
import { previousMonth, recheckVatReturn, useCancelVatReturn, useFreezeVatReturn, useVatReturnPreview, useVatReturns, useVatSettings,
  type VatReturn } from "@/hooks/use-gl-vat";
import { exportTable } from "@/lib/table-export";
import { tr } from "@/i18n";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";

const fmt = (n: number | null | undefined) => formatNumber(Number(n) || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const originLabel = (o: string) => tr(`gl:vat.origin.${o}`);
const sideLabel = (s: string) => tr(`gl:vat.side.${s}`);
const errorText = (e: unknown) => (e as { message?: string })?.message ?? String(e);

/**
 * V368 — déclaration de TVA préparée (G-13) : calculée par la base depuis les pièces comptabilisées, comparée aux comptes
 * de TVA du grand livre ; le gel archive la déclaration (SHA-256) et passe l'écriture de liquidation si le paramètre le
 * prévoit ; l'annulation, motivée, la contre-passe.
 */
export function GlVatReturn() {
  const { data: access } = useMyAccess();
  const canWrite = (access?.permissions ?? []).includes("accounting.vat");
  const initial = previousMonth();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [note, setNote] = useState("");
  const preview = useVatReturnPreview(from, to);
  const returns = useVatReturns();
  const { query: settings, save: saveSettings } = useVatSettings();
  const freeze = useFreezeVatReturn();
  const cancel = useCancelVatReturn();
  const [cancelling, setCancelling] = useState<VatReturn | null>(null);
  const [reason, setReason] = useState("");
  const p = preview.data;

  const lineCols = [
    { key: "side_label" as const, header: tr("gl:vat.sens") }, { key: "origin_label" as const, header: tr("gl:vat.origine") },
    { key: "tax_code" as const, header: tr("gl:vat.code_tva") }, { key: "rate" as const, header: tr("gl:vat.taux") },
    { key: "documents" as const, header: tr("gl:vat.pieces") }, { key: "base" as const, header: tr("gl:vat.base_ht") },
    { key: "vat" as const, header: tr("gl:vat.tva") },
  ];
  const lineRows = (p?.lines ?? []).map((l) => ({ ...l, side_label: sideLabel(l.side), origin_label: originLabel(l.origin),
    tax_code: l.tax_code ?? tr("gl:vat.sans_code"), base: Number(l.base), vat: Number(l.vat) }));

  const doFreeze = () => freeze.mutate({ from, to, note: note.trim() || null }, {
    onSuccess: () => { toast.success(tr("gl:vat.declaration_gelee")); setNote(""); },
    onError: (e) => toast.error(errorText(e)),
  });
  const doCancel = () => cancelling && cancel.mutate({ id: cancelling.id, reason: reason.trim() }, {
    onSuccess: () => { toast.success(tr("gl:vat.declaration_annulee")); setCancelling(null); setReason(""); },
    onError: (e) => toast.error(errorText(e)),
  });
  const doRecheck = async (r: VatReturn) => {
    try {
      const c = await recheckVatReturn(r.id);
      if (!c.sha256_ok) toast.error(tr("gl:vat.empreinte_alteree"));
      else if (c.changed) toast.warning(tr("gl:vat.grand_livre_modifie", { stored: fmt(c.stored_gl_net), current: fmt(c.current_gl_net) }));
      else toast.success(tr("gl:vat.inchangee"));
    } catch (e) { toast.error(errorText(e)); }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{tr("gl:vat.declaration_de_tva")}</CardTitle>
          <CardDescription>{tr("gl:vat.intro")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="vat-from" className="text-xs">{tr("gl:vat.du")}</Label>
            <Input id="vat-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-40" />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="vat-to" className="text-xs">{tr("gl:vat.au")}</Label>
            <Input id="vat-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-40" />
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <Switch id="vat-post-settlement" checked={settings.data?.post_settlement ?? true} disabled={!canWrite || saveSettings.isPending}
              onCheckedChange={(v) => saveSettings.mutate(v, { onError: (e) => toast.error(errorText(e)) })} />
            <Label htmlFor="vat-post-settlement" className="text-xs">{tr("gl:vat.passer_la_liquidation")}</Label>
          </div>
        </CardContent>
      </Card>

      {preview.isPending && preview.fetchStatus !== "idle" && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
      {preview.error && <p className="text-sm text-destructive">{errorText(preview.error)}</p>}

      {p && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3" data-testid="vat-kpis">
            {[
              ["tva_collectee", p.output_vat], ["tva_deductible", p.input_vat], ["credit_anterieur", p.previous_credit],
              ["tva_due", p.vat_due], ["credit_a_reporter", p.credit_to_carry],
            ].map(([key, value]) => (
              <Card key={key as string}><CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{tr(`gl:vat.${key}`)}</p>
                <p className="text-lg font-semibold tabular-nums" data-testid={`vat-${key}`}>{fmt(value as number)}</p>
              </CardContent></Card>
            ))}
          </div>

          <Card>
            <CardHeader className="pb-2 flex flex-row flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-sm">{tr("gl:vat.detail_par_code")}</CardTitle>
              <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-vat" disabled={lineRows.length === 0}
                onPick={(f) => exportTable(f, lineRows, lineCols, `declaration-tva-${from}-${to}`,
                  tr("gl:vat.titre_export", { from: formatDate(from), to: formatDate(to) }))}>{tr("gl:vat.exporter")}</ExportMenu>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table aria-label={tr("gl:vat.detail_par_code")}>
                <TableHeader><TableRow>{lineCols.map((c) => <TableHead key={c.key}>{c.header}</TableHead>)}</TableRow></TableHeader>
                <TableBody>
                  {lineRows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{tr("gl:vat.aucune_piece")}</TableCell></TableRow>}
                  {lineRows.map((l, i) => (
                    <TableRow key={i}>
                      <TableCell>{l.side_label}</TableCell><TableCell>{l.origin_label}</TableCell><TableCell>{l.tax_code}</TableCell>
                      <TableCell className="tabular-nums">{l.rate == null ? "" : fmt(l.rate)}</TableCell>
                      <TableCell className="tabular-nums">{l.documents}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.base)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(l.vat)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 flex flex-row flex-wrap items-center gap-2">
              {p.concordant ? <CheckCircle2 className="w-4 h-4 text-success" /> : <AlertTriangle className="w-4 h-4 text-destructive" />}
              <CardTitle className="text-sm">{tr("gl:vat.concordance_grand_livre")}</CardTitle>
              <Badge variant={p.concordant ? "secondary" : "destructive"} data-testid="vat-concordance">
                {p.concordant ? tr("gl:vat.concordante") : tr("gl:vat.ecart", { gap: fmt(p.gap) })}
              </Badge>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 overflow-x-auto">
              {p.pending_documents > 0 && <p className="text-sm text-destructive">{tr("gl:vat.pieces_en_attente", { count: p.pending_documents })}</p>}
              {p.gl.mixed_accounts > 0 && <p className="text-sm text-muted-foreground">{tr("gl:vat.comptes_mixtes", { count: p.gl.mixed_accounts })}</p>}
              <Table aria-label={tr("gl:vat.concordance_grand_livre")}>
                <TableHeader><TableRow>
                  <TableHead>{tr("gl:vat.compte")}</TableHead><TableHead>{tr("gl:vat.intitule")}</TableHead><TableHead>{tr("gl:vat.sens")}</TableHead>
                  <TableHead className="text-right">{tr("gl:vat.debit")}</TableHead><TableHead className="text-right">{tr("gl:vat.credit")}</TableHead>
                  <TableHead className="text-right">{tr("gl:vat.dont_pieces")}</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {p.gl.accounts.map((a) => (
                    <TableRow key={a.account_id}>
                      <TableCell>{a.code}</TableCell><TableCell>{a.name}</TableCell><TableCell>{sideLabel(a.side)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(a.debit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(a.credit)}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt(a.explained)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {p.unexplained_entries.length > 0 && (
                <>
                  <p className="text-sm font-medium">{tr("gl:vat.ecritures_a_justifier")}</p>
                  <Table data-testid="vat-unexplained" aria-label={tr("gl:vat.ecritures_a_justifier")}>
                    <TableHeader><TableRow>
                      <TableHead>{tr("gl:vat.piece")}</TableHead><TableHead>{tr("gl:vat.date")}</TableHead><TableHead>{tr("gl:vat.origine")}</TableHead>
                      <TableHead>{tr("gl:vat.libelle")}</TableHead><TableHead>{tr("gl:vat.compte")}</TableHead>
                      <TableHead className="text-right">{tr("gl:vat.montant")}</TableHead>
                    </TableRow></TableHeader>
                    <TableBody>
                      {p.unexplained_entries.map((u) => (
                        <TableRow key={`${u.entry_id}-${u.account_code}`}>
                          <TableCell>{u.piece_number}</TableCell><TableCell>{formatDate(u.entry_date)}</TableCell><TableCell>{u.source}</TableCell>
                          <TableCell>{u.description}</TableCell><TableCell>{u.account_code}</TableCell>
                          <TableCell className="text-right tabular-nums">{fmt(u.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              )}
              {canWrite && (
                <div className="flex flex-col gap-2 border-t pt-3">
                  <Label htmlFor="vat-note" className="text-xs">
                    {p.concordant ? tr("gl:vat.commentaire_facultatif") : tr("gl:vat.justification_obligatoire")}
                  </Label>
                  <Textarea id="vat-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
                  <div>
                    <Button size="sm" className="gap-1" data-testid="btn-freeze-vat" onClick={doFreeze}
                      disabled={freeze.isPending || (!p.concordant && !note.trim())}>
                      <Lock className="w-3 h-3" /> {settings.data?.post_settlement === false ? tr("gl:vat.geler") : tr("gl:vat.geler_et_liquider")}
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{tr("gl:vat.declarations_gelees")}</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto">
          <Table data-testid="vat-returns" aria-label={tr("gl:vat.declarations_gelees")}>
            <TableHeader><TableRow>
              <TableHead>{tr("gl:vat.periode")}</TableHead><TableHead>{tr("gl:vat.statut")}</TableHead>
              <TableHead className="text-right">{tr("gl:vat.tva_collectee")}</TableHead><TableHead className="text-right">{tr("gl:vat.tva_deductible")}</TableHead>
              <TableHead className="text-right">{tr("gl:vat.tva_due")}</TableHead><TableHead className="text-right">{tr("gl:vat.credit_a_reporter")}</TableHead>
              <TableHead className="text-right">{tr("gl:vat.ecart_gl")}</TableHead><TableHead>{tr("gl:vat.gelee_le")}</TableHead><TableHead />
            </TableRow></TableHeader>
            <TableBody>
              {(returns.data ?? []).length === 0 && <TableRow><TableCell colSpan={9} className="text-center text-muted-foreground">{tr("gl:vat.aucune_declaration")}</TableCell></TableRow>}
              {(returns.data ?? []).map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{tr("gl:vat.periode_du_au", { from: formatDate(r.period_from), to: formatDate(r.period_to) })}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "frozen" ? "secondary" : "outline"} title={r.cancel_reason ?? r.note ?? undefined}>
                      {r.status === "frozen" ? tr("gl:vat.gelee") : tr("gl:vat.annulee")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.output_vat)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.input_vat)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.vat_due)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.credit_to_carry)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(r.gl_gap)}</TableCell>
                  <TableCell>{formatDateTime(r.frozen_at)}</TableCell>
                  <TableCell className="flex gap-1">
                    <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => doRecheck(r)}>
                      <ShieldCheck className="w-3 h-3" /> {tr("gl:vat.verifier")}
                    </Button>
                    {canWrite && r.status === "frozen" && (
                      <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => { setCancelling(r); setReason(""); }}>
                        <Undo2 className="w-3 h-3" /> {tr("gl:vat.annuler")}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={cancelling !== null} onOpenChange={(o) => { if (!o) setCancelling(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("gl:vat.annuler_la_declaration")}</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">{tr("gl:vat.annulation_explication")}</p>
          <Label htmlFor="vat-cancel-reason" className="text-xs">{tr("gl:vat.motif")}</Label>
          <Textarea id="vat-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelling(null)}>{tr("gl:vat.fermer")}</Button>
            <Button variant="destructive" disabled={!reason.trim() || cancel.isPending} onClick={doCancel}>{tr("gl:vat.confirmer_l_annulation")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
