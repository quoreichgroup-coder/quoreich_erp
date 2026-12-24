import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckCircle2, AlertTriangle, Lock as LockIcon, ShieldCheck, ArrowRight, Undo2 } from "lucide-react";
import { usePayrollRuns, useMyHrRoles } from "@/hooks/use-hr-data";
import { runLedgerState } from "@/lib/payroll-run-ledger";
import { canDo } from "@/lib/hr-roles";

import { tr } from "@/i18n";
import { PayrollCloseIssues, PayrollLedgerReconciliation } from "@/components/PayrollLedgerPanels";
import { useTranslation } from "react-i18next";

const STATUS_LABEL: Record<string, string> = {
  get draft() { return tr("hr:hr_control.statut_brouillon"); },
  get approved() { return tr("hr:hr_control.statut_approuve"); },
  get posted() { return tr("hr:hr_control.statut_comptabilise"); },
  get reversed() { return tr("hr:hr_control.statut_contrepasse"); },
};

export default function HrControl() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const canAudit = canDo(perms, "audit_payroll");
  const { data: runs = [], isLoading, isError: runsError, error: runsErrorInfo, refetch: refetchRuns } = usePayrollRuns();

  const count = (status: string) => runs.filter((r) => r.status === status).length;
  const states = useMemo(() => runs.map((run) => ({ run, state: runLedgerState(run) })), [runs]);
  const missing = states.filter((s) => s.state === "missing");
  // Les cycles antérieurs à V80 n'ont pas la photographie des barèmes : ils restent à contrôler à la main.
  const unverifiable = runs.filter((r) => !r.payroll_rules_snapshot);
  const periods = useMemo(() => [...new Set(runs.map((r) => r.period))].sort().reverse(), [runs]);
  const [chosenPeriod, setChosenPeriod] = useState("");
  const period = chosenPeriod || periods[0] || "";
  const kpi = (n: number) => (runsError ? "—" : String(n));

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_control.rh_paie"), href: "/hr" }, { label: tr("hr:hr_control.controle") }]} />
        <GuidanceBanner
          title={tr("hr:hr_control.controle_cloture_paie")}
          description={tr("hr:hr_control.verification_des_pieces_de_paie")}
        />
      <PageHeader title={tr("hr:hr_control.rh_paie_controle")} />

        {runsError && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
          <span className="text-destructive">{tr("hr:hr_control.le_controle_ne_peut_pas_confirmer")}{runsErrorInfo instanceof Error ? ` : ${runsErrorInfo.message}` : "."}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { void refetchRuns(); }}>{tr("hr:hr_control.reessayer")}</Button>
        </div>}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          <Kpi icon={CheckCircle2} label={tr("hr:hr_control.comptabilises")} value={kpi(count("posted"))} cls="text-success" />
          <Kpi icon={ShieldCheck} label={tr("hr:hr_control.approuves")} value={kpi(count("approved"))} cls="text-primary" />
          <Kpi icon={LockIcon} label={tr("hr:hr_control.brouillons")} value={kpi(count("draft"))} cls="text-muted-foreground" />
          <Kpi icon={Undo2} label={tr("hr:hr_control.contrepasses")} value={kpi(count("reversed"))} cls="text-muted-foreground" />
          <Kpi icon={AlertTriangle} label={tr("hr:hr_control.sans_piece")} value={kpi(missing.length)} cls={missing.length ? "text-warning" : "text-muted-foreground"} />
        </div>

        {missing.length > 0 && (
          <Card className="border-warning/40 bg-warning/10">
            <CardContent className="py-2 text-xs flex items-center gap-2" role="alert">
              <AlertTriangle className="w-3.5 h-3.5 text-warning" />
              {tr("hr:hr_control.cycles_sans_piece", { count: missing.length, periods: missing.map((m) => m.run.period).join(", ") })}
            </CardContent>
          </Card>
        )}
        {unverifiable.length > 0 && (
          <Card className="border-warning/40 bg-warning/10">
            <CardContent className="py-2 text-xs flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-warning" />
              {unverifiable.length}{" "}{tr("hr:hr_control.cycle_s_anterieur_s_ne_possede")}
            </CardContent>
          </Card>
        )}

        {/* V456 : ce qui manque à la paie d'une période avant sa clôture, tel que la clôture du grand livre le lit. */}
        {period && <PayrollCloseIssues period={period} periods={periods} onPeriodChange={setChosenPeriod} />}

        {/* V456 : les comptes de paie face aux pièces de paie, tels que le grand livre les voit. */}
        <PayrollLedgerReconciliation />

        <Card data-testid="payroll-run-ledger">
          <CardHeader className="py-2 flex flex-row items-center justify-between flex-wrap">
            <CardTitle className="text-xs">{tr("hr:hr_control.cycles_et_pieces")}</CardTitle>
            <Button asChild size="sm" variant="ghost" className="h-6 text-[11px]">
              <Link to="/settings?tab=roles">{tr("hr:hr_control.roles_et_autorisations")}{" "}<ArrowRight className="w-3 h-3 ml-1" /></Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_control.chargement")}</p>
            ) : runsError ? (
              <p className="text-xs text-destructive py-4 text-center">{tr("hr:hr_control.controle_indisponible_tant_que_les_donne")}</p>
            ) : states.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_control.aucun_cycle")}</p>
            ) : states.map(({ run, state }) => (
              <div key={run.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5 border rounded text-xs" data-testid={`run-ledger-${run.period}`}>
                <span className="font-mono">{run.period}</span>
                {run.run_kind === "regularization" && <Badge variant="outline" className="text-[10px]">{tr("hr:hr_control.regularisation")}</Badge>}
                <Badge variant="outline" className="text-[10px]">{STATUS_LABEL[run.status] ?? run.status}</Badge>
                {run.entry_piece && <span className="ml-auto font-mono">{run.entry_piece}</span>}
                {state === "reversed" && run.reversal_piece && <span className="text-muted-foreground">{tr("hr:hr_control.contrepasse_par", { piece: run.reversal_piece })}</span>}
                <span className={run.entry_piece ? "" : "ml-auto"}>
                  {state === "in_ledger" ? (
                    <Badge className="bg-success/10 text-success text-[10px]"><CheckCircle2 className="w-3 h-3 mr-1" />{tr("hr:hr_control.au_grand_livre")}</Badge>
                  ) : state === "pending" ? (
                    <Badge variant="outline" className="text-[10px]">{tr("hr:hr_control.en_attente_de_passage")}</Badge>
                  ) : state === "missing" ? (
                    <Badge className="bg-warning/10 text-warning text-[10px]"><AlertTriangle className="w-3 h-3 mr-1" />{tr("hr:hr_control.piece_absente")}</Badge>
                  ) : state === "reversed" ? (
                    <Badge variant="outline" className="text-[10px]"><Undo2 className="w-3 h-3 mr-1" />{tr("hr:hr_control.statut_contrepasse")}</Badge>
                  ) : state === "not_posted" ? (
                    <Badge variant="outline" className="text-[10px]">{tr("hr:hr_control.pas_encore_au_grand_livre")}</Badge>
                  ) : (
                    <Badge variant="outline" className="text-[10px]">{tr("hr:hr_control.a_verifier")}</Badge>
                  )}
                </span>
              </div>
            ))}
            {!canAudit && (
              <p className="text-[11px] text-muted-foreground pt-2">
                {tr("hr:hr_control.vue_limitee_le_role_hr_auditor")}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

function Kpi({ icon: Icon, label, value, cls }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string; cls?: string }) {
  return (
    <Card>
      <CardContent className="py-3">
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
          <Icon className={`w-3 h-3 ${cls || ""}`} /> {label}
        </div>
        <div className={`text-lg font-semibold mt-1 ${cls || ""}`}>{value}</div>
      </CardContent>
    </Card>
  );
}
