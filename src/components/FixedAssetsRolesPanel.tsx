import { Table } from "@/components/ui/table";
import { AuthorizationsPanel } from "@/components/AuthorizationsPanel";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Landmark, History, X, ChevronLeft, ChevronRight, Download, FileText, Lock } from "lucide-react";
import {
  useTenantFixedAssetRoles, useAssignFixedAssetRole, useFixedAssetRoleAudit, useMyFixedAssetRoles,
} from "@/hooks/use-fixed-assets-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import {
  FIXED_ASSET_ROLE_LABELS, type FixedAssetRole, actionTooltip, canDo,
  ROLE_LABELS,
} from "@/lib/fixed-assets-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";

const PAGE_SIZE = 15;

export function FixedAssetsRolesPanel() {
  useTranslation("assets");
  const p = (key: string, options?: Record<string, unknown>) => tr(`assets:roles_panel.${key}`, options);
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = useTenantFixedAssetRoles();
  const { data: audit = [] } = useFixedAssetRoleAudit();
  const assign = useAssignFixedAssetRole();
  const perms = useMyFixedAssetRoles();
  const canExport = canDo(perms, "export");
  const exportTip = actionTooltip(perms, "export", p("export_tip"));

  const [pending, setPending] = useState<{
    target_user: string; role: FixedAssetRole; action: "assign" | "revoke";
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
      filename: `fixed-asset-role-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: p("audit_title"),
      subtitle: p("audit_rows", { count: filteredAudit.length }),
      columns: [
        { key: "date", header: p("col_date"), format: (r: any) => formatDateTime(r.created_at, undefined, undefined, true) },
        { key: "action", header: p("col_action"), format: (r: any) => r.action },
        { key: "role", header: p("col_role"), format: (r: any) => r.role ?? "" },
        { key: "user", header: p("col_target"), format: (r: any) => users.find((u) => u.id === r.target_user_id)?.full_name || r.target_user_id || "" },
        { key: "comment", header: p("col_comment"), format: (r: any) => r.details?.comment ?? "" },
      ],
      rows: filteredAudit as any[],
    });
  };

  return (
    <div className="space-y-4">
      {/* === Role × Action permission matrix === */}
      <AuthorizationsPanel permissionsOnly />

      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-primary" />
            <h3 className="text-sm font-medium text-foreground">{p("assignment")}</h3>
          </div>
          <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => setShowAudit(true)}>
            <History className="w-3 h-3" /> {p("audit_button", { count: audit.length })}
          </Button>
        </div>



      <Table aria-label={p("assignment")} className="w-full text-xs">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{p("col_user")}</th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{p("col_roles")}</th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{p("col_add")}</th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 && (
            <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">{p("no_users")}</td></tr>
          )}
          {users.map((u) => {
            const userRoles = rolesByUser?.get(u.id) ?? [];
            const available = FIXED_ASSET_ROLE_LABELS.filter((r) => !userRoles.includes(r.value));
            return (
              <tr key={u.id} className="border-b border-border/50 hover:bg-muted/20">
                <td className="px-4 py-2.5 font-medium text-foreground">{u.full_name || p("unnamed")}</td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {userRoles.length === 0 && <span className="text-muted-foreground italic">—</span>}
                    {userRoles.map((r) => {
                      const def = FIXED_ASSET_ROLE_LABELS.find((d) => d.value === r);
                      return (
                        <Badge key={r} variant="secondary" className="text-[10px] gap-1">
                          {def?.label.split(" — ")[0] ?? r}
                          <Button aria-label={p("revoke_aria", { role: def?.label ?? r, user: u.full_name || p("this_user") })} variant="ghost" type="button"
                            onClick={() => setPending({
                              target_user: u.id, role: r as FixedAssetRole, action: "revoke",
                              userName: u.full_name || "", roleLabel: def?.label ?? r,
                            })}
                            className="hover:text-destructive"
                          ><X className="w-2.5 h-2.5" /></Button>
                        </Badge>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  {available.length > 0 && (
                    <select aria-label={p("add_role")}
                      className="h-7 text-xs rounded border border-input bg-background px-2"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          const def = FIXED_ASSET_ROLE_LABELS.find((d) => d.value === e.target.value);
                          setPending({
                            target_user: u.id, role: e.target.value as FixedAssetRole, action: "assign",
                            userName: u.full_name || "", roleLabel: def?.label ?? e.target.value,
                          });
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="">{p("assign_option")}</option>
                      {available.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setComment(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pending?.action === "assign" ? p("assign_title") : p("revoke_title")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p><strong>{pending?.roleLabel}</strong> → <strong>{pending?.userName || p("user_fallback")}</strong></p>
            <label>
              <span className="text-xs">{p("comment")} {pending?.action === "revoke" && <span className="text-destructive">*</span>}</span>
              <Input value={comment} onChange={(e) => setComment(e.target.value)} placeholder={p("comment_placeholder")} className="h-8 text-xs" />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setPending(null); setComment(""); }}>{tr("common:actions.cancel")}</Button>
            <Button size="sm" onClick={submit} disabled={assign.isPending || (pending?.action === "revoke" && !comment.trim())}>{p("confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAudit} onOpenChange={(o) => { setShowAudit(o); if (!o) setPage(0); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>{p("audit_title")}</DialogTitle></DialogHeader>
          <div className="flex flex-wrap items-end gap-2 pb-2 border-b border-border">
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">{p("filter_user")}</span>
              <Select value={fUser} onValueChange={(v) => { setFUser(v); setPage(0); }}>
                <SelectTrigger className="h-8 text-xs w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{p("filter_all_users")}</SelectItem>
                  {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">{p("filter_action")}</span>
              <Select value={fAction} onValueChange={(v) => { setFAction(v); setPage(0); }}>
                <SelectTrigger className="h-8 text-xs w-[140px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{p("filter_all_actions")}</SelectItem>
                  <SelectItem value="assign">{p("action_assign")}</SelectItem>
                  <SelectItem value="revoke">{p("action_revoke")}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">{p("from")}</span>
              <Input type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px]" />
            </label>
            <label className="block space-y-1">
              <span className="text-[10px] uppercase text-muted-foreground">{p("to")}</span>
              <Input type="date" value={fTo} onChange={(e) => { setFTo(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px]" />
            </label>
            {activeCount > 0 && (
              <Button variant="ghost" size="sm" className="h-8 text-xs gap-1" onClick={resetFilters}>
                <X className="w-3 h-3" /> {p("clear", { count: activeCount })}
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
                    { key: "date", header: p("col_date") }, { key: "action", header: p("col_action") },
                    { key: "role", header: p("col_role") }, { key: "target_user", header: p("col_target") },
                    { key: "comment", header: p("col_comment") },
                  ],
                  `fixed-asset-role-audit-${new Date().toISOString().slice(0, 10)}`,
                );
              }}
            >
              {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {p("export_csv")}
            </Button>
            <Button
              variant="outline" size="sm" className="h-8 text-xs gap-1"
              disabled={!canExport || filteredAudit.length === 0}
              aria-label={exportTip} title={exportTip}
              onClick={exportAuditPDF}
            >
              {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {p("export_pdf")}
            </Button>
          </div>
          <div className="max-h-[55vh] overflow-auto">
            <Table aria-label={p("audit_title")} className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left px-3 py-2">{p("col_date")}</th>
                  <th className="text-left px-3 py-2">{p("col_action")}</th>
                  <th className="text-left px-3 py-2">{p("col_role")}</th>
                  <th className="text-left px-3 py-2">{p("col_target")}</th>
                  <th className="text-left px-3 py-2">{p("col_comment")}</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                    {filteredAudit.length === 0 && audit.length > 0
                      ? p("no_match")
                      : p("no_action")}
                  </td></tr>
                )}
                {pageRows.map((row) => {
                  const u = users.find((x) => x.id === row.target_user_id);
                  return (
                    <tr key={row.id} className="border-b border-border/50">
                      <td className="px-3 py-1.5 text-muted-foreground tabular-nums">{formatDateTime(row.created_at, undefined, undefined, true)}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={row.action === "assign" ? "default" : "destructive"} className="text-[10px]">{row.action === "assign" ? p("action_assign") : row.action === "revoke" ? p("action_revoke") : row.action}</Badge>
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
            <div className="flex flex-wrap items-center justify-between pt-2 border-t border-border text-xs">
              <span className="text-muted-foreground">
                {p("range", { from: safePage * PAGE_SIZE + 1, to: Math.min((safePage + 1) * PAGE_SIZE, filteredAudit.length), total: filteredAudit.length })}
              </span>
              <div className="flex flex-wrap items-center gap-1">
                <Button aria-label={p("previous")} variant="ghost" size="icon" className="h-7 w-7" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>
                <span className="px-2 tabular-nums">{safePage + 1} / {totalPages}</span>
                <Button aria-label={p("next")} variant="ghost" size="icon" className="h-7 w-7" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}
