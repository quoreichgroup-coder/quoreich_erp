import { localIsoDate } from "@/lib/locale-format";
import { PageHeader } from "@/components/PageHeader";
import { useId, useState } from "react";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Plus, Lock, PlayCircle } from "lucide-react";
import { usePayrollRuns, useCreatePayrollRun, useMyHrRoles, type PayrollRun } from "@/hooks/use-hr-data";
import { canDo, actionTooltip, maskAmount } from "@/lib/hr-roles";
import { PayrollRunDialog } from "@/components/PayrollRunDialog";
import { validatePayrollRunInput } from "@/lib/hr-periods";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
const STATUS_META: Record<string, { label: string; cls: string }> = {
  draft:     { get label() { return tr("hr:hr_transactions.brouillon"); },   cls: "bg-muted text-muted-foreground" },
  approved:  { get label() { return tr("hr:hr_transactions.approuve"); },    cls: "bg-primary/10 text-primary" },
  posted:    { get label() { return tr("hr:hr_transactions.comptabilise"); },cls: "bg-success/10 text-success" },
  // Un cycle contrepassé n'est pas un brouillon : son écriture a été annulée par une écriture inverse.
  reversed:  { get label() { return tr("hr:payroll_runs.contrepasse"); },    cls: "bg-destructive/10 text-destructive" },
};

export default function HrTransactions() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const designFieldId = useId();
  const perms = useMyHrRoles();
  const canCreate = canDo(perms, "create_payroll_run");
  const createTip = actionTooltip(perms, "create_payroll_run", tr("hr:hr_transactions.creer_un_cycle_de_paie"));

  const { data: runs = [], isLoading, isError, error, refetch } = usePayrollRuns();
  const create = useCreatePayrollRun();

  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState(localIsoDate().slice(0, 7));
  const [payDate, setPayDate] = useState(localIsoDate());

  const [selected, setSelected] = useState<PayrollRun | null>(null);

  const drafts = runs.filter((r) => r.status === "draft");
  const approved = runs.filter((r) => r.status === "approved");
  const runInputError = validatePayrollRunInput(period, payDate);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_transactions.rh_et_paie"), href: "/hr" }, { label: tr("hr:hr_transactions.transactions") }, { label: tr("hr:hr_transactions.saisie_de_paie") }]} />
        <TransactionTabsBar module="/hr" />
        <GuidanceBanner
          title={tr("hr:hr_transactions.saisie_de_la_paie")}
          description={tr("hr:hr_transactions.creer_un_cycle_mensuel_generer_les")}
        />
      <PageHeader title={tr("hr:hr_transactions.rh_paie_transactions")} />

        <div className="flex items-center justify-between flex-wrap">
          <div className="text-xs text-muted-foreground">
            {drafts.length}{" "}{tr("hr:hr_transactions.brouillon_s")}{" "}{approved.length}{" "}{tr("hr:hr_transactions.en_attente_d_execution")}
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" disabled={!canCreate || isError} title={createTip} className="h-8 text-xs gap-1.5">
                {canCreate ? <Plus className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                {tr("hr:hr_transactions.nouveau_cycle")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader><DialogTitle className="text-sm">{tr("hr:hr_transactions.creer_un_cycle_de_paie")}</DialogTitle></DialogHeader>
              <div className="space-y-2">
                <div>
                  <Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("hr:hr_transactions.periode_yyyy_mm")}</Label>
                  <Input id={`${designFieldId}-0`} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} className="h-8 text-xs" />
                </div>
                <div>
                  <Label htmlFor={`${designFieldId}-1`} className="text-xs">{tr("hr:hr_transactions.date_de_paie")}</Label>
                  <Input id={`${designFieldId}-1`} type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className="h-8 text-xs" />
                </div>
              </div>
              {runInputError && <p role="alert" className="text-xs text-destructive">{runInputError}</p>}
              <DialogFooter>
                <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{tr("hr:hr_transactions.annuler")}</Button>
                <Button
                  size="sm"
                  disabled={create.isPending || !!runInputError}
                  onClick={async () => {
                    await create.mutateAsync({ period, pay_date: payDate });
                    setOpen(false);
                  }}
                >{tr("hr:hr_transactions.creer")}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>

        {isError && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
          <span className="text-destructive">{tr("hr:hr_transactions.les_cycles_de_paie_n_ont")}{error instanceof Error ? ` : ${error.message}` : "."}</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void refetch()}>{tr("hr:hr_transactions.reessayer")}</Button>
        </div>}

        <Card>
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_transactions.cycles_en_cours")}</CardTitle></CardHeader>
          <CardContent className="space-y-1">
            {isLoading ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_transactions.chargement")}</p>
            ) : isError ? (
              <p className="text-xs text-destructive py-4 text-center">{tr("hr:hr_transactions.la_liste_est_indisponible_reessayez_avan")}</p>
            ) : runs.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">{tr("hr:hr_transactions.aucun_cycle_creez_en_un")}</p>
            ) : runs.map((r) => {
              const meta = STATUS_META[r.status] ?? STATUS_META.draft;
              return (
                <Button type="button" variant="ghost" size="sm"
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-muted/50 rounded border border-border text-xs flex-wrap"
                >
                  <span className="font-mono">{r.period}</span>
                  <Badge variant="outline" className={`text-[10px] ${meta.cls}`}>{meta.label}</Badge>
                  <span className="text-muted-foreground">{r.employee_count}{" "}{tr("hr:hr_transactions.empl")}</span>
                  <span className="font-mono ml-auto">{maskAmount(perms, r.gross_total)}</span>
                  <PlayCircle className="w-3.5 h-3.5 text-muted-foreground" />
                </Button>
              );
            })}
          </CardContent>
        </Card>

        <PayrollRunDialog
          run={selected}
          open={!!selected}
          onOpenChange={(v) => !v && setSelected(null)}
        />
      </div>
    </PageShell>
  );
}
