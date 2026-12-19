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

const BADGE: Record<CloseCheck["status"], { status: string; label: string }> = {
  pass: { status: "success", label: "Conforme" },
  warning: { status: "warning", label: "Exception" },
  fail: { status: "error", label: "En défaut" },
};
const dateFr = (iso: string) => new Date(iso).toLocaleString("fr-FR");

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
    <section className="bg-card border border-border rounded-lg" aria-label="Clôture mensuelle" data-testid="gl-close-cockpit">
      <div className="p-3 border-b border-border flex flex-wrap items-end justify-between gap-2">
        <div className="space-y-1">
          <label htmlFor="gl-close-period" className="block text-xs font-medium">Période à clôturer</label>
          <Input id="gl-close-period" type="month" className="h-8 text-xs w-40" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {closed
            ? <StatusBadge status="success" label="Grand livre clôturé pour cette période" />
            : <StatusBadge status={ready.canClose ? "info" : "warning"} label={ready.canClose ? "Prête à clôturer" : "Clôture impossible pour l'instant"} />}
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!canClose || closed || ready.exceptions.length === 0}
            onClick={() => { setText(""); setJustifying(true); }}>
            <ShieldAlert className="w-3.5 h-3.5 mr-1" /> Justifier les exceptions
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={!canClose || closed || !ready.canClose || setStatus.isPending}
            onClick={() => setStatus.mutate({ period, module: "GL", status: "closed" })}>
            {setStatus.isPending ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Lock className="w-3.5 h-3.5 mr-1" />} Clôturer le grand livre
          </Button>
        </div>
      </div>

      {checklist.isPending ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : checklist.isError ? <p className="p-4 text-xs text-destructive">{(checklist.error as Error).message}</p> : (
        <Table aria-label="Contrôles de clôture" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {["Contrôle", "Résultat", "Bloquant", "Écarts", "Détail"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {checks.map((c) => (
              <tr key={c.code} className="border-b border-border/50" data-testid={`gl-close-check-${c.code}`}>
                <td className="px-3 py-2 font-medium">{c.label}</td>
                <td><StatusBadge status={BADGE[c.status].status} label={BADGE[c.status].label} /></td>
                <td>{c.blocking ? <span className="text-destructive font-medium">Oui</span> : "Non"}</td>
                <td className="tabular-nums">{c.issues}</td>
                <td className="px-3 py-2 text-muted-foreground">{c.detail}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <div className="p-3 border-t border-border space-y-1 text-[11px] text-muted-foreground">
        {ready.blocking.length > 0 && <p className="text-destructive">Traitez d'abord : {ready.blocking.map((c) => c.label).join(" ; ")}.</p>}
        {strict && ready.exceptions.length > 0 && (pending
          ? <p className="text-success flex items-center gap-1"><CheckCircle className="w-3.5 h-3.5" /> Exceptions justifiées : « {pending.justification} »</p>
          : <p>Exceptions à justifier avant la clôture : {ready.exceptions.map((c) => c.label).join(" ; ")}.</p>)}
        <p>Les modules auxiliaires se clôturent dans le <Link className="underline" to="/settings?tab=fiscal">calendrier fiscal</Link> ;
          le blocage des exceptions se règle dans les <Link className="underline" to="/journal/settings?tab=controls">paramètres des contrôles</Link>.</p>
      </div>

      <div className="border-t border-border">
        <h3 className="px-3 pt-3 text-sm font-semibold">Preuves de la période</h3>
        <Table aria-label="Preuves de clôture" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {["Date", "Type", "Justification", "Contrôles en défaut ou en exception"].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {proofs.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">Aucune justification ni clôture pour cette période.</td></tr>}
            {proofs.map((e) => (
              <tr key={e.id} className="border-b border-border/50">
                <td className="px-3 py-2 whitespace-nowrap">{dateFr(e.created_at)}</td>
                <td>{e.kind === "closing" ? "Clôture" : "Justification"}</td>
                <td>{e.justification ?? "—"}</td>
                <td>{(e.checklist ?? []).filter((c) => c.status !== "pass").map((c) => c.label).join(" ; ") || "Aucun"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      <Dialog open={justifying} onOpenChange={setJustifying}>
        <DialogContent>
          <DialogHeader><DialogTitle>Justifier les exceptions de {period}</DialogTitle></DialogHeader>
          <ul className="text-xs list-disc pl-5">{ready.exceptions.map((c) => <li key={c.code}>{c.label} : {c.detail}</li>)}</ul>
          <label htmlFor="gl-close-justification" className="text-xs font-medium">Justification</label>
          <Textarea id="gl-close-justification" value={text} onChange={(e) => setText(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setJustifying(false)}>Annuler</Button>
            <Button size="sm" disabled={!text.trim() || justify.isPending}
              onClick={() => justify.mutate({ period, justification: text.trim() }, { onSuccess: () => setJustifying(false) })}>Enregistrer</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
