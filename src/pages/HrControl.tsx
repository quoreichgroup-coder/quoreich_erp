import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckCircle2, AlertTriangle, Lock as LockIcon, ShieldCheck, ArrowRight } from "lucide-react";
import { usePayrollRuns, useMyHrRoles, usePayrollPostingAccounts } from "@/hooks/use-hr-data";
import { canDo, maskAmount } from "@/lib/hr-roles";
import { buildJournalPreview, type PayrollComputation } from "@/lib/payroll-engine";

import { tr } from "@/i18n";
import { PayrollLedgerReconciliation } from "@/components/PayrollLedgerPanels";
import { useTranslation } from "react-i18next";
export default function HrControl() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const canAudit = canDo(perms, "audit_payroll");
  const runsQuery = usePayrollRuns();
  const accountsQuery = usePayrollPostingAccounts();
  const { data: runs = [], isLoading, isError: runsError, error: runsErrorInfo, refetch: refetchRuns } = runsQuery;
  const { data: postingAccounts = {}, isLoading: accountsLoading, isError: accountsError, error: accountsErrorInfo, refetch: refetchAccounts } = accountsQuery;

  const posted = runs.filter((r) => r.status === "posted");
  const approved = runs.filter((r) => r.status === "approved");
  const draft = runs.filter((r) => r.status === "draft");

  // Les cycles antérieurs à V80 n'ont pas la photographie détaillée nécessaire :
  // ils restent à contrôler, aucun taux historique n'est reconstitué.
  const balanceChecks = useMemo(
    () =>
      accountsLoading || accountsError ? [] : runs.map((r) => {
        if (!r.payroll_rules_snapshot) return { run: r, available: false, balanced: false, dr: 0, cr: 0 };
        const single: PayrollComputation = {
          gross: Number(r.gross_total || 0),
          deductions: Number(r.deductions_total || 0),
          taxes: Number(r.taxes_total || 0),
          net: Number(r.net_total || 0),
          employerCharges: Number(r.employer_charges_total || 0),
        };
        const je = buildJournalPreview([single], { accounts: postingAccounts });
        return { run: r, available: true, balanced: je.balanced, dr: je.totalDebit, cr: je.totalCredit };
      }),
    [runs, postingAccounts, accountsLoading, accountsError],
  );
  const unbalanced = balanceChecks.filter((b) => b.available && !b.balanced);
  const unverifiable = balanceChecks.filter((b) => !b.available);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_control.rh_paie"), href: "/hr" }, { label: tr("hr:hr_control.controle") }]} />
        <GuidanceBanner
          title={tr("hr:hr_control.controle_cloture_paie")}
          description={tr("hr:hr_control.verification_de_l_equilibre_dr_cr")}
        />
      <PageHeader title={tr("hr:hr_control.rh_paie_controle")} />

        {(runsError || accountsError) && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
          <span className="text-destructive">{tr("hr:hr_control.le_controle_ne_peut_pas_confirmer")}{runsErrorInfo instanceof Error ? ` : ${runsErrorInfo.message}` : accountsErrorInfo instanceof Error ? ` : ${accountsErrorInfo.message}` : "."}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { void refetchRuns(); void refetchAccounts(); }}>{tr("hr:hr_control.reessayer")}</Button>
        </div>}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2">
          <Kpi icon={CheckCircle2} label={tr("hr:hr_control.comptabilises")} value={runsError ? "—" : String(posted.length)} cls="text-success" />
          <Kpi icon={ShieldCheck} label={tr("hr:hr_control.approuves")} value={runsError ? "—" : String(approved.length)} cls="text-primary" />
          <Kpi icon={LockIcon} label={tr("hr:hr_control.brouillons")} value={runsError ? "—" : String(draft.length)} cls="text-muted-foreground" />
          <Kpi icon={AlertTriangle} label={tr("hr:hr_control.ecart_dr_cr")} value={runsError || accountsLoading || accountsError ? "—" : String(unbalanced.length)} cls={unbalanced.length ? "text-warning" : "text-muted-foreground"} />
          <Kpi icon={LockIcon} label={tr("hr:hr_control.historiques_a_verifier")} value={runsError || accountsLoading || accountsError ? "—" : String(unverifiable.length)} cls={unverifiable.length ? "text-warning" : "text-muted-foreground"} />
        </div>

        {unbalanced.length > 0 && (
          <Card className="border-warning/40 bg-warning/10">
            <CardContent className="py-2 text-xs flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-warning" />
              {unbalanced.length}{" "}{tr("hr:hr_control.cycle_s_avec_un_desequilibre_estime")}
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

        {/* V456 : les comptes de paie face aux pièces de paie, tels que le grand livre les voit. */}
        <PayrollLedgerReconciliation />

        <Card>
          <CardHeader className="py-2 flex flex-row items-center justify-between flex-wrap">
            <CardTitle className="text-xs">{tr("hr:hr_control.controle_d_equilibre_tous_les_cycles")}</CardTitle>
            <Button asChild size="sm" variant="ghost" className="h-6 text-[11px]">
              <Link to="/settings?tab=roles">{tr("hr:hr_control.roles_et_autorisations")}{" "}<ArrowRight className="w-3 h-3 ml-1" /></Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-1">
            {isLoading || accountsLoading ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_control.chargement")}</p>
            ) : runsError || accountsError ? (
              <p className="text-xs text-destructive py-4 text-center">{tr("hr:hr_control.controle_indisponible_tant_que_les_donne")}</p>
            ) : balanceChecks.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_control.aucun_cycle")}</p>
            ) : balanceChecks.map(({ run, available, balanced, dr, cr }) => (
              <div key={run.id} className="flex flex-wrap items-center gap-2 px-2 py-1.5 border rounded text-xs">
                <span className="font-mono">{run.period}</span>
                <Badge variant="outline" className="text-[10px]">{run.status}</Badge>
                {available && <><span className="ml-auto text-muted-foreground">DR {maskAmount(perms, dr)}</span>
                <span className="text-muted-foreground">CR {maskAmount(perms, cr)}</span></>}
                {!available ? (
                  <Badge variant="outline" className="text-[10px]">{tr("hr:hr_control.a_verifier")}</Badge>
                ) : balanced ? (
                  <Badge className="bg-success/10 text-success text-[10px]"><CheckCircle2 className="w-3 h-3 mr-1" />OK</Badge>
                ) : (
                  <Badge className="bg-warning/10 text-warning text-[10px]"><AlertTriangle className="w-3 h-3 mr-1" />{tr("hr:hr_control.ecart")}</Badge>
                )}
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
