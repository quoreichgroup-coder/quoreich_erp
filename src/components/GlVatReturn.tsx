import { sourceLabel } from "@/lib/gl-labels";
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
import { amount, day, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { ExportMenu } from "@/components/ExportMenu";
import { useMyAccess } from "@/hooks/use-my-access";
import { previousMonth, recheckVatReturn, useCancelVatReturn, useFreezeVatReturn, useVatDeferredItems, useVatReturnPreview, useVatReturns, useVatSettings,
  type VatDeferredItem, type VatReturn } from "@/hooks/use-gl-vat";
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
            <CardContent>
              <LedgerList<(typeof lineRows)[number]> id="gl-vat-lines" rows={lineRows} rowKey={(l) => `${l.side}-${l.origin}-${l.tax_code}-${l.rate ?? ""}`} scope={`${from}|${to}`} label={tr("gl:vat.detail_par_code")} empty={tr("gl:vat.aucune_piece")}
                columns={[
                  text("side", tr("gl:vat.sens"), (l) => l.side_label, { filter: "values" }), text("origin", tr("gl:vat.origine"), (l) => l.origin_label, { filter: "values" }), text("code", tr("gl:vat.code_tva"), (l) => l.tax_code, { kind: "primary" }),
                  { key: "rate", label: tr("gl:vat.taux"), ...RIGHT, text: (l) => l.rate == null ? "" : fmt(l.rate), sort: (l) => Number(l.rate ?? 0) },
                  { key: "documents", label: tr("gl:vat.pieces"), ...RIGHT, text: (l) => String(l.documents), sort: (l) => Number(l.documents) },
                  amount("base", tr("gl:vat.base_ht"), (l) => l.base), amount("vat", tr("gl:vat.tva"), (l) => l.vat),
                ]} />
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
            <CardContent className="flex flex-col gap-3">
              {p.pending_documents > 0 && <p className="text-sm text-destructive">{tr("gl:vat.pieces_en_attente", { count: p.pending_documents })}</p>}
              {p.gl.mixed_accounts > 0 && <p className="text-sm text-muted-foreground">{tr("gl:vat.comptes_mixtes", { count: p.gl.mixed_accounts })}</p>}
              <LedgerList<(typeof p.gl.accounts)[number]> id="gl-vat-accounts" rows={p.gl.accounts} rowKey={(a) => a.account_id} label={tr("gl:vat.concordance_grand_livre")} empty="—"
                columns={[
                  text("code", tr("gl:vat.compte"), (a) => a.code, { kind: "primary", cellClassName: "font-mono" }), text("name", tr("gl:vat.intitule"), (a) => a.name, { wide: true }), text("side", tr("gl:vat.sens"), (a) => sideLabel(a.side)),
                  amount("debit", tr("gl:vat.debit"), (a) => Number(a.debit)), amount("credit", tr("gl:vat.credit"), (a) => Number(a.credit)), amount("explained", tr("gl:vat.dont_pieces"), (a) => Number(a.explained)),
                ]} />
              {p.unexplained_entries.length > 0 && (
                <>
                  <p className="text-sm font-medium">{tr("gl:vat.ecritures_a_justifier")}</p>
                  <LedgerList<(typeof p.unexplained_entries)[number]> id="gl-vat-unexplained" rows={p.unexplained_entries} rowKey={(u) => `${u.entry_id}-${u.account_code}`} testId="vat-unexplained" label={tr("gl:vat.ecritures_a_justifier")} empty="—"
                    columns={[
                      text("piece", tr("gl:vat.piece"), (u) => u.piece_number, { kind: "primary", cellClassName: "font-mono" }), day("date", tr("gl:vat.date"), (u) => u.entry_date), text("source", tr("gl:vat.origine"), (u) => sourceLabel(u.source), { filter: "values" }),
                      text("label", tr("gl:vat.libelle"), (u) => u.description, { wide: true }), text("account", tr("gl:vat.compte"), (u) => u.account_code, { filter: "values" }), amount("amount", tr("gl:vat.montant"), (u) => Number(u.amount)),
                    ]} />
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

      <DeferredVat />

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">{tr("gl:vat.declarations_gelees")}</CardTitle></CardHeader>
        <CardContent>
          <LedgerList<VatReturn> id="gl-vat-returns" rows={returns.data ?? []} rowKey={(r) => r.id} testId="vat-returns" label={tr("gl:vat.declarations_gelees")} empty={tr("gl:vat.aucune_declaration")}
            columns={[
              { key: "period", label: tr("gl:vat.periode"), kind: "primary", text: (r) => tr("gl:vat.periode_du_au", { from: formatDate(r.period_from), to: formatDate(r.period_to) }), sort: (r) => r.period_from },
              { key: "status", label: tr("gl:vat.statut"), filter: "values", text: (r) => r.status === "frozen" ? tr("gl:vat.gelee") : tr("gl:vat.annulee"),
                cell: (r) => <Badge variant={r.status === "frozen" ? "secondary" : "outline"} title={r.cancel_reason ?? r.note ?? undefined}>{r.status === "frozen" ? tr("gl:vat.gelee") : tr("gl:vat.annulee")}</Badge> },
              amount("output", tr("gl:vat.tva_collectee"), (r) => Number(r.output_vat)), amount("input", tr("gl:vat.tva_deductible"), (r) => Number(r.input_vat)), amount("due", tr("gl:vat.tva_due"), (r) => Number(r.vat_due)),
              amount("carry", tr("gl:vat.credit_a_reporter"), (r) => Number(r.credit_to_carry)), amount("gap", tr("gl:vat.ecart_gl"), (r) => Number(r.gl_gap)),
              { key: "frozen", label: tr("gl:vat.gelee_le"), text: (r) => formatDateTime(r.frozen_at), sort: (r) => r.frozen_at },
              { key: "actions", label: "", kind: "actions", pin: "end", cell: (r) => <div className="flex flex-wrap gap-1"><Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => doRecheck(r)}>
                      <ShieldCheck className="w-3 h-3" /> {tr("gl:vat.verifier")}
                    </Button>
                    {canWrite && r.status === "frozen" && (
                      <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => { setCancelling(r); setReason(""); }}>
                        <Undo2 className="w-3 h-3" /> {tr("gl:vat.annuler")}
                      </Button>
                    )}</div> },
            ]} />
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

/** V544 : TVA à l'encaissement pas encore exigible. La carte n'apparaît que s'il y en a. */
function DeferredVat() {
  const { data: items = [], error } = useVatDeferredItems();
  if (error) return <p role="alert" className="text-sm text-destructive">{errorText(error)}</p>;
  if (items.length === 0) return null;
  const pending = (side: VatDeferredItem["side"]) => items.reduce((s, i) => (i.side === side ? s + Number(i.vat_pending) : s), 0);
  return (
    <Card data-testid="vat-deferred">
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{tr("gl:vat.differee.titre")}</CardTitle>
        <CardDescription>{tr("gl:vat.differee.intro", { output: fmt(pending("output")), input: fmt(pending("input")) })}</CardDescription>
      </CardHeader>
      <CardContent>
        <LedgerList<VatDeferredItem> id="gl-vat-deferred" rows={items} rowKey={(i) => `${i.side}-${i.invoice_id}-${i.tax_code}`} label={tr("gl:vat.differee.titre")} empty="—"
          columns={[
            text("side", tr("gl:vat.sens"), (i) => sideLabel(i.side), { filter: "values" }), text("invoice", tr("gl:vat.piece"), (i) => i.invoice_number, { kind: "primary" }),
            text("party", tr("gl:vat.differee.tiers"), (i) => i.party, { filter: "values", wide: true }), day("date", tr("gl:vat.date"), (i) => i.invoice_date),
            text("code", tr("gl:vat.code_tva"), (i) => i.tax_code, { filter: "values" }), text("account", tr("gl:vat.differee.compte_attente"), (i) => i.account_code, { cellClassName: "font-mono" }),
            amount("total", tr("gl:vat.differee.tva_facture"), (i) => Number(i.vat_total)), amount("due", tr("gl:vat.differee.tva_exigible"), (i) => Number(i.vat_due)),
            amount("pending", tr("gl:vat.differee.tva_en_attente"), (i) => Number(i.vat_pending)),
          ]} />
      </CardContent>
    </Card>
  );
}
