import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { AlertTriangle, CheckCircle2, Clock, ThumbsUp, ThumbsDown, MessageSquare, Loader2, Download, History, Lock } from "lucide-react";
import {
  useThreeWayMatch, useProcurementKpis, useApprovalQueue, useApproveStep, useRejectStep,
  useRecordMatchDecision, useProcurementSLA, useProcurementAudit, useMyProcurementRoles, useReceivedNotInvoiced,
} from "@/hooks/use-procurement-data";
import { useMyDelegatedApprovals } from "@/hooks/use-approval-delegations";
import { levelPermission } from "@/lib/approval-separation";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { Input } from "@/components/ui/input";
import { ReceivedNotInvoicedPanel } from "@/components/ReceivedNotInvoiced";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";


const fmt = (n: number) => formatNumber(n ?? 0, { maximumFractionDigits: 0 });

const statusBadge = (s: string) => {
  if (s === "matched") return <Badge className="bg-success text-success-foreground"><CheckCircle2 className="w-3 h-3 mr-1" />{tr("procurement:control.matched")}</Badge>;
  if (s === "discrepancy") return <Badge variant="destructive"><AlertTriangle className="w-3 h-3 mr-1" />{tr("procurement:shared.variance")}</Badge>;
  return <Badge variant="outline"><Clock className="w-3 h-3 mr-1" />{tr("procurement:shared.pending")}</Badge>;
};

// ── 3WM Decision Dialog ──
function MatchDecisionDialog({ po, decision, onClose }: { po: any | null; decision: "accepted" | "revision_requested"; onClose: () => void }) {
  const { t } = useTranslation("procurement");
  const [reason, setReason] = useState("");
  const mut = useRecordMatchDecision();
  if (!po) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {decision === "accepted" ? t("control.accept_the_match") : t("control.request_a_revision")} — {po.po_number}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2 text-xs">
          <div>{t("control.po_total")} <span className="font-mono">{fmt(po.po_total)}</span></div>
          <div>{t("control.gr_value")} <span className="font-mono">{fmt(po.gr_value)}</span></div>
          <div>{t("control.ap_value")} <span className="font-mono">{fmt(po.ap_value)}</span></div>
          {decision === "accepted" && <p className="text-muted-foreground">{t("control.acceptance_scope")}</p>}
          <Label className="text-xs mt-2 block">{t("shared.reason")} {decision === "accepted" ? t("control.required") : t("control.details")}</Label>
          <Textarea aria-label={t("control.reason_for_the_decision")} value={reason} onChange={(e) => setReason(e.target.value)} rows={4} placeholder={t("control.justification")} />
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={!reason || mut.isPending}
            onClick={async () => { await mut.mutateAsync({ po_id: po.po_id, decision, reason }); onClose(); }}>
            {mut.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("shared.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Approval Decision Dialog ──
function ApprovalDialog({ row, action, onClose }: { row: any | null; action: "approve" | "reject"; onClose: () => void }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const [comment, setComment] = useState("");
  const approve = useApproveStep();
  const reject = useRejectStep();
  if (!row) return null;
  const isReject = action === "reject";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isReject ? t("shared.reject") : t("shared.approve")} {row.doc_type} — {row.level_label}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 text-xs">
          <div>{t("control.amount")} <span className="font-mono">{fmt(row.amount)} {base}</span></div>
          <Label className="text-xs">{t("shared.comment")} {isReject ? t("control.required") : t("control.optional")}</Label>
          <Textarea aria-label={t("control.comment_on_the_decision")} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" variant={isReject ? "destructive" : "default"}
            disabled={(isReject && !comment) || approve.isPending || reject.isPending}
            onClick={async () => {
              if (isReject) await reject.mutateAsync({ id: row.id, comment });
              else await approve.mutateAsync({ id: row.id, comment: comment || undefined });
              onClose();
            }}>
            {(approve.isPending || reject.isPending) && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}
            {isReject ? t("shared.reject") : t("shared.approve")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main page ──
export default function ProcurementControl() {
  const { t } = useTranslation("procurement");
  const [filter, setFilter] = useState<"all" | "discrepancy" | "matched" | "pending">("all");
  const { data: rows, isLoading } = useThreeWayMatch(filter);
  const { data: kpis } = useProcurementKpis();
  const { data: approvals, isLoading: loadingAppr } = useApprovalQueue(undefined, "pending");
  const { data: sla, isLoading: loadingSLA } = useProcurementSLA();
  const { data: settings } = useProcurementSettings();
  const { data: perms } = useMyProcurementRoles();

  const [matchAction, setMatchAction] = useState<{ po: any; decision: "accepted" | "revision_requested" } | null>(null);
  const [approvalAction, setApprovalAction] = useState<{ row: any; action: "approve" | "reject" } | null>(null);
  const [auditFilters, setAuditFilters] = useState<{ dateFrom?: string; dateTo?: string; eventType?: string }>({ eventType: "all" });
  const { data: audit, isLoading: loadingAudit } = useProcurementAudit(auditFilters);

  // SLA thresholds (hours/days)
  const SLA_PR_HOURS = Number(settings?.sla_pr_hours ?? 48);
  const SLA_PO_HOURS = Number(settings?.sla_pr_to_po_hours ?? 24);
  const SLA_GR_DAYS = Number(settings?.sla_po_to_gr_days ?? 14);
  const SLA_AP_DAYS = Number(settings?.sla_gr_to_ap_days ?? 7);


  const { data: delegated = [] } = useMyDelegatedApprovals();
  const canApproveLevel = (n: number, kind: "PR" | "PO") =>
    delegated.some((d) => d.doc_types.includes(kind) && d.permissions.includes(levelPermission(kind, n)))
    || (n <= 1 ? !!perms?.canApproveL1 : n === 2 ? !!perms?.canApproveL2 : !!perms?.canApproveL3);

  const { data: received } = useReceivedNotInvoiced();
  const awaitingInvoice = new Set((received ?? []).filter((r) => r.overdue).map((r) => r.po_id));
  // Une commande reçue sans facture n'a pas de délai mesuré : elle est signalée tant que la facture est attendue.
  const breachesOf = (r: any): string[] => [
    r.pr_cycle_hours > SLA_PR_HOURS && "PR", r.pr_to_po_hours > SLA_PO_HOURS && t("control.pr_to_po"), r.po_to_gr_days > SLA_GR_DAYS && t("control.po_to_gr"),
    (r.gr_to_ap_days > SLA_AP_DAYS || awaitingInvoice.has(r.po_id)) && t("control.gr_to_ap"),
  ].filter(Boolean) as string[];
  const exportSLA = (format: ExportFormat) => exportTable(format, (sla ?? []).map((r: any) => ({
    pr: r.pr_number ?? "", po: r.po_number ?? "", h1: r.pr_cycle_hours, h2: r.pr_to_po_hours, j1: r.po_to_gr_days, j2: r.gr_to_ap_days,
    alertes: breachesOf(r).join(", ") || "OK",
  })), [{ key: "pr", header: "PR" }, { key: "po", header: "PO" }, { key: "h1", header: t("control.pr_cycle_h_threshold", { sla_pr_hours: SLA_PR_HOURS }) },
    { key: "h2", header: t("control.pr_po_h_threshold", { sla_po_hours: SLA_PO_HOURS }) }, { key: "j1", header: t("control.po_gr_d_threshold", { sla_gr_days: SLA_GR_DAYS }) },
    { key: "j2", header: t("control.gr_ap_d_threshold", { sla_ap_days: SLA_AP_DAYS }) }, { key: "alertes", header: t("control.alerts") }], "delais-du-cycle-achats", t("control.purchasing_cycle_times"));

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.finance") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("control.control") }]} />
      <GuidanceBanner title={t("control.purchasing_control")}
        description={t("control.three_way_matching_approval_queue")} />

      <PageHeader title={t("control.purchasing_control")} />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <Card className="border-border"><CardContent className="p-4">
          <div className="text-xs text-muted-foreground mb-1">{t("control.open_prs")}</div>
          <div className="text-xl font-bold">{kpis?.pr_open ?? 0}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="text-xs text-muted-foreground mb-1">{t("control.pending_pos")}</div>
          <div className="text-xl font-bold">{kpis?.po_pending ?? 0}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="text-xs text-muted-foreground mb-1">{t("control.to_approve")}</div>
          <div className="text-xl font-bold text-warning">{approvals?.length ?? 0}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="text-xs text-muted-foreground mb-1">{t("control.3wm_variances")}</div>
          <div className="text-xl font-bold text-destructive">{kpis?.tw_discrepancies ?? 0}</div>
        </CardContent></Card>
      </div>

      <Tabs defaultValue="threeway" className="min-w-0 max-w-full">
        <TabsList>
          <TabsTrigger value="threeway">{t("shared.three_way_matching")}</TabsTrigger>
          <TabsTrigger value="approvals">{t("control.approvals", { count: approvals?.length ?? 0 })}</TabsTrigger>
          <TabsTrigger value="received">{t("control.received_not_invoiced", { count: awaitingInvoice.size })}</TabsTrigger>
          <TabsTrigger value="sla">{t("control.cycle_times")}</TabsTrigger>
          <TabsTrigger value="audit"><History className="w-3 h-3 mr-1" />{t("control.audit")}</TabsTrigger>
        </TabsList>


        {/* 3-Way Match Tab */}
        <TabsContent value="threeway">
          <Card className="border-border">
            <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap sm:items-center">
              <CardTitle className="text-sm">{t("control.po_gr_ap_tolerance_pct", { three_way_tolerance_pct: settings?.three_way_tolerance_pct ?? 2 })}</CardTitle>
              <Tabs value={filter} onValueChange={(v) => setFilter(v as any)} className="min-w-0 w-full max-w-full sm:w-auto">
                <TabsList>
                  <TabsTrigger value="all">{t("control.all")}</TabsTrigger>
                  <TabsTrigger value="discrepancy">{t("control.variances")}</TabsTrigger>
                  <TabsTrigger value="matched">{t("control.matched_2")}</TabsTrigger>
                  <TabsTrigger value="pending">{t("shared.pending")}</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              {isLoading ? (
                <div className="space-y-2">{[1,2,3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
              ) : !rows || rows.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">{t("control.no_lines")}</div>
              ) : (
                <Table aria-label={t("control.order_receipt_invoice_matching")}>
                  <TableHeader><TableRow>
                    <TableHead>{t("control.po")}</TableHead><TableHead>{t("shared.supplier")}</TableHead>
                    <TableHead className="text-right">{t("control.po")}</TableHead><TableHead className="text-right">{t("control.gr")}</TableHead>
                    <TableHead className="text-right">{t("control.ap")}</TableHead><TableHead className="text-right">{t("control.gr_ap_variance")}</TableHead>
                    <TableHead>{t("shared.status")}</TableHead><TableHead>{t("shared.actions")}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.po_id}>
                        <TableCell className="font-mono text-xs">{r.po_number}</TableCell>
                        <TableCell className="text-xs">{r.supplier_name ?? "—"}</TableCell>
                        <TableCell className="text-right text-xs">{fmt(r.po_total)}</TableCell>
                        <TableCell className="text-right text-xs">{fmt(r.gr_value)}</TableCell>
                        <TableCell className="text-right text-xs">{fmt(r.ap_value)}</TableCell>
                        <TableCell className={`text-right text-xs ${Math.abs(r.gr_vs_ap_diff) > 0 ? "text-destructive" : ""}`}>{fmt(r.gr_vs_ap_diff)}</TableCell>
                        <TableCell>{statusBadge(r.match_status)}</TableCell>
                        <TableCell>
                          {r.match_status === "discrepancy" && (
                            perms?.can3WM ? (
                              <div className="flex gap-1 flex-wrap">
                                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-success"
                                  onClick={() => setMatchAction({ po: r, decision: "accepted" })}>
                                  <ThumbsUp className="w-3 h-3 mr-1" />{t("control.accept")}
                                </Button>
                                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-warning"
                                  onClick={() => setMatchAction({ po: r, decision: "revision_requested" })}>
                                  <MessageSquare className="w-3 h-3 mr-1" />{t("control.revision")}
                                </Button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1">
                                <Lock className="w-3 h-3" />{t("control.3wm_role_required")}
                              </span>
                            )
                          )}
                        </TableCell>

                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Approval Queue Tab */}
        <TabsContent value="approvals">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("control.pr_po_approval_queue")}</CardTitle></CardHeader>
            <CardContent className="p-4 pt-2">
              {loadingAppr ? (
                <div className="space-y-2">{[1,2,3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
              ) : !approvals || approvals.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">{t("control.no_pending_approvals")}</div>
              ) : (
                <Table aria-label={t("control.purchasing_approval_queue")}>
                  <TableHeader><TableRow>
                    <TableHead>{t("shared.type")}</TableHead><TableHead>{t("control.level")}</TableHead><TableHead>{t("control.approver")}</TableHead>
                    <TableHead className="text-right">{t("shared.amount")}</TableHead><TableHead>{t("control.sla")}</TableHead>
                    <TableHead>{t("shared.actions")}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {approvals.map((a: any) => {
                      const overdue = new Date(a.sla_due_at) < new Date();
                      return (
                        <TableRow key={a.id}>
                          <TableCell><Badge variant="outline" className="text-[10px]">{a.doc_type}</Badge></TableCell>
                          <TableCell className="text-xs font-medium">{a.level_label}</TableCell>
                          <TableCell className="text-xs">{a.approver_role}</TableCell>
                          <TableCell className="text-right text-xs font-mono">{fmt(a.amount)}</TableCell>
                          <TableCell className={`text-xs ${overdue ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                            {formatDateTime(a.sla_due_at)}
                          </TableCell>
                          <TableCell>
                            {canApproveLevel(a.level_order, a.doc_type) ? (
                              <div className="flex gap-1 flex-wrap">
                                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-success"
                                  onClick={() => setApprovalAction({ row: a, action: "approve" })}>
                                  <ThumbsUp className="w-3 h-3 mr-1" />{t("shared.approve")}
                                </Button>
                                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive"
                                  onClick={() => setApprovalAction({ row: a, action: "reject" })}>
                                  <ThumbsDown className="w-3 h-3 mr-1" />{t("shared.reject")}
                                </Button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-muted-foreground inline-flex items-center gap-1">
                                <Lock className="w-3 h-3" />{t("control.l_role_required", { level_order: a.level_order })}
                              </span>
                            )}
                          </TableCell>

                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="received"><ReceivedNotInvoicedPanel /></TabsContent>

        {/* SLA Tab */}
        <TabsContent value="sla">
          <Card className="border-border">
            <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap">
              <div>
                <CardTitle className="text-sm">{t("control.cycle_time_pr_po_gr")}</CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  {t("control.thresholds_pr_h_pr_po", { sla_pr_hours: SLA_PR_HOURS, sla_po_hours: SLA_PO_HOURS, sla_gr_days: SLA_GR_DAYS, sla_ap_days: SLA_AP_DAYS })}
                </p>
              </div>
              <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
                <Button asChild size="sm" variant="ghost" className="h-7 text-[11px]">
                  <a href="/procurement/settings">{t("control.configure_sla")}</a>
                </Button>
                <ExportMenu size="sm" variant="outline" onPick={exportSLA} disabled={!sla || sla.length === 0}>
                  <Download className="w-3 h-3 mr-1" />{t("control.export_csv")}
                </ExportMenu>
              </div>

            </CardHeader>

            <CardContent className="p-4 pt-2">
              {loadingSLA ? (
                <div className="space-y-2">{[1,2,3].map(i => <Skeleton key={i} className="h-10 w-full" />)}</div>
              ) : !sla || sla.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">{t("control.no_data")}</div>
              ) : (
                <Table aria-label={t("control.purchasing_cycle_times")}>
                  <TableHeader><TableRow>
                    <TableHead>{t("control.pr")}</TableHead><TableHead>{t("control.po")}</TableHead>
                    <TableHead className="text-right">{t("control.pr_cycle_h")}</TableHead>
                    <TableHead className="text-right">{t("control.pr_to_po_h")}</TableHead>
                    <TableHead className="text-right">{t("control.po_to_gr_d")}</TableHead>
                    <TableHead className="text-right">{t("control.gr_to_ap_d")}</TableHead>
                    <TableHead>{t("control.alert")}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {sla.map((r: any) => {
                      const breaches = breachesOf(r);
                      const cell = (val: number | null, breach: boolean) =>
                        <TableCell className={`text-right text-xs font-mono ${breach ? "text-destructive font-semibold" : ""}`}>
                          {val == null ? "—" : Number(val).toFixed(1)}
                        </TableCell>;
                      return (
                        <TableRow key={r.po_id}>
                          <TableCell className="font-mono text-xs">{r.pr_number ?? "—"}</TableCell>
                          <TableCell className="font-mono text-xs">{r.po_number}</TableCell>
                          {cell(r.pr_cycle_hours, r.pr_cycle_hours > SLA_PR_HOURS)}
                          {cell(r.pr_to_po_hours, r.pr_to_po_hours > SLA_PO_HOURS)}
                          {cell(r.po_to_gr_days, r.po_to_gr_days > SLA_GR_DAYS)}
                          {cell(r.gr_to_ap_days, r.gr_to_ap_days > SLA_AP_DAYS)}
                          <TableCell>
                            {breaches.length > 0
                              ? <Badge variant="destructive" className="text-[10px]"><AlertTriangle className="w-3 h-3 mr-1" />{breaches.join(", ")}</Badge>
                              : <Badge className="bg-success text-success-foreground text-[10px]">{t("shared.ok")}</Badge>}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Audit Trail Tab */}
        <TabsContent value="audit">
          <Card className="border-border">
            <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap">
              <div>
                <CardTitle className="text-sm">{t("control.audit_log_purchasing_actions")}</CardTitle>
                <p className="text-[11px] text-muted-foreground">{t("control.approvals_rejections_requisition_order_conversions")}</p>
              </div>
              <div className="grid w-full min-w-0 grid-cols-1 gap-3 sm:flex sm:w-auto sm:flex-wrap sm:items-end">
                <div>
                  <Label className="text-[10px]">{t("control.from")}</Label>
                  <Input aria-label={t("control.from")} type="date" className="h-7 text-xs" value={auditFilters.dateFrom ?? ""}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, dateFrom: e.target.value || undefined }))} />
                </div>
                <div>
                  <Label className="text-[10px]">{t("control.to")}</Label>
                  <Input aria-label={t("control.to")} type="date" className="h-7 text-xs" value={auditFilters.dateTo ?? ""}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, dateTo: e.target.value || undefined }))} />
                </div>
                <div>
                  <Label className="text-[10px]">{t("control.event")}</Label>
                  <select aria-label={t("control.event")} className="min-w-0 max-w-full w-full h-7 text-xs border rounded px-2 bg-background sm:w-auto"
                    value={auditFilters.eventType ?? "all"}
                    onChange={(e) => setAuditFilters((f) => ({ ...f, eventType: e.target.value }))}>
                    <option value="all">{t("control.all")}</option>
                    <option value="approval_approved">{t("shared.approved")}</option>
                    <option value="approval_rejected">{t("shared.rejected")}</option>
                    <option value="approval_assigned">{t("control.assigned")}</option>
                    <option value="match_accepted">{t("control.3wm_accepted")}</option>
                    <option value="match_revision_requested">{t("control.3wm_revision")}</option>
                    <option value="pr_converted_to_po">{t("control.pr_to_po")}</option>
                  </select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              {loadingAudit ? (
                <div className="space-y-2">{[1,2,3,4].map(i => <Skeleton key={i} className="h-9 w-full" />)}</div>
              ) : !audit || audit.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">{t("control.no_events")}</div>
              ) : (
                <Table aria-label={t("control.purchasing_audit_log")}>
                  <TableHeader><TableRow>
                    <TableHead>{t("shared.date")}</TableHead><TableHead>{t("control.event")}</TableHead><TableHead>{t("control.document")}</TableHead>
                    <TableHead>{t("control.level")}</TableHead><TableHead className="text-right">{t("shared.amount")}</TableHead>
                    <TableHead>{t("shared.user")}</TableHead><TableHead>{t("shared.comment")}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {audit.map((e: any) => (
                      <TableRow key={`${e.event_type}-${e.id}-${e.event_at}`}>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatDateTime(e.event_at)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">{e.event_type}</Badge>
                        </TableCell>
                        <TableCell className="font-mono text-xs">{e.doc_number ?? "—"}</TableCell>
                        <TableCell className="text-xs">{e.level_label}</TableCell>
                        <TableCell className="text-right text-xs font-mono">{fmt(e.amount)}</TableCell>
                        <TableCell className="text-xs">{e.actor_name || "—"}</TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[280px] truncate" title={e.comment ?? ""}>
                          {e.comment ?? "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>


      <MatchDecisionDialog po={matchAction?.po ?? null} decision={matchAction?.decision ?? "accepted"} onClose={() => setMatchAction(null)} />
      <ApprovalDialog row={approvalAction?.row ?? null} action={approvalAction?.action ?? "approve"} onClose={() => setApprovalAction(null)} />
    </PageShell>
  );
}
