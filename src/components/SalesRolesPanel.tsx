import { Table } from "@/components/ui/table";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ShoppingBag, History, X } from "lucide-react";
import {
  SALES_ROLE_LABELS,
  useTenantSalesRoles,
  useAssignSalesRole,
  useSalesRoleAudit,
  type SalesRole,
} from "@/hooks/use-sales-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { formatDateTime } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const roleLabel = (role: { value: SalesRole; label: string }) => tr(`crm:sales_roles.labels.${role.value}`, { defaultValue: role.label });

export function SalesRolesPanel() {
  useTranslation("crm");
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = useTenantSalesRoles();
  const { data: audit = [] } = useSalesRoleAudit();
  const assign = useAssignSalesRole();

  const [pending, setPending] = useState<{
    target_user: string;
    role: SalesRole;
    action: "assign" | "revoke";
    userName: string;
    roleLabel: string;
  } | null>(null);
  const [comment, setComment] = useState("");
  const [showAudit, setShowAudit] = useState(false);

  const submit = () => {
    if (!pending) return;
    if (pending.action === "revoke" && !comment.trim()) return;
    assign.mutate(
      {
        target_user: pending.target_user,
        role: pending.role,
        action: pending.action,
        comment: comment.trim() || undefined,
      },
      {
        onSuccess: () => {
          setPending(null);
          setComment("");
        },
      },
    );
  };

  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{tr("crm:sales_roles.title")}</h3>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-[11px] gap-1"
          onClick={() => setShowAudit(true)}
        >
          <History className="w-3 h-3" /> {tr("crm:sales_roles.audit_count", { n: audit.length })}
        </Button>
      </div>

      <Table aria-label={tr("crm:sales_roles.table")} className="w-full text-xs">
        <thead>
          <tr className="border-b border-border bg-muted/50">
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">
              {tr("crm:sales_roles.user")}
            </th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">
              {tr("crm:sales_roles.column")}
            </th>
            <th className="text-left px-4 py-2 font-medium text-muted-foreground uppercase tracking-wider">
              {tr("crm:detail.add")}
            </th>
          </tr>
        </thead>
        <tbody>
          {users.length === 0 && (
            <tr>
              <td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">
                {tr("crm:sales_roles.empty")}
              </td>
            </tr>
          )}
          {users.map((u) => {
            const userRoles = rolesByUser?.get(u.id) ?? [];
            const available = SALES_ROLE_LABELS.filter((r) => !userRoles.includes(r.value));
            return (
              <tr key={u.id} className="border-b border-border/50 hover:bg-muted/20">
                <td className="px-4 py-2.5 font-medium text-foreground">
                  {u.full_name || tr("crm:sales_roles.no_name")}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {userRoles.length === 0 && (
                      <span className="text-muted-foreground italic">—</span>
                    )}
                    {userRoles.map((r) => {
                      const def = SALES_ROLE_LABELS.find((d) => d.value === r);
                      return (
                        <Badge key={r} variant="secondary" className="text-[10px] gap-1">
                          {def ? roleLabel(def).split(" — ")[0] : r}
                          <Button variant="ghost" size="icon" aria-label={tr("crm:sales_roles.revoke_for", { role: def ? roleLabel(def) : r, user: u.full_name || tr("crm:sales_roles.this_user") })}
                            onClick={() =>
                              setPending({
                                target_user: u.id,
                                role: r as SalesRole,
                                action: "revoke",
                                userName: u.full_name || "",
                                roleLabel: def ? roleLabel(def) : r,
                              })
                            }
                            className="hover:text-destructive"
                          >
                            <X className="w-2.5 h-2.5" />
                          </Button>
                        </Badge>
                      );
                    })}
                  </div>
                </td>
                <td className="px-4 py-2.5">
                  {available.length > 0 && (
                    <select aria-label={tr("crm:sales_roles.grant_to", { user: u.full_name || tr("crm:sales_roles.this_user") })}
                      className="min-w-0 max-w-full h-7 text-xs rounded border border-input bg-background px-2"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          const def = SALES_ROLE_LABELS.find((d) => d.value === e.target.value);
                          setPending({
                            target_user: u.id,
                            role: e.target.value as SalesRole,
                            action: "assign",
                            userName: u.full_name || "",
                            roleLabel: def ? roleLabel(def) : e.target.value,
                          });
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="">{tr("crm:sales_roles.grant_option")}</option>
                      {available.map((r) => (
                        <option key={r.value} value={r.value}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </Table>

      <Dialog
        open={!!pending}
        onOpenChange={(o) => {
          if (!o) {
            setPending(null);
            setComment("");
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pending?.action === "assign" ? tr("crm:sales_roles.grant_role") : tr("crm:sales_roles.revoke_role")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p>
              <strong>{pending?.roleLabel}</strong> →{" "}
              <strong>{pending?.userName || tr("crm:sales_roles.user_fallback")}</strong>
            </p>
            <div>
              <Label className="text-xs">
                {tr("crm:sales_roles.comment")}{" "}
                {pending?.action === "revoke" && <span className="text-destructive">*</span>}
              </Label>
              <Input aria-label={tr("crm:sales_roles.comment")}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder={tr("crm:sales_roles.comment_hint")}
                className="h-8 text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPending(null);
                setComment("");
              }}
            >
              {tr("common:actions.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={submit}
              disabled={
                assign.isPending || (pending?.action === "revoke" && !comment.trim())
              }
            >
              {tr("crm:sales_roles.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAudit} onOpenChange={setShowAudit}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{tr("crm:sales_roles.audit_title")}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-auto">
            <Table aria-label={tr("crm:sales_roles.audit_table")} className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <th className="text-left px-3 py-2">{tr("crm:shared.date")}</th>
                  <th className="text-left px-3 py-2">{tr("crm:shared.action")}</th>
                  <th className="text-left px-3 py-2">{tr("crm:shared.role")}</th>
                  <th className="text-left px-3 py-2">{tr("crm:audit.target_user")}</th>
                  <th className="text-left px-3 py-2">{tr("crm:sales_roles.comment")}</th>
                </tr>
              </thead>
              <tbody>
                {audit.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                      {tr("crm:sales_roles.audit_empty")}
                    </td>
                  </tr>
                )}
                {audit.map((a) => {
                  const u = users.find((x) => x.id === a.target_user_id);
                  return (
                    <tr key={a.id} className="border-b border-border/50">
                      <td className="px-3 py-1.5 text-muted-foreground tabular-nums">
                        {formatDateTime(a.created_at, undefined, undefined, true)}
                      </td>
                      <td className="px-3 py-1.5">
                        <Badge
                          variant={a.action === "assign" ? "default" : "destructive"}
                          className="text-[10px]"
                        >
                          {a.action}
                        </Badge>
                      </td>
                      <td className="px-3 py-1.5 font-mono">{a.role}</td>
                      <td className="px-3 py-1.5">
                        {u?.full_name || a.target_user_id.slice(0, 8)}
                      </td>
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
