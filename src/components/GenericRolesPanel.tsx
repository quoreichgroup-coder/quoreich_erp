import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/locale-format";
import { Table } from "@/components/ui/table";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Shield, History, X, Download, FileText, Lock, Check, Minus, Grid3x3 } from "lucide-react";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";

const PAGE_SIZE = 15;

export type GenericRolesPanelProps<R extends string, A extends string> = {
  moduleLabel: string;            // e.g. "Conformité"
  filePrefix: string;             // e.g. "compliance-role-audit"
  sodHint: string;                // e.g. "Officier et Auditeur sont mutuellement exclusifs."
  roles: readonly R[];
  actions: readonly A[];
  roleLabels: Record<R, string>;
  actionLabels: Record<A, string>;
  requiredRoles: Record<A, R[]>;
  violatesSoD: (existing: string[], next: R) => boolean;
  canExport: boolean;
  exportTooltip: string;
  useTenantRoles: () => { data?: Map<string, string[]> };
  useAudit: () => { data?: Array<{
    id: string; created_at: string; tenant_id: string; actor_user_id: string;
    target_user_id: string; role: string; action: "grant" | "revoke"; reason: string | null;
  }> };
  useAssign: () => {
    mutate: (input: { target_user: string; role: R; action: "grant" | "revoke"; reason?: string },
             opts?: { onSuccess?: () => void }) => void;
    isPending: boolean;
    variables?: { target_user: string; role: R };
  };
};

export function GenericRolesPanel<R extends string, A extends string>(p: GenericRolesPanelProps<R, A>) {
  const { t } = useTranslation("grc");
  const designFieldId = useId();
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = p.useTenantRoles();
  const { data: audit = [] } = p.useAudit();
  const assign = p.useAssign();

  const [pending, setPending] = useState<{
    target_user: string; role: R; action: "grant" | "revoke";
    userName: string; roleLabel: string;
  } | null>(null);
  const [reason, setReason] = useState("");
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
    if (pending.action === "revoke" && !reason.trim()) return;
    assign.mutate(
      { target_user: pending.target_user, role: pending.role, action: pending.action, reason: reason.trim() || undefined },
      { onSuccess: () => { setPending(null); setReason(""); } },
    );
  };

  const exportAuditPDF = () => {
    if (!p.canExport) return;
    exportToPDF({
      filename: `${p.filePrefix}-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: t("roles.audit_title", { module: p.moduleLabel }),
      subtitle: t("shared.lines", { count: filteredAudit.length }),
      columns: [
        { key: "date", header: t("shared.date"), format: (r: any) => formatDateTime(r.created_at, undefined, undefined, true) },
        { key: "action", header: t("shared.action"), format: (r: any) => (r.action === "grant" ? t("roles.grant") : t("roles.revoke")) },
        { key: "role", header: t("roles.role"), format: (r: any) => (p.roleLabels as Record<string, string>)[r.role] ?? r.role ?? "" },
        { key: "user", header: t("roles.target_user"), format: (r: any) => users.find((u) => u.id === r.target_user_id)?.full_name || r.target_user_id || "" },
        { key: "reason", header: t("shared.reason"), format: (r: any) => r.reason ?? "" },
      ],
      rows: filteredAudit as any[],
    });
  };

  return (
    <div className="space-y-4">
      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2">
          <Grid3x3 className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{t("roles.matrix")}</h3>
          <span className="text-[11px] text-muted-foreground ml-2">{t("roles.sod", { hint: p.sodHint })}</span>
        </div>
        <div className="overflow-auto">
          <Table aria-label={t("roles.matrix_table")} className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <th className="text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("shared.action")}</th>
                {p.roles.map((r) => (
                  <th key={r} className="text-center px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider whitespace-nowrap">
                    {p.roleLabels[r]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {p.actions.map((action) => (
                <tr key={action} className="border-b border-border/50 hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium text-foreground">{p.actionLabels[action]}</td>
                  {p.roles.map((role) => {
                    const ok = p.requiredRoles[action].includes(role);
                    return (
                      <td key={role} className="px-3 py-2 text-center">
                        {ok
                          ? <Check className="w-3.5 h-3.5 inline text-success" aria-label={t("roles.allowed")} />
                          : <Minus className="w-3.5 h-3.5 inline text-muted-foreground/40" aria-label={t("roles.denied")} />}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </div>

      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-medium text-foreground">{t("roles.assignment", { module: p.moduleLabel })}</h3>
          </div>
          <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => setShowAudit(true)}>
            <History className="w-3 h-3" /> {t("roles.audit_button", { n: audit.length })}
          </Button>
        </div>

        <Table aria-label={t("roles.assignments_table")} className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("roles.user")}</th>
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("shared.roles")}</th>
              <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("roles.add")}</th>
            </tr>
          </thead>
          <tbody>
            {users.length === 0 && (
              <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">{t("roles.no_user")}</td></tr>
            )}
            {users.map((u) => {
              const userRoles = (rolesByUser?.get(u.id) ?? []) as R[];
              const available = p.roles.filter((r) => !userRoles.includes(r));
              const isRowPending = assign.isPending && assign.variables?.target_user === u.id;
              const pendingRole = isRowPending ? assign.variables?.role : undefined;
              return (
                <tr key={u.id} className={`border-b border-border/50 hover:bg-muted/20 ${isRowPending ? "opacity-70" : ""}`}>
                  <td className="px-4 py-2.5 font-medium text-foreground">{u.full_name || t("roles.unnamed")}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {userRoles.length === 0 && <span className="text-muted-foreground italic">—</span>}
                      {userRoles.map((r) => {
                        const thisPending = pendingRole === r;
                        return (
                          <Badge key={r} variant="secondary" className={`text-[10px] gap-1 ${thisPending ? "animate-pulse" : ""}`}>
                            {p.roleLabels[r] ?? r}
                            <Button type="button" variant="ghost" size="sm"
                              disabled={isRowPending}
                              onClick={() => setPending({
                                target_user: u.id, role: r, action: "revoke",
                                userName: u.full_name || "", roleLabel: p.roleLabels[r] ?? r,
                              })}
                              className="hover:text-destructive disabled:opacity-50"
                              aria-label={t("roles.revoke_named", { role: p.roleLabels[r] ?? r })}
                            ><X className="w-2.5 h-2.5" /></Button>
                          </Badge>
                        );
                      })}
                      {isRowPending && <span className="text-[10px] text-muted-foreground italic" role="status">{t("roles.saving")}</span>}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    {available.length > 0 && (
                      <select aria-label={t("roles.assign_to", { user: u.full_name || u.id })}
                        className="h-7 text-xs rounded border border-input bg-background px-2 disabled:opacity-50"
                        defaultValue=""
                        disabled={isRowPending}
                        onChange={(e) => {
                          const val = e.target.value as R;
                          if (!val) return;
                          const conflict = p.violatesSoD(userRoles, val);
                          setPending({
                            target_user: u.id, role: val, action: "grant",
                            userName: u.full_name || "",
                            roleLabel: conflict ? t("roles.sod_warning", { role: p.roleLabels[val] }) : p.roleLabels[val],
                          });
                          e.target.value = "";
                        }}
                      >
                        <option value="">{t("roles.choose")}</option>
                        {available.map((r) => {
                          const conflict = p.violatesSoD(userRoles, r);
                          return (
                            <option key={r} value={r} disabled={conflict}>
                              {conflict ? t("roles.sod_blocked", { role: p.roleLabels[r] }) : p.roleLabels[r]}
                            </option>
                          );
                        })}
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setReason(""); } }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{pending?.action === "grant" ? t("roles.assign_title") : t("roles.revoke_title")}</DialogTitle></DialogHeader>
          <div className="space-y-3 text-xs">
            <p><strong>{pending?.roleLabel}</strong> → <strong>{pending?.userName || t("roles.user_fallback")}</strong></p>
            <div>
              <Label htmlFor={`${designFieldId}-0`} className="text-xs">{t("shared.reason")} {pending?.action === "revoke" && <span className="text-destructive">*</span>}</Label>
              <Input id={`${designFieldId}-0`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("roles.reason_placeholder")} className="h-8 text-xs" />
            </div>
            <p className="text-[11px] text-muted-foreground">{t("roles.sod", { hint: p.sodHint })}</p>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setPending(null); setReason(""); }}>{t("common:actions.cancel")}</Button>
            <Button size="sm" onClick={submit} disabled={assign.isPending || (pending?.action === "revoke" && !reason.trim())}>
              {assign.isPending ? t("roles.saving") : t("roles.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAudit} onOpenChange={(o) => { setShowAudit(o); if (!o) setPage(0); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>{t("roles.audit_title", { module: p.moduleLabel })}</DialogTitle></DialogHeader>
          <div className="flex flex-wrap items-end gap-2 pb-2 border-b border-border">
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-1`} className="text-[10px] uppercase text-muted-foreground">{t("roles.user")}</Label>
              <Select value={fUser} onValueChange={(v) => { setFUser(v); setPage(0); }}>
                <SelectTrigger id={`${designFieldId}-1`} className="h-8 text-xs w-[180px] max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("common:table.all")}</SelectItem>
                  {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-2`} className="text-[10px] uppercase text-muted-foreground">{t("shared.action")}</Label>
              <Select value={fAction} onValueChange={(v) => { setFAction(v); setPage(0); }}>
                <SelectTrigger id={`${designFieldId}-2`} className="h-8 text-xs w-[140px] max-w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("roles.all_actions")}</SelectItem>
                  <SelectItem value="grant">{t("roles.grant")}</SelectItem>
                  <SelectItem value="revoke">{t("roles.revoke")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-3`} className="text-[10px] uppercase text-muted-foreground">{t("roles.from")}</Label>
              <Input id={`${designFieldId}-3`} type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${designFieldId}-4`} className="text-[10px] uppercase text-muted-foreground">{t("roles.to")}</Label>
              <Input id={`${designFieldId}-4`} type="date" value={fTo} onChange={(e) => { setFTo(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
            </div>
            {activeCount > 0 && (
              <Button variant="ghost" size="sm" className="h-8 text-xs gap-1" onClick={resetFilters}>
                <X className="w-3 h-3" /> {t("roles.clear", { n: activeCount })}
              </Button>
            )}
            <Button
              variant="outline" size="sm" className="h-8 text-xs gap-1 ml-auto"
              disabled={!p.canExport || filteredAudit.length === 0}
              aria-label={p.exportTooltip} title={p.exportTooltip}
              onClick={() => {
                if (!p.canExport) return;
                exportToCSV(
                  filteredAudit.map((r) => ({
                    date: new Date(r.created_at).toISOString(),
                    action: r.action === "grant" ? t("roles.grant") : t("roles.revoke"), role: (p.roleLabels as Record<string, string>)[r.role] ?? r.role,
                    target_user: users.find((u) => u.id === r.target_user_id)?.full_name || r.target_user_id || "",
                    reason: r.reason ?? "",
                  })),
                  [
                    { key: "date", header: t("shared.date") }, { key: "action", header: t("shared.action") },
                    { key: "role", header: t("roles.role") }, { key: "target_user", header: t("roles.target_user") },
                    { key: "reason", header: t("shared.reason") },
                  ],
                  `${p.filePrefix}-${new Date().toISOString().slice(0, 10)}`,
                );
              }}
            >
              {p.canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {t("roles.export_csv")}
            </Button>
            <Button
              variant="outline" size="sm" className="h-8 text-xs gap-1"
              disabled={!p.canExport || filteredAudit.length === 0}
              aria-label={p.exportTooltip} title={p.exportTooltip}
              onClick={exportAuditPDF}
            >
              {p.canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {t("roles.export_pdf")}
            </Button>
          </div>
          <div className="max-h-[55vh] overflow-auto">
            <Table aria-label={t("roles.history_table")} className="w-full text-xs min-w-[28rem]">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left px-3 py-2">{t("shared.date")}</th>
                  <th className="text-left px-3 py-2">{t("shared.action")}</th>
                  <th className="text-left px-3 py-2">{t("roles.role")}</th>
                  <th className="text-left px-3 py-2">{t("roles.target_user")}</th>
                  <th className="text-left px-3 py-2">{t("shared.reason")}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                    {filteredAudit.length === 0 && audit.length > 0
                      ? t("roles.no_match")
                      : t("roles.no_action")}
                  </td></tr>
                )}
                {pageRows.map((row) => {
                  const u = users.find((x) => x.id === row.target_user_id);
                  const label = (p.roleLabels as Record<string, string>)[row.role] ?? row.role;
                  return (
                    <tr key={row.id} className="border-b border-border/50">
                      <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(row.created_at, undefined, undefined, true)}</td>
                      <td className="px-3 py-2">
                        <Badge variant={row.action === "grant" ? "default" : "destructive"} className="text-[10px]">
                          {row.action === "grant" ? t("roles.grant") : t("roles.revoke")}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">{label}</td>
                      <td className="px-3 py-2">{u?.full_name || row.target_user_id.slice(0, 8)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{row.reason || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-border text-xs flex-wrap">
              <span className="text-muted-foreground">
                {t("roles.page_lines", { page: safePage + 1, total: totalPages, count: filteredAudit.length })}
              </span>
              <div className="flex gap-1 flex-wrap">
                <Button variant="outline" size="sm" className="h-7 text-xs" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>{t("roles.previous")}</Button>
                <Button variant="outline" size="sm" className="h-7 text-xs" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>{t("roles.next")}</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
