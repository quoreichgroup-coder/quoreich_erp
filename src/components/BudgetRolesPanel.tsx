import { Table } from "@/components/ui/table";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Wallet, History, X, ChevronLeft, ChevronRight, Download, FileText, Lock, Check, Minus, Grid3x3 } from "lucide-react";
import {
  useTenantBudgetRoles, useAssignBudgetRole, useBudgetRoleAudit, useMyBudgetRoles,
} from "@/hooks/use-budget-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import {
  ROLE_LABELS, ACTION_LABELS, REQUIRED_ROLES,
  ALL_BUDGET_ACTIONS, ALL_BUDGET_ROLES,
  canDo, actionTooltip, type BudgetRole,
} from "@/lib/budget-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";

const PAGE_SIZE = 15;

export function BudgetRolesPanel() {
  useTranslation("budget");
  const designFieldId = useId();
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = useTenantBudgetRoles();
  const { data: audit = [] } = useBudgetRoleAudit();
  const assign = useAssignBudgetRole();
  const perms = useMyBudgetRoles();
  const canExport = canDo(perms, "export");
  const exportTip = actionTooltip(perms, "export", tr("budget:rolesPanel.export_audit"));

  const [pending, setPending] = useState<{
    target_user: string; role: BudgetRole; action: "assign" | "revoke";
    userName: string; roleLabel: string;
  } | null>(null);
  const [comment, setComment] = useState("");
  const [showAudit, setShowAudit] = useState(false);
  const [fUser, setFUser] = useState("all");
  const [fAction, setFAction] = useState("all");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [page, setPage] = useState(0);

  const filteredAudit = useMemo(() => {
    const fromTs = fFrom ? new Date(fFrom).getTime() : null;
    const toTs = fTo ? new Date(fTo).getTime() + 86_400_000 : null;
    return (audit ?? []).filter((r) => {
      if (fUser !== "all" && r.target_user_id !== fUser) return false;
      if (fAction !== "all" && r.action !== fAction) return false;
      const ts = new Date(r.created_at).getTime();
      if (fromTs && ts < fromTs) return false;
      if (toTs && ts >= toTs) return false;
      return true;
    });
  }, [audit, fUser, fAction, fFrom, fTo]);

  const totalPages = Math.max(1, Math.ceil(filteredAudit.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filteredAudit.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const activeCount = (fUser !== "all" ? 1 : 0) + (fAction !== "all" ? 1 : 0) + (fFrom ? 1 : 0) + (fTo ? 1 : 0);
  const resetFilters = () => { setFUser("all"); setFAction("all"); setFFrom(""); setFTo(""); setPage(0); };

  const submit = () => {
    if (!pending) return;
    if (pending.action === "revoke" && !comment.trim()) return;
    assign.mutate(
      { target_user: pending.target_user, role: pending.role, action: pending.action, comment: comment.trim() || undefined },
      { onSuccess: () => { setPending(null); setComment(""); } },
    );
  };

  const exportAuditPDF = () => {
    if (!canExport) return;
    exportToPDF({
      filename: `budget-role-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("budget:rolesPanel.audit_title"),
      subtitle: tr("budget:rolesPanel.lines", { n: filteredAudit.length }),
      columns: [
        { key: "date", header: tr("budget:shared.date"), format: (r: any) => formatDateTime(r.created_at, undefined, undefined, true) },
        { key: "action", header: tr("budget:rolesPanel.action"), format: (r: any) => r.action },
        { key: "role", header: tr("budget:rolesPanel.role"), format: (r: any) => r.role ?? "" },
        { key: "user", header: tr("budget:rolesPanel.target_user"), format: (r: any) => users.find((u) => u.id === r.target_user_id)?.full_name || r.target_user_id || "" },
        { key: "comment", header: tr("budget:tx.comment"), format: (r: any) => r.details?.comment ?? "" },
      ],
      rows: filteredAudit as any[],
    });
  };

  return (
    <div className="space-y-4">
      {/* Matrix */}
      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <Grid3x3 className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{tr("budget:rolesPanel.matrix")}</h3>
          <span className="text-[11px] text-muted-foreground ml-2">
            {tr("budget:rolesPanel.sod")}
          </span>
        </div>
        <div className="overflow-auto">
          <Table aria-label={tr("budget:rolesPanel.matrix_aria")} className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <th className="text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider">{tr("budget:rolesPanel.action")}</th>
                {ALL_BUDGET_ROLES.map((r) => (
                  <th key={r} className="text-center px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                    {ROLE_LABELS[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ALL_BUDGET_ACTIONS.map((action) => (
                <tr key={action} className="border-b border-border/50 hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium text-foreground">{ACTION_LABELS[action]}</td>
                  {ALL_BUDGET_ROLES.map((role) => {
                    const ok = REQUIRED_ROLES[action].includes(role);
                    return (
                      <td key={role} className="px-3 py-2 text-center">
                        {ok
                          ? <Check className="w-3.5 h-3.5 inline text-success" aria-label={tr("budget:rolesPanel.allowed")} />
                          : <Minus className="w-3.5 h-3.5 inline text-muted-foreground/40" aria-label={tr("budget:rolesPanel.not_allowed")} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>

      {/* Assignment */}
      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-medium text-foreground">{tr("budget:rolesPanel.assignment")}</h3>
          </div>
          <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => setShowAudit(true)}>
            <History className="w-3 h-3" /> {tr("budget:rolesPanel.audit_button", { n: audit.length })}
          </Button>
        </div>

        <Table aria-label={tr("budget:rolesPanel.assignments_aria")} className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{tr("budget:rolesPanel.user")}</th>
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{tr("budget:rolesPanel.roles")}</th>
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{tr("budget:rolesPanel.add")}</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 && (
              <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">{tr("budget:rolesPanel.no_user")}</td></tr>
            )}
            {users.map((u) => {
              const userRoles = rolesByUser?.get(u.id) ?? [];
              const available = ALL_BUDGET_ROLES.filter((r) => !userRoles.includes(r));
              const isRowPending =
                assign.isPending && assign.variables?.target_user === u.id;
              const pendingRole = isRowPending ? assign.variables?.role : undefined;
              return (
                <tr key={u.id} className={`border-b border-border/50 hover:bg-muted/20 ${isRowPending ? "opacity-70" : ""}`}>
                  <td className="px-4 py-2.5 font-medium text-foreground">{u.full_name || tr("budget:rolesPanel.no_name")}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {userRoles.length === 0 && <span className="text-muted-foreground italic">—</span>}
                      {userRoles.map((r) => {
                        const thisPending = pendingRole === r;
                        return (
                          <Badge key={r} variant="secondary" className={`text-[10px] gap-1 ${thisPending ? "animate-pulse" : ""}`}>
                            {ROLE_LABELS[r as BudgetRole] ?? r}
                            <Button type="button" variant="ghost" size="sm"
                              disabled={isRowPending}
                              onClick={() => setPending({
                                target_user: u.id, role: r as BudgetRole, action: "revoke",
                                userName: u.full_name || "", roleLabel: ROLE_LABELS[r as BudgetRole] ?? r,
                              })}
                              className="hover:text-destructive disabled:opacity-50"
                              aria-label={tr("budget:rolesPanel.revoke_aria", { role: ROLE_LABELS[r as BudgetRole] ?? r })}
                            ><X className="w-2.5 h-2.5" /></Button>
                          </Badge>
                        );
                      })}
                      {isRowPending && (
                        <span className="text-[10px] text-muted-foreground italic" role="status">{tr("budget:rolesPanel.saving")}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    {available.length > 0 && (
                      <select aria-label={tr("budget:rolesPanel.assign_aria", { user: u.full_name || u.id })}
                        className="h-7 text-xs rounded border border-input bg-background px-2 disabled:opacity-50"
                        defaultValue=""
                        disabled={isRowPending}
                        onChange={(e) => {
                          if (e.target.value) {
                            setPending({
                              target_user: u.id, role: e.target.value as BudgetRole, action: "assign",
                              userName: u.full_name || "", roleLabel: ROLE_LABELS[e.target.value as BudgetRole],
                            });
                            e.target.value = "";
                          }
                        }}
                      >
                        <option value="">{tr("budget:rolesPanel.assign_option")}</option>
                        {available.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setComment(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.action === "assign" ? tr("budget:rolesPanel.assign_title") : tr("budget:rolesPanel.revoke_title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p><strong>{pending?.roleLabel}</strong> → <strong>{pending?.userName || tr("budget:rolesPanel.user_fallback")}</strong></p>
            <div>
              <Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("budget:tx.comment")} {pending?.action === "revoke" && <span className="text-destructive">*</span>}</Label>
              <Input id={`${designFieldId}-0`} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={tr("budget:rolesPanel.comment_placeholder")} className="h-8 text-xs" />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {tr("budget:rolesPanel.sod_exclusive")}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setPending(null); setComment(""); }}>{tr("budget:shared.cancel")}</Button>
            <Button size="sm" onClick={submit} disabled={assign.isPending || (pending?.action === "revoke" && !comment.trim())}>{assign.isPending ? tr("budget:rolesPanel.saving") : tr("budget:rolesPanel.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAudit} onOpenChange={(o) => { setShowAudit(o); if (!o) setPage(0); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>{tr("budget:rolesPanel.audit_title")}</DialogTitle></DialogHeader>
          <div className="flex flex-wrap items-end gap-2 pb-2 border-b border-border">
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-1`} className="text-[10px] uppercase text-muted-foreground">{tr("budget:rolesPanel.user")}</Label>
              <Select value={fUser} onValueChange={(v) => { setFUser(v); setPage(0); }}>
                <SelectTrigger id={`${designFieldId}-1`} className="h-8 text-xs w-[180px] max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("budget:master.all")}</SelectItem>
                  {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-2`} className="text-[10px] uppercase text-muted-foreground">{tr("budget:rolesPanel.action")}</Label>
              <Select value={fAction} onValueChange={(v) => { setFAction(v); setPage(0); }}>
                <SelectTrigger id={`${designFieldId}-2`} className="h-8 text-xs w-[140px] max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("budget:rolesPanel.all_f")}</SelectItem>
                  <SelectItem value="assign">{tr("budget:rolesPanel.assignment_single")}</SelectItem>
                  <SelectItem value="revoke">{tr("budget:rolesPanel.revocation")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-3`} className="text-[10px] uppercase text-muted-foreground">{tr("budget:rolesPanel.from")}</Label>
              <Input id={`${designFieldId}-3`} type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-4`} className="text-[10px] uppercase text-muted-foreground">{tr("budget:rolesPanel.to")}</Label>
              <Input id={`${designFieldId}-4`} type="date" value={fTo} onChange={(e) => { setFTo(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
            </div>
            {activeCount > 0 && (
              <Button variant="ghost" size="sm" className="h-8 text-xs gap-1" onClick={resetFilters}>
                <X className="w-3 h-3" /> {tr("budget:rolesPanel.clear", { n: activeCount })}
              </Button>
            )}
            <Button
              variant="outline" size="sm" className="h-8 text-xs gap-1 ml-auto"
              disabled={!canExport || filteredAudit.length === 0}
              aria-label={exportTip} title={exportTip}
              onClick={() => {
                if (!canExport) return;
                exportToCSV(
                  filteredAudit.map((r) => ({
                    date: new Date(r.created_at).toISOString(),
                    action: r.action, role: r.role ?? "",
                    target_user: users.find((u) => u.id === r.target_user_id)?.full_name || r.target_user_id || "",
                    comment: r.details?.comment ?? "",
                  })),
                  [
                    { key: "date", header: tr("budget:shared.date") }, { key: "action", header: tr("budget:rolesPanel.action") },
                    { key: "role", header: tr("budget:rolesPanel.role") }, { key: "target_user", header: tr("budget:rolesPanel.target_user") },
                    { key: "comment", header: tr("budget:tx.comment") },
                  ],
                  `budget-role-audit-${new Date().toISOString().slice(0, 10)}`,
                );
              }}
            >
              {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {tr("budget:rolesPanel.export_csv")}
            </Button>
            <Button
              variant="outline" size="sm" className="h-8 text-xs gap-1"
              disabled={!canExport || filteredAudit.length === 0}
              aria-label={exportTip} title={exportTip}
              onClick={exportAuditPDF}
            >
              {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {tr("budget:rolesPanel.export_pdf")}
            </Button>
          </div>
          <div className="max-h-[55vh] overflow-auto">
            <Table aria-label={tr("budget:rolesPanel.history_aria")} className="w-full text-xs min-w-[28rem]">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left px-3 py-2">{tr("budget:shared.date")}</th>
                  <th className="text-left px-3 py-2">{tr("budget:rolesPanel.action")}</th>
                  <th className="text-left px-3 py-2">{tr("budget:rolesPanel.role")}</th>
                  <th className="text-left px-3 py-2">{tr("budget:rolesPanel.target_user")}</th>
                  <th className="text-left px-3 py-2">{tr("budget:tx.comment")}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                    {filteredAudit.length === 0 && audit.length > 0
                      ? tr("budget:rolesPanel.no_match")
                      : tr("budget:rolesPanel.no_action")}
                  </td></tr>
                )}
                {pageRows.map((row) => {
                  const u = users.find((x) => x.id === row.target_user_id);
                  return (
                    <tr key={row.id} className="border-b border-border/50">
                      <td className="px-3 py-1.5 text-muted-foreground tabular-nums">{formatDateTime(row.created_at, undefined, undefined, true)}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={row.action === "assign" ? "default" : "destructive"} className="text-[10px]">{row.action}</Badge>
                      </td>
                      <td className="px-3 py-1.5 font-mono">{row.role ?? "—"}</td>
                      <td className="px-3 py-1.5">{u?.full_name || (row.target_user_id ?? "").slice(0, 8)}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{row.details?.comment ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
          {filteredAudit.length > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 border-t border-border text-xs flex-wrap">
              <span className="text-muted-foreground">
                {tr("budget:rolesPanel.range", { from: safePage * PAGE_SIZE + 1, to: Math.min((safePage + 1) * PAGE_SIZE, filteredAudit.length), total: filteredAudit.length })}
              </span>
              <div className="flex items-center gap-1 flex-wrap">
                <Button aria-label={tr("budget:rolesPanel.prev")} variant="ghost" size="icon" className="h-7 w-7" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>
                <span className="px-2 tabular-nums">{safePage + 1} / {totalPages}</span>
                <Button aria-label={tr("budget:rolesPanel.next")} variant="ghost" size="icon" className="h-7 w-7" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
