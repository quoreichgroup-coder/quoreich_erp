/** Lot WM-2 (V467) : fil d'étapes de l'ordre, constats avant libération, réglage des contrôles par société. */
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceOrder, MaintenanceSetup } from "@/lib/maintenance";
import { CLOSE_CHECKS, RELEASE_CHECKS, orderSteps, releaseVerdict, type ReleaseChecksData, type ReleaseFinding } from "@/lib/maintenance-release";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { tr } from "@/i18n";
import { cn } from "@/lib/utils";

/** Où en est l'ordre : étapes franchies, étape en cours, étapes à venir. Lisible sans la couleur. */
export function OrderStepsBar({ order }: { order: Pick<MaintenanceOrder, "status" | "operations" | "financially_closed_at"> }) {
  const steps = orderSteps(order);
  return <ol aria-label={tr("maintenance:release.steps")} data-testid="eam-order-steps" className="flex flex-wrap items-center gap-x-1 gap-y-2 text-xs">
    {steps.map((s, i) => <li key={s.key} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}
      className="flex items-center gap-1">
      {i > 0 && <span aria-hidden className="h-px w-3 bg-border sm:w-5" />}
      <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5",
        s.state === "done" && "border-success/40 bg-success/10 text-foreground",
        s.state === "current" && "border-primary bg-primary/10 font-semibold text-foreground",
        s.state === "todo" && "border-border text-muted-foreground")}>
        {s.state === "done" && <Check className="size-3" aria-hidden />}
        {s.label}
        <span className="sr-only"> ({tr(`maintenance:release.step_${s.state}`)})</span>
      </span>
    </li>)}
  </ol>;
}

/**
 * Constats avant libération. Un contrôle en « bloquer » ferme la porte : seul « Fermer » reste. Des contrôles en
 * « avertir » demandent une confirmation ; la base les garde dans l'historique de l'ordre.
 */
export function ReleaseFindingsDialog({ number, findings, busy, onClose, onRelease }: {
  number: string; findings: ReleaseFinding[]; busy: boolean; onClose: () => void; onRelease: (print: boolean) => void;
}) {
  const { blocked, warnings } = releaseVerdict(findings);
  const stopped = blocked.length > 0;
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="max-w-lg" data-testid="eam-release-findings">
      <DialogHeader>
        <DialogTitle>{stopped ? tr("maintenance:release.blocked_title") : tr("maintenance:release.warn_question", { number })}</DialogTitle>
        <DialogDescription>{tr("maintenance:release.settings_help")}</DialogDescription>
      </DialogHeader>
      {stopped && <ul role="alert" className="space-y-1 rounded-md border border-destructive/40 p-3 text-sm" data-testid="eam-release-blocked">
        {blocked.map((f) => <li key={f.check}><span className="font-semibold">{tr("maintenance:release.mode_block")} : </span>{f.message}</li>)}
      </ul>}
      {warnings.length > 0 && <ul className="space-y-1 rounded-md border border-border p-3 text-sm" data-testid="eam-release-warnings">
        {warnings.map((f) => <li key={f.check}><span className="font-semibold">{tr("maintenance:release.mode_warn")} : </span>{f.message}</li>)}
      </ul>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>{tr(stopped ? "maintenance:transactions.fermer" : "maintenance:transactions.annuler")}</Button>
        {!stopped && <Button variant="outline" disabled={busy} onClick={() => onRelease(true)}>{tr("maintenance:release.release_print")}</Button>}
        {!stopped && <Button disabled={busy} onClick={() => onRelease(false)}>{tr("maintenance:transactions.liberer")}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Paramètres : rigueur de chaque contrôle avant libération. Aucun contrôle n'est actif tant que la société n'en règle pas. */
export function ReleaseChecksSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const data = useMaintenanceRead<ReleaseChecksData>(tenantId, "read_release_checks");
  const { run, busy } = useMaintenanceRun(tenantId);
  const checks = data.data?.checks ?? [];
  return <Card data-testid="eam-release-checks">
    <CardHeader>
      <CardTitle className="text-base">{tr("maintenance:release.settings_title")}</CardTitle>
      <CardDescription>{tr("maintenance:release.settings_help")}</CardDescription>
    </CardHeader>
    <CardContent className="space-y-3">
      <LoadError query={data} />
      {[{ title: tr("maintenance:work.release_title"), codes: RELEASE_CHECKS }, { title: tr("maintenance:work.close_title"), codes: CLOSE_CHECKS }].map((g) => <div key={g.title} className="space-y-2">
      <h3 className="text-sm font-semibold">{g.title}</h3>
      {g.codes.map((code) => {
        const current = checks.find((c) => c.check === code);
        const label = tr(`maintenance:release.check_${code}`);
        return <div key={code} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-2">
          <Label htmlFor={`eam-release-check-${code}`} className="min-w-0 flex-1 text-sm font-normal">{label}</Label>
          <Select value={current?.mode ?? "off"} disabled={!canEdit || busy || data.isPending}
            onValueChange={(mode) => void run("save_release_check", { check: code, mode: mode === "off" ? "" : mode,
              expected_version: current?.version ?? 0 }, tr("maintenance:release.saved"))}>
            <SelectTrigger id={`eam-release-check-${code}`} className="h-9 w-44 max-md:min-h-11" aria-label={tr("maintenance:release.mode_of", { check: label })}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{tr("maintenance:release.mode_off")}</SelectItem>
              <SelectItem value="warn">{tr("maintenance:release.mode_warn")}</SelectItem>
              <SelectItem value="block">{tr("maintenance:release.mode_block")}</SelectItem>
            </SelectContent>
          </Select>
        </div>;
      })}
      </div>)}
    </CardContent>
  </Card>;
}
