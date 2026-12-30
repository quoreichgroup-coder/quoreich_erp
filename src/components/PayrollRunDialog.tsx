import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  CheckCircle2, FileCheck2, FileText, Hammer, Loader2, Lock, Play, ShieldCheck,
  Download, XCircle, ChevronLeft, ChevronRight,
} from "lucide-react";
import { toast } from "sonner";
import {
  usePayrollLines,
  usePayrollRuns,
  useGeneratePayrollLines,
  useApprovePayrollRun,
  usePrecheckPayrollRun,
  usePayrollPrechecks,
  usePostPayrollRun,
  usePayrollRunAudit,
  useHrMovementReferences,
  useReversePayrollRun,
  useCreatePayrollRegularization,
  type PayrollRun,
  type PayrollLine,
} from "@/hooks/use-hr-data";
import { useMyHrRoles, useEmployees } from "@/hooks/use-hr-data";
import { actionTooltip, canDo, maskAmount } from "@/lib/hr-roles";
import { usePayrollPosting } from "@/hooks/use-payroll-posting";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { exportToXLSX } from "@/lib/xlsx";
import { exportPayrollRunRecapPDF } from "@/lib/payroll-recap-pdf";
import { PayrollExportPreviewDialog } from "@/components/PayrollExportPreviewDialog";
import { PayrollExitSettlementPanel } from "@/components/PayrollExitSettlementPanel";
import { PayrollVariablesPanel } from "@/components/PayrollVariablesPanel";
import { PayrollComponentLinesDialog } from "@/components/PayrollComponentLinesDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTransferHrTimeToPayroll } from "@/hooks/use-hr-time";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { Link } from "react-router-dom";
const STATUS_META: Record<string, { label: string; cls: string }> = {
  draft:    { get label() { return tr("hr:payroll_run_dialog.brouillon"); },                cls: "bg-muted text-muted-foreground border-muted" },
  approved: { get label() { return tr("hr:payroll_run_dialog.approuve_a_comptabiliser"); }, cls: "bg-primary/15 text-primary border-primary/20" },
  posted:   { get label() { return tr("hr:payroll_run_dialog.comptabilise_verrouille"); }, cls: "bg-success/15 text-success border-success/20" },
  reversed: { get label() { return tr("hr:payroll_run_dialog.contrepasse"); },              cls: "bg-destructive/10 text-destructive border-destructive/20" },
};

const TIMELINE: { key: "draft" | "approved" | "posted"; label: string; icon: typeof Play }[] = [
  { key: "draft",    get label() { return tr("hr:payroll_run_dialog.creation_generation"); },     icon: Play },
  { key: "approved", get label() { return tr("hr:payroll_run_dialog.approbation"); },                icon: FileCheck2 },
  { key: "posted",   get label() { return tr("hr:payroll_run_dialog.comptabilisation_syscohada"); }, icon: Hammer },
];

const AUDIT_PAGE_SIZE = 10;
const AUDIT_EVENT_LABEL: Record<string, string> = {
  get created() { return tr("hr:payroll_run_dialog.cycle_cree"); },
  get lines_generated() { return tr("hr:payroll_run_dialog.lignes_generees"); },
  get prechecked() { return tr("hr:payroll_run_dialog.precontrole_enregistre"); },
  get approved() { return tr("hr:payroll_run_dialog.cycle_approuve"); },
  get posted() { return tr("hr:payroll_run_dialog.cycle_comptabilise"); },
  get status_changed() { return tr("hr:payroll_run_dialog.statut_modifie"); },
  get deleted() { return tr("hr:payroll_run_dialog.cycle_supprime"); },
  get reversed() { return tr("hr:payroll_run_dialog.cycle_contrepasse"); },
};

export function PayrollRunDialog({
  run: selectedRun,
  open,
  onOpenChange,
}: {
  run: PayrollRun | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { user } = useAuth();
  const perms = useMyHrRoles();
  const payrollRuns = usePayrollRuns();
  const run = selectedRun ? payrollRuns.data?.find((item) => item.id === selectedRun.id) ?? selectedRun : null;
  const { data: lines = [], isLoading: linesLoading, isError: linesError, error: linesErrorInfo, refetch: refetchLines } = usePayrollLines(run?.id ?? null);
  // Le poste est stocké en code (V102) ; le bulletin imprime son libellé, y compris pour un poste désactivé depuis.
  const hrReferences = useHrMovementReferences(true);
  const jobTitleLabel = (code: string | null | undefined) =>
    code ? (hrReferences.data ?? []).find((r) => r.kind === "job_title" && r.code === code)?.label ?? code : null;
  // Mode de règlement imprimé sur le bulletin (V173) : celui de la fiche salarié, masqué sans le droit bancaire.
  const employees = useEmployees();
  const paymentMethodOf = (employeeId: string) => employees.data?.find((e) => e.id === employeeId)?.payment_method ?? null;
  const generate = useGeneratePayrollLines();
  const approve = useApprovePayrollRun();
  const precheck = usePrecheckPayrollRun();
  const post = usePostPayrollRun();
  const reverse = useReversePayrollRun();
  const regularize = useCreatePayrollRegularization();
  const transferTime = useTransferHrTimeToPayroll();
  const { data: access } = useMyAccess();
  const canReverse = (access?.permissions ?? []).includes("hr.reverse_payroll");
  const today = new Date().toISOString().slice(0, 10);
  const [reverseReason, setReverseReason] = useState("");
  // V457 : l'écriture d'un cycle peut être datée du dernier jour de sa période. Une contre-passation ne la
  // précède pas : la date proposée est la plus tardive d'aujourd'hui et de la fin de la période du cycle.
  const periodEnd = /^\d{4}-(0[1-9]|1[0-2])$/.test(run?.period ?? "")
    ? new Date(Date.UTC(Number(run!.period.slice(0, 4)), Number(run!.period.slice(5, 7)), 0)).toISOString().slice(0, 10) : today;
  const [reverseDate, setReverseDate] = useState(periodEnd > today ? periodEnd : today);
  // La fenêtre reste montée d'un cycle à l'autre : la date proposée suit le cycle ouvert.
  const runId = run?.id;
  useEffect(() => { setReverseDate(periodEnd > today ? periodEnd : today); setReverseReason(""); }, [runId, periodEnd, today]);
  const [regularizationReason, setRegularizationReason] = useState("");
  const [regularizationPayDate, setRegularizationPayDate] = useState(today);

  // Dernier précontrôle enregistré : ses anomalies restent affichées, le message fugitif ne suffit pas.
  const prechecks = usePayrollPrechecks(open ? run?.id ?? null : null);
  const lastPrecheck = prechecks.data?.[0] ?? null;
  // Brouillon modifié depuis : le résultat affiché ne vaut plus, l'approbation refera le précontrôle.
  const precheckOutdated = !!lastPrecheck && run?.status === "draft" && !!run.updated_at
    && new Date(run.updated_at).getTime() > new Date(lastPrecheck.checked_at).getTime() + 1000;
  const postingPreview = usePayrollPosting(open ? run?.id ?? null : null, run?.updated_at);
  const je = {
    lines: postingPreview.data?.lines ?? [],
    totalDebit: Number(postingPreview.data?.total_debit ?? 0),
    totalCredit: Number(postingPreview.data?.total_credit ?? 0),
    balanced: postingPreview.data?.balanced === true,
    missingRoles: [] as string[],
  };

  const status = run?.status ?? "draft";
  const meta = STATUS_META[status] ?? STATUS_META.draft;
  // Un cycle contrepassé a franchi toutes les étapes avant son annulation.
  const currentStep = status === "posted" || status === "reversed" ? 3 : status === "approved" ? 2 : 1;

  // ── Audit (server-side filters + pagination, RLS-enforced) ───
  const [auditEvent, setAuditEvent] = useState<"all" | "created" | "lines_generated" | "prechecked" | "approved" | "posted" | "status_changed" | "deleted">("all");
  const [auditPage, setAuditPage] = useState(1);
  const canAudit = canDo(perms, "audit_payroll");
  const auditQuery = usePayrollRunAudit(canAudit ? run?.id ?? null : null, {
    eventType: auditEvent, page: auditPage, pageSize: AUDIT_PAGE_SIZE,
  });
  const auditPayload = auditQuery.data;
  const auditView = auditPayload?.rows ?? [];
  const auditTotal = auditPayload?.total ?? 0;
  const auditPages = Math.max(1, Math.ceil(auditTotal / AUDIT_PAGE_SIZE));

  // ── Export preview state ────────────────────────────────────
  const [previewOpen, setPreviewOpen] = useState<null | "csv" | "xlsx" | "pdf">(null);
  const [componentEmployee, setComponentEmployee] = useState<{
    id: string; name: string; gross: number; deductions: number; taxes: number; net: number; employerCharges: number;
    matricule: string | null; jobTitle: string | null; department: string | null; hireDate: string | null;
    paymentMethod: string | null;
  } | null>(null);
  const componentDetailTrigger = useRef<HTMLButtonElement>(null);

  if (!run) return null;

  const canGenerate = canDo(perms, "create_payroll_run") && status === "draft" && !payrollRuns.isError;
  // Séparation des fonctions (V89, V103) : le préparateur du cycle ne l'approuve pas.
  const isPreparer = !!user && run?.created_by === user.id;
  const canApprove = canDo(perms, "approve_payroll_run") && !isPreparer && status === "draft" && !payrollRuns.isError && !linesLoading && !linesError && lines.length > 0;
  // V151 : une régularisation peut avoir un brut nul ou négatif (trop-perçu) ; elle doit contenir une différence.
  const isRegularization = run.run_kind === "regularization";
  const hasAmounts = isRegularization ? lines.length > 0 : Number(run.gross_total) > 0;
  const canPost = canDo(perms, "execute_payroll") && status === "approved" && !payrollRuns.isError && !linesLoading && !linesError
    && !postingPreview.isFetching && postingPreview.isSuccess && hasAmounts && je.balanced;
  const canExport = canDo(perms, "export");

  // ── Action handlers with explicit loading toasts ────────────
  // Hook fires success/error; we add a loading indicator and friendly balance error.
  const runWithToast = async (label: string, fn: () => Promise<unknown>) => {
    const tid = toast.loading(label);
    try {
      await fn();
      toast.dismiss(tid);
    } catch (e) {
      const msg = (e as Error).message || tr("hr:payroll_run_dialog.erreur");
      if (/balanced|équilibr|debit|credit/i.test(msg)) {
        toast.error(tr("hr:payroll_run_dialog.comptabilisation_refusee_l_ecriture_sysc"), { id: tid });
      } else {
        toast.dismiss(tid); // hook onError already toasted
      }
    }
  };

  // Export bodies are inlined in PayrollExportPreviewDialog.onConfirm below.

  const exportTip = actionTooltip(perms, "export", tr("hr:payroll_run_dialog.exporter_les_lignes"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-sm">
            {tr("hr:payroll_run_dialog.cycle_de_paie")}{" "}<span className="font-mono">{run.period}</span>
            <Badge variant="outline" className={`text-[10px] ${meta.cls}`}>{meta.label}</Badge>
            {status === "posted" && <Lock className="w-3.5 h-3.5 text-success" />}
          </DialogTitle>
        </DialogHeader>

        {/* Timeline */}
        <div className="flex flex-col gap-1.5 text-[11px] py-2 border-y border-border sm:flex-row sm:items-center sm:gap-2">
          {TIMELINE.map((t, idx) => {
            const reached = idx + 1 <= currentStep;
            const Icon = t.icon;
            return (
              <div key={t.key} className="flex min-w-0 items-center gap-1.5 sm:flex-1">
                <div className={`w-6 h-6 shrink-0 rounded-full grid place-items-center border ${reached ? "bg-primary text-primary-foreground border-primary" : "bg-muted text-muted-foreground border-muted"}`}>
                  <Icon className="w-3 h-3" />
                </div>
                <span className={`min-w-0 break-words ${reached ? "font-medium" : "text-muted-foreground"}`}>{t.label}</span>
                {idx < TIMELINE.length - 1 && <div className={`hidden sm:block flex-1 h-px ${idx + 1 < currentStep ? "bg-primary" : "bg-border"}`} />}
              </div>
            );
          })}
        </div>

        <Tabs defaultValue="details" className="mt-2">
          <TabsList className="grid grid-cols-5 h-8">
            <TabsTrigger value="details" className="text-xs">{tr("hr:payroll_run_dialog.details")}</TabsTrigger>
            <TabsTrigger value="lines" className="text-xs">{tr("hr:payroll_run_dialog.lignes")}{lines.length})</TabsTrigger>
            <TabsTrigger value="variables" className="text-xs">{tr("hr:payroll_run_dialog.variables")}</TabsTrigger>
            <TabsTrigger value="preview" className="text-xs">{tr("hr:payroll_run_dialog.apercu_ecriture")}</TabsTrigger>
            <TabsTrigger value="audit" className="text-xs">{tr("hr:payroll_run_dialog.audit")}{auditTotal})</TabsTrigger>
          </TabsList>

          {(payrollRuns.isError || linesError || postingPreview.isError) && <Alert variant="destructive" className="mt-3">
            <XCircle className="w-4 h-4" />
            <AlertTitle className="text-xs">{tr("hr:payroll_run_dialog.controle_incomplet")}</AlertTitle>
            <AlertDescription className="text-[11px] flex items-center justify-between gap-3 flex-wrap">
              <span>{payrollRuns.isError ? tr("hr:payroll_run_dialog.le_statut_du_cycle_n_a") : linesError ? tr("hr:payroll_run_dialog.les_lignes_n_ont_pas_pu", { v: linesErrorInfo instanceof Error ? ` : ${linesErrorInfo.message}` : "." }) : tr("hr:payroll_run_dialog.les_comptes_de_paie_n_ont")}</span>
              <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => { if (payrollRuns.isError) void payrollRuns.refetch(); if (linesError) void refetchLines(); if (postingPreview.isError) void postingPreview.refetch(); }}>{tr("hr:payroll_run_dialog.reessayer")}</Button>
            </AlertDescription>
          </Alert>}

          {/* DETAILS */}
          <TabsContent value="details" className="space-y-3 mt-3">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <Info label={tr("hr:payroll_run_dialog.periode")} value={run.period} mono />
              <Info label={tr("hr:payroll_run_dialog.date_de_paie")} value={dateFr(run.pay_date ?? "")} mono />
              <Info label={tr("hr:payroll_run_dialog.effectif")} value={String(run.employee_count)} />
              <Info label={tr("hr:payroll_run_dialog.pays_regles")} value={run.payroll_country_code ? tr("hr:payroll_run_dialog.photographie_enregistree", { country: run.payroll_country_code }) : tr("hr:payroll_run_dialog.non_configure")} />
              <Info label={tr("hr:payroll_run_dialog.brut")} value={`${maskAmount(perms, +run.gross_total)} ${run.payroll_currency_code ?? "—"}`} />
              {run.entry_piece && <Info label={tr("hr:payroll_run_dialog.piece_comptable")} value={run.reversal_piece ? `${run.entry_piece} / ${run.reversal_piece}` : run.entry_piece} />}
              <Info label={tr("hr:payroll_run_dialog.net")} value={`${maskAmount(perms, +run.net_total)} ${run.payroll_currency_code ?? "—"}`} />
              <Info label={tr("hr:payroll_run_dialog.statut")} value={meta.label} />
              <Info label={tr("hr:payroll_run_dialog.nature")} value={isRegularization ? tr("hr:payroll_run_dialog.nature_regularisation") : tr("hr:payroll_run_dialog.nature_paie_du_mois")} />
              {/* Du cycle à son écriture : la pièce comptable s'ouvre dans le grand livre. */}
              {run.journal_entry_id && <Info label={tr("hr:payroll_run_dialog.ecriture_de_paie")} value={<EntryLink entryId={run.journal_entry_id} />} />}
              {run.reversal_entry_id && <Info label={tr("hr:payroll_run_dialog.ecriture_de_contrepassation")} value={<EntryLink entryId={run.reversal_entry_id} />} />}
              {run.reversed_at && <Info label={tr("hr:payroll_run_dialog.contrepasse_le")} value={`${run.reversed_at.slice(0, 16).replace("T", " ")} · ${run.reversal_reason ?? ""}`} />}
              {run.approved_by && <Info label={tr("hr:payroll_run_dialog.approuve_le")} value={run.approved_at?.slice(0, 16).replace("T", " ") ?? "—"} />}
              {run.executed_by && <Info label={tr("hr:payroll_run_dialog.comptabilise_le")} value={run.executed_at?.slice(0, 16).replace("T", " ") ?? "—"} />}
            </div>

            {run.notes && (
              <div className="text-[11px] text-muted-foreground border border-border rounded-md p-2 font-mono whitespace-pre-wrap">
                {run.notes}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              <Button
                size="sm" variant="outline" className="h-8 text-xs gap-1"
                disabled={!canGenerate || linesLoading || linesError || generate.isPending}
                title={canGenerate ? tr("hr:payroll_run_dialog.regenere_les_lignes_pour_tous_les") : actionTooltip(perms, "create_payroll_run")}
                onClick={() => runWithToast(
                  tr("hr:payroll_run_dialog.generation_des_lignes"),
                  () => generate.mutateAsync(run.id),
                )}
              >
                {generate.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                {generate.isPending ? tr("hr:payroll_run_dialog.generation") : tr("hr:payroll_run_dialog.generer_les_lignes")}
              </Button>

              <Button
                size="sm" variant="outline" className="h-8 text-xs"
                disabled={!canGenerate || transferTime.isPending}
                title={tr("hr:payroll_run_dialog.transmet_au_cycle_les_absences_et")}
                onClick={() => transferTime.mutate(run.id)}
              >
                {tr("hr:payroll_run_dialog.reprendre_les_temps_approuves")}
              </Button>

              <ConfirmButton
                disabled={!canApprove || approve.isPending || precheck.isPending}
                loading={approve.isPending || precheck.isPending}
                label={tr("hr:payroll_run_dialog.approuver")}
                icon={FileCheck2}
                title={canApprove ? tr("hr:payroll_run_dialog.verrouille_les_lignes_et_autorise_la") : isPreparer ? tr("hr:payroll_run_dialog.vous_avez_prepare_ce_cycle_une") : actionTooltip(perms, "approve_payroll_run", tr("hr:payroll_run_dialog.aucune_ligne_a_approuver"))}
                confirmTitle={tr("hr:payroll_run_dialog.confirmer_approbation_titre")}
                confirmDesc={tr("hr:payroll_run_dialog.confirmer_approbation_texte")}
                onConfirm={() => runWithToast(
                  tr("hr:payroll_run_dialog.approbation_du_cycle"),
                  async () => {
                    await precheck.mutateAsync(run.id);
                    await approve.mutateAsync(run.id);
                  },
                )}
              />

              <ConfirmButton
                disabled={!canPost || post.isPending}
                loading={post.isPending}
                label={tr("hr:payroll_run_dialog.comptabiliser")}
                icon={Hammer}
                variant="default"
                title={
                  !canDo(perms, "execute_payroll") ? actionTooltip(perms, "execute_payroll")
                  : payrollRuns.isError ? tr("hr:payroll_run_dialog.le_statut_du_cycle_n_a_2")
                  : status !== "approved" ? tr("hr:payroll_run_dialog.le_cycle_doit_etre_approuve")
                  : linesLoading || linesError ? tr("hr:payroll_run_dialog.le_chargement_des_lignes_doit_etre")
                  : postingPreview.isFetching || !postingPreview.isSuccess ? tr("hr:payroll_run_dialog.l_apercu_de_l_ecriture_n")
                  : !hasAmounts ? (isRegularization ? tr("hr:payroll_run_dialog.aucune_difference_a_comptabiliser") : tr("hr:payroll_run_dialog.le_cycle_est_vide_ou_son"))
                  : !je.balanced ? tr("hr:payroll_run_dialog.ecriture_desequilibree_d_perms_c_perms2", { perms: maskAmount(perms, je.totalDebit), perms2: maskAmount(perms, je.totalCredit) })
                  : tr("hr:payroll_run_dialog.genere_l_ecriture_de_paie_sur")
                }
                confirmTitle={tr("hr:payroll_run_dialog.confirmer_comptabilisation_titre")}
                confirmDesc={tr("hr:payroll_run_dialog.une_ecriture_equilibree_de_perms_v", { perms: maskAmount(perms, je.totalDebit), v: run.payroll_currency_code ?? "—" })}
                onConfirm={() => runWithToast(
                  tr("hr:payroll_run_dialog.comptabilisation_en_cours"),
                  () => post.mutateAsync(run.id),
                )}
              />
            </div>

            {status === "posted" && (canDo(perms, "create_payroll_run") || canReverse) && (
              <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
                {canDo(perms, "create_payroll_run") && <div className="space-y-2">
                  <h4 className="text-xs font-medium">{tr("hr:payroll_run_dialog.regulariser_la_periode")}</h4>
                  <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_run_dialog.recalcule")}{" "}{run.period}{" "}{tr("hr:payroll_run_dialog.avec_les_donnees_et_regles_actuelles")}</p>
                  <div className="space-y-1"><Label htmlFor="payroll-regularization-date" className="text-xs">{tr("hr:payroll_run_dialog.date_de_paiement_de_la_regularisation")}</Label>
                    <Input id="payroll-regularization-date" type="date" value={regularizationPayDate} onChange={(e) => setRegularizationPayDate(e.target.value)} className="h-8 text-xs" /></div>
                  <div className="space-y-1"><Label htmlFor="payroll-regularization-reason" className="text-xs">{tr("hr:payroll_run_dialog.motif_de_la_regularisation")}</Label>
                    <Input id="payroll-regularization-reason" value={regularizationReason} onChange={(e) => setRegularizationReason(e.target.value)} className="h-8 text-xs" /></div>
                  <Button size="sm" variant="outline" className="h-8 text-xs" disabled={regularize.isPending || regularizationReason.trim().length < 3 || !regularizationPayDate}
                    onClick={() => regularize.mutate({ runId: run.id, payDate: regularizationPayDate, reason: regularizationReason.trim() }, { onSuccess: () => setRegularizationReason("") })}>
                    {tr("hr:payroll_run_dialog.creer_une_regularisation")}</Button>
                </div>}
                {canReverse && <div className="space-y-2">
                  <h4 className="text-xs font-medium">{tr("hr:payroll_run_dialog.contrepasser_le_cycle")}</h4>
                  <p className="text-[11px] text-muted-foreground">{tr("hr:payroll_run_dialog.annule_l_ecriture_de_paie_par")}</p>
                  <div className="space-y-1"><Label htmlFor="payroll-reverse-date" className="text-xs">{tr("hr:payroll_run_dialog.date_de_contrepassation")}</Label>
                    <Input id="payroll-reverse-date" type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} className="h-8 text-xs" /></div>
                  <div className="space-y-1"><Label htmlFor="payroll-reverse-reason" className="text-xs">{tr("hr:payroll_run_dialog.motif_de_la_contrepassation")}</Label>
                    <Input id="payroll-reverse-reason" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} className="h-8 text-xs" /></div>
                  <ConfirmButton
                    disabled={reverse.isPending || reverseReason.trim().length < 3 || !reverseDate}
                    loading={reverse.isPending}
                    label={tr("hr:payroll_run_dialog.contrepasser")}
                    icon={XCircle}
                    title={tr("hr:payroll_run_dialog.annule_l_ecriture_de_paie_de")}
                    confirmTitle={tr("hr:payroll_run_dialog.confirmer_contrepassation_titre")}
                    confirmDesc={tr("hr:payroll_run_dialog.confirmer_contrepassation_texte")}
                    onConfirm={() => runWithToast(tr("hr:payroll_run_dialog.contrepassation"), () => reverse.mutateAsync({ runId: run.id, reason: reverseReason.trim(), reverseDate }))}
                  />
                </div>}
              </div>
            )}

            {lastPrecheck && (status === "draft" || status === "approved") && (
              <Alert variant={lastPrecheck.passed ? "default" : "destructive"} className="mt-2" data-testid="payroll-precheck">
                {lastPrecheck.passed ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                <AlertTitle className="text-xs">
                  {lastPrecheck.passed ? tr("hr:payroll_run_dialog.precontrole_reussi") : tr("hr:payroll_run_dialog.precontrole_bloquant_n", { count: lastPrecheck.findings.length })}
                  {" · "}{formatDateTime(lastPrecheck.checked_at)}
                </AlertTitle>
                {precheckOutdated && <AlertDescription className="text-xs">{tr("hr:payroll_run_dialog.precontrole_perime")}</AlertDescription>}
                {lastPrecheck.findings.length > 0 && (
                  <AlertDescription className="text-xs">
                    <ul className="list-disc space-y-0.5 pl-4">
                      {lastPrecheck.findings.map((finding, i) => <li key={i}>{finding}</li>)}
                    </ul>
                  </AlertDescription>
                )}
              </Alert>
            )}

            {status === "approved" && !linesError && postingPreview.isSuccess && (!je.balanced || !hasAmounts) && (
              <Alert variant="destructive" className="mt-2">
                <XCircle className="w-4 h-4" />
                <AlertTitle className="text-xs">{tr("hr:payroll_run_dialog.comptabilisation_bloquee")}</AlertTitle>
                <AlertDescription className="text-[11px]">
                  {Number(run.gross_total) <= 0 ? tr("hr:payroll_run_dialog.le_cycle_est_vide_ou_son_2") : tr("hr:payroll_run_dialog.l_ecriture_previsualisee_est_desequilibr", { perms: maskAmount(perms, je.totalDebit), perms2: maskAmount(perms, je.totalCredit) })}
                </AlertDescription>
              </Alert>
            )}
          </TabsContent>

          {/* LINES */}
          <TabsContent value="lines" className="mt-3 space-y-2">
            <div className="flex items-center justify-end gap-2 flex-wrap">
              <Button
                size="sm" variant="outline" className="h-7 text-[11px] gap-1"
                disabled={!canExport || lines.length === 0 || linesError}
                title={exportTip}
                onClick={() => setPreviewOpen("xlsx")}
              >
                {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />}{" "}{tr("hr:payroll_run_dialog.excel")}
              </Button>
              <Button
                size="sm" variant="outline" className="h-7 text-[11px] gap-1"
                disabled={!canExport || lines.length === 0 || linesError}
                title={exportTip}
                onClick={() => setPreviewOpen("csv")}
              >
                {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} CSV
              </Button>
              <Button
                size="sm" variant="outline" className="h-7 text-[11px] gap-1"
                disabled={!canExport || lines.length === 0 || linesError}
                title={exportTip}
                onClick={() => setPreviewOpen("pdf")}
              >
                {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} PDF
              </Button>
              <Button
                size="sm" variant="default" className="h-7 text-[11px] gap-1"
                disabled={!canExport || lines.length === 0 || linesError}
                title={canExport ? tr("hr:payroll_run_dialog.recapitulatif_pdf_kpi_lignes_ecriture") : exportTip}
                onClick={() => {
                  try { exportPayrollRunRecapPDF(run, lines, perms, postingPreview.data ?? null); }
                  catch (e) { toast.error((e as Error).message); }
                }}
              >
                {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />}{" "}{tr("hr:payroll_run_dialog.recap")}
              </Button>
            </div>

            {linesLoading ? (
              <p className="text-xs text-muted-foreground py-6 text-center flex items-center justify-center gap-2">
                <Loader2 className="w-3 h-3 animate-spin" />{" "}{tr("hr:payroll_run_dialog.chargement_des_lignes")}
              </p>
            ) : linesError ? (
              <p role="alert" className="text-xs text-destructive py-6 text-center">{tr("hr:payroll_run_dialog.l_etat_des_lignes_est_inconnu")}</p>
            ) : lines.length === 0 ? (
              <Alert>
                <AlertTitle className="text-xs">{tr("hr:payroll_run_dialog.aucune_ligne")}</AlertTitle>
                <AlertDescription className="text-[11px]">
                  {tr("hr:payroll_run_dialog.cliquez_sur_generer_les_lignes_pour")}
                </AlertDescription>
              </Alert>
            ) : (
              <div className="overflow-auto max-h-[40vh] border border-border rounded-md">
                <Table aria-label={tr("hr:payroll_run_dialog.lignes_du_cycle_de_paie")} mobileColumns={[{ label: tr("hr:payroll_run_dialog.employe"), kind: "primary" }, { label: tr("hr:payroll_run_dialog.brut") }, { label: tr("hr:payroll_run_dialog.cotisations_salariales") }, { label: tr("hr:payroll_run_dialog.impot_sur_salaire") }, { label: tr("hr:payroll_run_dialog.net") }, { label: tr("hr:payroll_run_dialog.cotisations_patronales") }, { label: tr("hr:payroll_run_dialog.detail"), kind: "actions" }]} className="w-full text-xs md:min-w-[40rem]">
                  <TableHeader className="bg-muted/30 sticky top-0">
                    <TableRow className="border-b border-border">
                      <Th>{tr("hr:payroll_run_dialog.employe")}</Th>
                      <Th className="text-right">{tr("hr:payroll_run_dialog.brut")}</Th>
                      <Th className="text-right">{tr("hr:payroll_run_dialog.cotisations_salariales")}</Th>
                      <Th className="text-right">{tr("hr:payroll_run_dialog.impot_sur_salaire")}</Th>
                      <Th className="text-right">{tr("hr:payroll_run_dialog.net")}</Th>
                      <Th className="text-right">{tr("hr:payroll_run_dialog.cotisations_patronales")}</Th>
                      {perms.canViewSensitive && <Th>{tr("hr:payroll_run_dialog.detail")}</Th>}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((l) => (
                      <TableRow key={l.id} className="border-b border-border/50">
                        <TableCell className="px-3 py-1.5 text-[11px]">{l.employee ? `${l.employee.first_name} ${l.employee.last_name} · ${l.employee.matricule}` : l.employee_id.slice(0, 8)}</TableCell>
                        <TableCell className="px-3 py-1.5 text-right font-mono">{maskAmount(perms, +l.gross)}</TableCell>
                        <TableCell className="px-3 py-1.5 text-right font-mono">{maskAmount(perms, +l.deductions)}</TableCell>
                        <TableCell className="px-3 py-1.5 text-right font-mono">{maskAmount(perms, +l.taxes)}</TableCell>
                        <TableCell className="px-3 py-1.5 text-right font-mono font-semibold">{maskAmount(perms, +l.net)}</TableCell>
                        <TableCell className="px-3 py-1.5 text-right font-mono">{maskAmount(perms, +l.employer_charges)}</TableCell>
                        {perms.canViewSensitive && <TableCell className="px-3 py-1.5"><Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={(event) => { componentDetailTrigger.current = event.currentTarget; setComponentEmployee({ id: l.employee_id, name: l.employee ? `${l.employee.first_name} ${l.employee.last_name} · ${l.employee.matricule}` : l.employee_id.slice(0, 8), gross: Number(l.gross), deductions: Number(l.deductions), taxes: Number(l.taxes), net: Number(l.net), employerCharges: Number(l.employer_charges), matricule: l.employee?.matricule ?? null, jobTitle: jobTitleLabel(l.employee?.job_title), department: l.department_snapshot ?? null, hireDate: l.employee?.hire_date ?? null, paymentMethod: paymentMethodOf(l.employee_id) }); }}>{tr("hr:payroll_run_dialog.bulletin")}</Button></TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="variables" className="mt-3">
            <PayrollVariablesPanel runId={run.id} status={status} />
            <PayrollExitSettlementPanel runId={run.id} status={status} />
          </TabsContent>

          {/* JE PREVIEW */}
          <TabsContent value="preview" className="mt-3 space-y-3">
            {lines.length === 0 ? (
              <Alert>
                <AlertTitle className="text-xs">{tr("hr:payroll_run_dialog.rien_a_previsualiser")}</AlertTitle>
                <AlertDescription className="text-[11px]">{tr("hr:payroll_run_dialog.generez_d_abord_les_lignes_de")}</AlertDescription>
              </Alert>
            ) : (
              <>
                <Alert variant={je.balanced ? "default" : "destructive"}>
                  {je.balanced ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                  <AlertTitle className="text-xs">
                    {je.missingRoles.length > 0 ? tr("hr:payroll_run_dialog.parametrage_comptable_incomplet") : je.balanced ? tr("hr:payroll_run_dialog.ecriture_equilibree") : tr("hr:payroll_run_dialog.ecriture_desequilibree_la_comptabilisati")}
                  </AlertTitle>
                  <AlertDescription className="text-[11px] font-mono">
                    {tr("hr:payroll_run_dialog.total_debit")}{" "}{formatNumber(je.totalDebit)} {run.payroll_currency_code ?? "—"}{" "}{tr("hr:payroll_run_dialog.total_credit")}{" "}{formatNumber(je.totalCredit)} {run.payroll_currency_code ?? "—"}
                    {je.missingRoles.length > 0 && tr("hr:payroll_run_dialog.roles_sans_compte_v", { v: je.missingRoles.join(", ") })}
                    {je.missingRoles.length === 0 && !je.balanced && tr("hr:payroll_run_dialog.ecart_v_v2", { v: formatNumber(je.totalDebit - je.totalCredit), v2: run.payroll_currency_code ?? "—" })}
                  </AlertDescription>
                </Alert>

                <div className="border border-border rounded-md overflow-hidden">
                  <Table aria-label={tr("hr:payroll_run_dialog.ecriture_comptable_de_paie")} mobileColumns={[{ label: tr("hr:payroll_run_dialog.compte"), kind: "primary" }, { label: tr("hr:payroll_run_dialog.libelle"), wide: true }, { label: tr("hr:payroll_run_dialog.debit") }, { label: tr("hr:payroll_run_dialog.credit") }]} className="w-full text-xs md:min-w-[28rem]">
                    <TableHeader className="bg-muted/30">
                      <TableRow className="border-b border-border">
                        <Th>{tr("hr:payroll_run_dialog.compte")}</Th><Th>{tr("hr:payroll_run_dialog.libelle")}</Th>
                        <Th className="text-right">{tr("hr:payroll_run_dialog.debit")}</Th><Th className="text-right">{tr("hr:payroll_run_dialog.credit")}</Th>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {je.lines.map((l, i) => (
                        <TableRow key={i} className="border-b border-border/50">
                          <TableCell className="px-3 py-1.5 font-mono text-primary">{l.account}</TableCell>
                          <TableCell className="px-3 py-1.5">{l.label}</TableCell>
                          <TableCell className="px-3 py-1.5 text-right font-mono">{l.debit ? maskAmount(perms, l.debit) : "—"}</TableCell>
                          <TableCell className="px-3 py-1.5 text-right font-mono">{l.credit ? maskAmount(perms, l.credit) : "—"}</TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-muted/40 font-semibold">
                        <TableCell colSpan={2} className="px-3 py-2 text-right">{tr("hr:payroll_run_dialog.totaux")}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono">{maskAmount(perms, je.totalDebit)}</TableCell>
                        <TableCell className="px-3 py-2 text-right font-mono">{maskAmount(perms, je.totalCredit)}</TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </div>

                <p className="text-[11px] text-muted-foreground flex items-start gap-1.5">
                  <ShieldCheck className="w-3 h-3 mt-0.5 flex-shrink-0" />
                  {tr("hr:payroll_run_dialog.apercu_calcule_par_le_meme_moteur")}
                  <code className="mx-1 px-1 bg-muted rounded break-all">post_payroll_run</code>
                  {tr("hr:payroll_run_dialog.et_verifiee_par")}{" "}<code className="mx-1 px-1 bg-muted rounded break-all">enforce_balanced_entry</code>.
                </p>
              </>
            )}
          </TabsContent>

          {/* AUDIT */}
          <TabsContent value="audit" className="mt-3 space-y-2">
            {!canAudit ? (
              <p className="text-xs text-muted-foreground py-6 text-center">{tr("hr:payroll_run_dialog.le_droit_auditer_la_paie_doit")}</p>
            ) : auditQuery.isLoading ? (
              <p className="text-xs text-muted-foreground py-6 text-center">{tr("hr:payroll_run_dialog.chargement_de_l_historique")}</p>
            ) : auditQuery.isError ? (
              <Alert variant="destructive">
                <XCircle className="w-4 h-4" />
                <AlertTitle className="text-xs">{tr("hr:payroll_run_dialog.historique_indisponible")}</AlertTitle>
                <AlertDescription className="text-[11px] flex items-center justify-between gap-3 flex-wrap">
                  <span>{auditQuery.error instanceof Error ? auditQuery.error.message : tr("hr:payroll_run_dialog.l_audit_du_cycle_n_a")}</span>
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => void auditQuery.refetch()}>{tr("hr:payroll_run_dialog.reessayer")}</Button>
                </AlertDescription>
              </Alert>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Select value={auditEvent} onValueChange={(v) => { setAuditEvent(v as typeof auditEvent); setAuditPage(1); }}>
                  <SelectTrigger aria-label={tr("hr:payroll_run_dialog.filtrer_les_evenements_du_cycle_de")} className="h-7 text-[11px] w-48 max-w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{tr("hr:payroll_run_dialog.tous_les_evenements")}</SelectItem>
                    <SelectItem value="created">{tr("hr:payroll_run_dialog.creation")}</SelectItem>
                    <SelectItem value="lines_generated">{tr("hr:payroll_run_dialog.generation_des_lignes_2")}</SelectItem>
                    <SelectItem value="prechecked">{tr("hr:payroll_run_dialog.precontrole")}</SelectItem>
                    <SelectItem value="approved">{tr("hr:payroll_run_dialog.approbation")}</SelectItem>
                    <SelectItem value="posted">{tr("hr:payroll_run_dialog.comptabilisation")}</SelectItem>
                    <SelectItem value="status_changed">{tr("hr:payroll_run_dialog.autre_changement_de_statut")}</SelectItem>
                    <SelectItem value="deleted">{tr("hr:payroll_run_dialog.suppression")}</SelectItem>
                  </SelectContent>
                </Select>
                <span className="text-[11px] text-muted-foreground ml-auto">{auditTotal}{" "}{tr("hr:payroll_run_dialog.evenement_s")}</span>
              </div>
            )}

            {canAudit && !auditQuery.isLoading && !auditQuery.isError && auditView.length === 0 ? (
              <p className="text-xs text-muted-foreground py-6 text-center">
                {tr("hr:payroll_run_dialog.aucun_evenement_de_workflow_n_est")}
              </p>
            ) : canAudit && !auditQuery.isLoading && !auditQuery.isError ? (
              <div className="space-y-1.5">
                {auditView.map((a) => (
                  <div key={a.id} className="flex items-center gap-2 text-[11px] border border-border rounded-md px-2 py-1.5">
                    <Badge variant="outline" className="text-[10px]">{AUDIT_EVENT_LABEL[a.event_type] ?? a.event_type}</Badge>
                    <span className="font-mono">{a.from_status ? `${a.from_status} → ` : ""}{a.to_status ?? "—"}</span>
                    {typeof a.details.line_count === "number" && <span>{a.details.line_count}{" "}{tr("hr:payroll_run_dialog.ligne_s")}</span>}
                    <span className="text-muted-foreground">{a.performed_by ? tr("hr:payroll_run_dialog.par_v", { v: a.performed_by.slice(0, 8) }) : tr("hr:payroll_run_dialog.utilisateur_systeme")}</span>
                    <span className="text-muted-foreground ml-auto">{a.created_at.slice(0, 16).replace("T", " ")}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {canAudit && !auditQuery.isError && auditPages > 1 && (
              <div className="flex items-center justify-end gap-2 pt-1 flex-wrap">
                <Button
                  size="sm" variant="outline" className="h-7 text-[11px] gap-1"
                  disabled={auditPage <= 1}
                  onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="w-3 h-3" />{" "}{tr("hr:payroll_run_dialog.prec")}
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  {tr("hr:payroll_run_dialog.page")}{" "}{auditPage} / {auditPages}
                </span>
                <Button
                  size="sm" variant="outline" className="h-7 text-[11px] gap-1"
                  disabled={auditPage >= auditPages}
                  onClick={() => setAuditPage((p) => Math.min(auditPages, p + 1))}
                >
                  {tr("hr:payroll_run_dialog.suiv")}{" "}<ChevronRight className="w-3 h-3" />
                </Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
        <PayrollComponentLinesDialog runId={run.id} run={{ period: run.period, pay_date: run.pay_date, payroll_currency_code: run.payroll_currency_code }} employee={componentEmployee} open={!!componentEmployee}
          onOpenChange={(next) => { if (!next) { setComponentEmployee(null); requestAnimationFrame(() => componentDetailTrigger.current?.focus()); } }} canExport={canExport} />
      </DialogContent>

      <PayrollExportPreviewDialog
        open={previewOpen !== null}
        onOpenChange={(v) => !v && setPreviewOpen(null)}
        format={previewOpen === "pdf" ? "PDF" : previewOpen === "xlsx" ? "Excel" : "CSV"}
        title={tr("hr:payroll_run_dialog.lignes_de_paie_period", { period: run.period })}
        currency={run.payroll_currency_code}
        perms={perms}
        balanced={lines.length === 0 ? undefined : je.balanced}
        totalDebit={je.totalDebit}
        totalCredit={je.totalCredit}
        missingRoles={je.missingRoles}
        columns={[
          { key: "employee", header: tr("hr:payroll_run_dialog.employe") },
          { key: "currency", header: tr("hr:payroll_run_dialog.devise") },
          { key: "gross", header: tr("hr:payroll_run_dialog.brut") },
          { key: "deductions", header: tr("hr:payroll_run_dialog.cotisations_salariales") },
          { key: "taxes", header: tr("hr:payroll_run_dialog.impot_sur_salaire") },
          { key: "net", header: tr("hr:payroll_run_dialog.net") },
          { key: "employer_charges", header: tr("hr:payroll_run_dialog.cotisations_patronales") },
        ]}
        rows={lines.map((l) => ({
          employee: l.employee ? `${l.employee.first_name} ${l.employee.last_name} · ${l.employee.matricule}` : tr("hr:payroll_run_dialog.salarie_historique_introuvable"),
          currency: run.payroll_currency_code ?? tr("hr:payroll_run_dialog.devise_non_enregistree"),
          gross: maskAmount(perms, +l.gross),
          deductions: maskAmount(perms, +l.deductions),
          taxes: maskAmount(perms, +l.taxes),
          net: maskAmount(perms, +l.net),
          employer_charges: maskAmount(perms, +l.employer_charges),
        }))}
        onConfirm={() => {
          if (previewOpen === "csv" || previewOpen === "xlsx") {
            const view = canDo(perms, "view_sensitive");
            const rows = lines.map((l: PayrollLine) => ({
                employee: l.employee ? `${l.employee.first_name} ${l.employee.last_name} · ${l.employee.matricule}` : tr("hr:payroll_run_dialog.salarie_historique_introuvable"),
                currency: run.payroll_currency_code ?? tr("hr:payroll_run_dialog.devise_non_enregistree"),
                gross: view ? l.gross : tr("hr:payroll_run_dialog.masque"),
                deductions: view ? l.deductions : tr("hr:payroll_run_dialog.masque"),
                taxes: view ? l.taxes : tr("hr:payroll_run_dialog.masque"),
                net: view ? l.net : tr("hr:payroll_run_dialog.masque"),
                employer_charges: view ? l.employer_charges : tr("hr:payroll_run_dialog.masque"),
              }));
            const columns = [
                { key: "employee", header: tr("hr:payroll_run_dialog.employe") },
                { key: "currency", header: tr("hr:payroll_run_dialog.devise") },
                { key: "gross", header: tr("hr:payroll_run_dialog.brut") },
                { key: "deductions", header: tr("hr:payroll_run_dialog.cotisations_salariales") },
                { key: "taxes", header: tr("hr:payroll_run_dialog.impot_sur_salaire") },
                { key: "net", header: tr("hr:payroll_run_dialog.net") },
                { key: "employer_charges", header: tr("hr:payroll_run_dialog.cotisations_patronales") },
              ] as const;
            if (previewOpen === "csv") {
              exportToCSV(rows, [...columns], `paie-${run.period}-lignes`);
            } else {
              exportToXLSX(rows, [...columns], `paie-${run.period}-lignes`, tr("hr:payroll_run_dialog.lines_sheet"));
            }
          } else if (previewOpen === "pdf") {
            exportToPDF<PayrollLine>({
              filename: `payroll-${run.period}-lines`,
              title: tr("hr:payroll_run_dialog.lignes_de_paie_period", { period: run.period }),
              subtitle: tr("hr:payroll_run_dialog.date_paie_v_devise_v2_statut", { v: dateFr(run.pay_date ?? ""), v2: run.payroll_currency_code ?? tr("hr:payroll_run_dialog.unknown_currency"), label: meta.label, length: lines.length }),
              columns: [
                { key: "employee", header: tr("hr:payroll_run_dialog.employe"), format: (r) => r.employee ? `${r.employee.first_name} ${r.employee.last_name} · ${r.employee.matricule}` : tr("hr:payroll_run_dialog.employee_not_found") },
                { key: "currency", header: tr("hr:payroll_run_dialog.devise"), format: () => run.payroll_currency_code ?? tr("hr:payroll_run_dialog.devise_non_enregistree") },
                { key: "gross", header: tr("hr:payroll_run_dialog.brut"), format: (r) => maskAmount(perms, +r.gross) },
                { key: "deductions", header: tr("hr:payroll_run_dialog.cotisations_salariales"), format: (r) => maskAmount(perms, +r.deductions) },
                { key: "taxes", header: tr("hr:payroll_run_dialog.impot_sur_salaire"), format: (r) => maskAmount(perms, +r.taxes) },
                { key: "net", header: tr("hr:payroll_run_dialog.net"), format: (r) => maskAmount(perms, +r.net) },
                { key: "employer_charges", header: tr("hr:payroll_run_dialog.cotisations_patronales"), format: (r) => maskAmount(perms, +r.employer_charges) },
              ],
              rows: lines,
            });
          }
        }}
      />
    </Dialog>
  );
}

function EntryLink({ entryId }: { entryId: string }) {
  return (
    <Link className="text-primary underline underline-offset-2" to={`/journal/transactions?entry=${entryId}`} data-testid="payroll-entry-link">
      {tr("hr:payroll_run_dialog.voir_l_ecriture")}
    </Link>
  );
}

function Info({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="border border-border rounded-md px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className={mono ? "font-mono text-xs" : "text-xs"}>{value}</div>
    </div>
  );
}

function Th({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <TableHead className={`h-auto text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider ${className}`}>{children}</TableHead>;
}

function ConfirmButton({
  disabled, loading, label, icon: Icon, variant = "outline", title, confirmTitle, confirmDesc, onConfirm,
}: {
  disabled: boolean; loading?: boolean; label: string; icon: typeof Play;
  variant?: "default" | "outline";
  title: string; confirmTitle: string; confirmDesc: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant={variant} className="h-8 text-xs gap-1" disabled={disabled} title={title}>
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Icon className="w-3 h-3" />}
          {loading ? `${label}…` : label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{confirmTitle}</AlertDialogTitle>
          <AlertDialogDescription>{confirmDesc}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{tr("hr:payroll_run_dialog.annuler")}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{tr("hr:payroll_run_dialog.confirmer")}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
