import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/locale-format";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Shield, History, X } from "lucide-react";
import {
  PROCUREMENT_ROLES,
  useTenantProcurementRoles,
  useAssignProcurementRole,
  useProcurementRoleAudit,
} from "@/hooks/use-procurement-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";

export function ProcurementRolesPanel() {
  const { t } = useTranslation("procurement");
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = useTenantProcurementRoles();
  const { data: audit = [] } = useProcurementRoleAudit();
  const assign = useAssignProcurementRole();

  const [pending, setPending] = useState<{
    target_user: string; role: string; action: "assign" | "revoke"; userName: string; roleLabel: string;
  } | null>(null);
  const [comment, setComment] = useState("");
  const [showAudit, setShowAudit] = useState(false);

  const submit = () => {
    if (!pending) return;
    if (pending.action === "revoke" && !comment.trim()) return;
    assign.mutate(
      { target_user: pending.target_user, role: pending.role, action: pending.action, comment: comment.trim() || undefined },
      { onSuccess: () => { setPending(null); setComment(""); } },
    );
  };

  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{t("roles.procurement_roles_rbac")}</h3>
        </div>
        <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={() => setShowAudit(true)}>
          <History className="w-3 h-3" /> {t("roles.audit", { count: audit.length })}
        </Button>
      </div>

      <Table aria-label={t("roles.purchasing_roles_by_user")} className="w-full text-xs">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("shared.user")}</th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("roles.procurement_roles")}</th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">{t("shared.add")}</th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 && (
            <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">{t("roles.no_users_organisation")}</td></tr>
          )}
          {users.map((u: any) => {
            const userRoles = rolesByUser?.get(u.id) ?? [];
            const available = PROCUREMENT_ROLES.filter((r) => !userRoles.includes(r.value));
            return (
              <tr key={u.id} className="border-b border-border/50 hover:bg-muted/20">
                <td className="px-4 py-2.5 font-medium text-foreground">{u.full_name || t("roles.no_name")}</td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {userRoles.length === 0 && <span className="text-muted-foreground italic">—</span>}
                    {userRoles.map((r) => {
                      const def = PROCUREMENT_ROLES.find((d) => d.value === r);
                      return (
                        <Badge key={r} variant="secondary" className="text-[10px] gap-1">
                          {def?.label.split(" — ")[0] ?? r}
                          <Button variant="ghost" size="icon" aria-label={t("roles.revoke_for", { label: def?.label ?? r, full_name: u.full_name || t("roles.this_user") })}
                            onClick={() => setPending({ target_user: u.id, role: r, action: "revoke", userName: u.full_name || "", roleLabel: def?.label ?? r })}
                            className="hover:text-destructive">
                            <X className="w-2.5 h-2.5" />
                          </Button>
                        </Badge>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  {available.length > 0 && (
                    <select aria-label={t("roles.assign_purchasing_role", { full_name: u.full_name || t("roles.this_user") })}
                      className="min-w-0 max-w-full h-7 text-xs rounded border border-input bg-background px-2"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          const def = PROCUREMENT_ROLES.find((d) => d.value === e.target.value);
                          setPending({ target_user: u.id, role: e.target.value, action: "assign", userName: u.full_name || "", roleLabel: def?.label ?? e.target.value });
                          e.target.value = "";
                        }
                      }}>
                      <option value="">{t("roles.assign")}</option>
                      {available.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      {/* Confirm dialog with optional/required comment */}
      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setComment(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pending?.action === "assign" ? t("roles.assign_role") : t("roles.revoke_role")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p>
              <strong>{pending?.roleLabel}</strong> →{" "}
              <strong>{pending?.userName || t("roles.user")}</strong>
            </p>
            <div>
              <Label className="text-xs">
                {t("shared.comment")} {pending?.action === "revoke" && <span className="text-destructive">*</span>}
              </Label>
              <Input aria-label={t("shared.comment")} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t("roles.reason_context_audit")} className="h-8 text-xs" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setPending(null); setComment(""); }}>{t("common:actions.cancel")}</Button>
            <Button size="sm" onClick={submit}
              disabled={assign.isPending || (pending?.action === "revoke" && !comment.trim())}>
              {t("shared.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Audit dialog */}
      <Dialog open={showAudit} onOpenChange={setShowAudit}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{t("roles.audit_procurement_roles")}</DialogTitle></DialogHeader>
          <div className="max-h-[60vh] overflow-auto">
            <Table aria-label={t("roles.purchasing_roles_audit")} className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left px-3 py-2">{t("shared.date")}</th>
                  <th className="text-left px-3 py-2">{t("roles.action")}</th>
                  <th className="text-left px-3 py-2">{t("roles.role")}</th>
                  <th className="text-left px-3 py-2">{t("roles.target_user")}</th>
                  <th className="text-left px-3 py-2">{t("shared.comment")}</th>
                </tr>
              </thead>
              <tbody>
                {audit.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{t("roles.no_actions_recorded")}</td></tr>
                )}
                {audit.map((a: any) => {
                  const u = users.find((x: any) => x.id === a.target_user_id);
                  return (
                    <tr key={a.id} className="border-b border-border/50">
                      <td className="px-3 py-1.5 text-muted-foreground tabular-nums">{formatDateTime(a.created_at, undefined, undefined, true)}</td>
                      <td className="px-3 py-1.5">
                        <Badge variant={a.action === "assign" ? "default" : "destructive"} className="text-[10px]">{a.action}</Badge>
                      </td>
                      <td className="px-3 py-1.5 font-mono">{a.role}</td>
                      <td className="px-3 py-1.5">{u?.full_name || a.target_user_id.slice(0, 8)}</td>
                      <td className="px-3 py-1.5 text-muted-foreground">{a.comment || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
