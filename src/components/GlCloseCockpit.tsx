import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle, Loader2, Lock, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useMyAccess } from "@/hooks/use-my-access";
import { useFiscalCalendar, useSetPeriodStatus } from "@/hooks/use-fiscal-calendar";
import { useGlControlSettings } from "@/hooks/use-gl-controls";
import { useGlCloseChecklist, useGlCloseEvidence, useJustifyGlClose } from "@/hooks/use-gl-close";
import { closeReadiness, defaultClosePeriod, pendingJustification, type CloseCheck } from "@/lib/gl-close";

import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
const BADGE: Record<CloseCheck["status"], { status: string; label: string }> = lazyValue(() => ({
  pass: { status: "success", label: tr("gl:close_cockpit.conforme") },
  warning: { status: "warning", label: tr("gl:close_cockpit.exception") },
  fail: { status: "error", label: tr("gl:close_cockpit.en_defaut") },
}));
const dateFr = (iso: string) => formatDateTime(iso);

/**
 * Cockpit de clôture mensuelle (V364). Tout est calculé par la base : rien n'est coché à la main.
 * La clôture passe par set_period_status ; la base la refuse d'elle-même si un contrôle bloque.
 */
export function GlCloseCockpit() {
  const [period, setPeriod] = useState(defaultClosePeriod());
  const [justifying, setJustifying] = useState(false);
  const [text, setText] = useState("");
  const { data: access } = useMyAccess();
  const canClose = (access?.permissions ?? []).includes("periods.close");
  const checklist = useGlCloseChecklist(period);
  const evidence = useGlCloseEvidence(period);
  const settings = useGlControlSettings();
  const calendar = useFiscalCalendar();
  const justify = useJustifyGlClose();
  const setStatus = useSetPeriodStatus();

  const strict = settings.data?.close_checklist_blocking ?? true;
  const checks = checklist.data ?? [];
  const proofs = evidence.data ?? [];
  const ready = useMemo(() => closeReadiness(checks, proofs, strict), [checks, proofs, strict]);
  const pending = pendingJustification(proofs);
  const closed = (calendar.data?.locks ?? []).some((l) => l.period === period && l.module === "GL" && l.status === "closed");

  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:close_cockpit.cloture_mensuelle")} data-testid="gl-close-cockpit">
      <div className="p-3 border-b border-border flex flex-wrap items-end justify-between gap-2">
        <div className="space-y-1">
          <label htmlFor="gl-close-period" className="block text-xs font-medium">{tr("gl:close_cockpit.periode_a_cloturer")}</label>
          <Input id="gl-close-period" type="month" className="h-8 text-xs w-40" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {closed
            ? <StatusBadge status="success" label={tr("gl:close_cockpit.grand_livre_cloture_pour_cette_periode")} />
            : <StatusBadge status={ready.canClose ? "info" : "warning"} label={ready.canClose ? tr("gl:close_cockpit.prete_a_cloturer") : tr("gl:close_cockpit.cloture_impossible_pour_l_instant")} />}
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!canClose || closed || ready.exceptions.length === 0}
            onClick={() => { setText(""); setJustifying(true); }}>
            <ShieldAlert className="w-3.5 h-3.5 mr-1" /> {tr("gl:close_cockpit.justifier_les_exceptions")}
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={!canClose || closed || !ready.canClose || setStatus.isPending}
            onClick={() => setStatus.mutate({ period, module: "GL", status: "closed" })}>
            {setStatus.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Lock className="w-3.5 h-3.5 mr-1" />} {tr("gl:close_cockpit.cloturer_le_grand_livre")}
          </Button>
        </div>
      </div>

      {checklist.isPending ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : checklist.isError ? <p className="p-4 text-xs text-destructive">{(checklist.error as Error).message}</p> : (
        <Table aria-label={tr("gl:close_cockpit.controles_de_cloture")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {[tr("gl:close_cockpit.controle"), tr("gl:close_cockpit.resultat"), tr("gl:close_cockpit.bloquant"), tr("gl:close_cockpit.ecarts"), tr("gl:close_cockpit.detail")].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {checks.map((c) => (
              <tr key={c.code} className="border-b border-border/50" data-testid={`gl-close-check-${c.code}`}>
                <td className="px-3 py-2 font-medium">{c.label}</td>
                <td><StatusBadge status={BADGE[c.status].status} label={BADGE[c.status].label} /></td>
                <td>{c.blocking ? <span className="text-destructive font-medium">{tr("gl:close_cockpit.oui")}</span> : tr("gl:close_cockpit.non")}</td>
                <td className="tabular-nums">{c.issues}</td>
                <td className="px-3 py-2 text-muted-foreground">{c.detail}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <div className="p-3 border-t border-border space-y-1 text-[11px] text-muted-foreground">
        {ready.blocking.length > 0 && <p className="text-destructive">{tr("gl:close_cockpit.traitez_d_abord")} {ready.blocking.map((c) => c.label).join(" ; ")}.</p>}
        {strict && ready.exceptions.length > 0 && (pending
          ? <p className="text-success flex items-center gap-1"><CheckCircle className="w-3.5 h-3.5" /> {tr("gl:close_cockpit.exceptions_justifiees")} {pending.justification} {tr("gl:close_cockpit.texte")}</p>
          : <p>{tr("gl:close_cockpit.exceptions_a_justifier_avant_la_cloture")} {ready.exceptions.map((c) => c.label).join(" ; ")}.</p>)}
        <p>{tr("gl:close_cockpit.les_modules_auxiliaires_se_cloturent_dans_le")} <Link className="underline" to="/settings?tab=fiscal">{tr("gl:close_cockpit.calendrier_fiscal")}</Link> {tr("gl:close_cockpit.le_blocage_des_exceptions_se_regle_dans")} <Link className="underline" to="/journal/settings?tab=controls">{tr("gl:close_cockpit.parametres_des_controles")}</Link>.</p>
      </div>

      <div className="border-t border-border">
        <h3 className="px-3 pt-3 text-sm font-semibold">{tr("gl:close_cockpit.preuves_de_la_periode")}</h3>
        <Table aria-label={tr("gl:close_cockpit.preuves_de_cloture")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {[tr("gl:close_cockpit.date"), tr("gl:close_cockpit.type"), tr("gl:close_cockpit.justification"), tr("gl:close_cockpit.controles_en_defaut_ou_en_exception")].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {proofs.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("gl:close_cockpit.aucune_justification_ni_cloture_pour_cette_perio")}</td></tr>}
            {proofs.map((e) => (
              <tr key={e.id} className="border-b border-border/50">
                <td className="px-3 py-2 whitespace-nowrap">{dateFr(e.created_at)}</td>
                <td>{e.kind === "closing" ? tr("gl:close_cockpit.cloture") : tr("gl:close_cockpit.justification")}</td>
                <td>{e.justification ?? "—"}</td>
                <td>{(e.checklist ?? []).filter((c) => c.status !== "pass").map((c) => c.label).join(" ; ") || tr("gl:close_cockpit.aucun")}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      <Dialog open={justifying} onOpenChange={setJustifying}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("gl:close_cockpit.justifier_les_exceptions_de")} {period}</DialogTitle></DialogHeader>
          <ul className="text-xs list-disc pl-5">{ready.exceptions.map((c) => <li key={c.code}>{c.label} : {c.detail}</li>)}</ul>
          <label htmlFor="gl-close-justification" className="text-xs font-medium">{tr("gl:close_cockpit.justification")}</label>
          <Textarea id="gl-close-justification" value={text} onChange={(e) => setText(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setJustifying(false)}>{tr("gl:close_cockpit.annuler")}</Button>
            <Button size="sm" disabled={!text.trim() || justify.isPending}
              onClick={() => justify.mutate({ period, justification: text.trim() }, { onSuccess: () => setJustifying(false) })}>{tr("gl:close_cockpit.enregistrer")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
