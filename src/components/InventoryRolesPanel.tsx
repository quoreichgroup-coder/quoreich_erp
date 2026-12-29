import { formatDateTime } from "@/lib/locale-format";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useMemo, useRef, useState } from "react";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Warehouse, History, X, ChevronLeft, ChevronRight } from "lucide-react";
import {
  INVENTORY_ROLE_LABELS,
  useTenantInventoryRoles,
  useAssignInventoryRole,
  useInventoryRoleAudit,
  type InventoryRole,
} from "@/hooks/use-inventory-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";

const PAGE_SIZE = 15;

export function InventoryRolesPanel() {
  useTranslation("inventory");
  const { data: users = [] } = useTenantProfiles();
  const { data: rolesByUser } = useTenantInventoryRoles();
  const auditQuery = useInventoryRoleAudit();
  const { data: audit = [] } = auditQuery;
  const auditTrigger = useRef<HTMLButtonElement | null>(null);
  const assignmentTrigger = useRef<HTMLElement | null>(null);
  const assign = useAssignInventoryRole();

  const [pending, setPending] = useState<{
    target_user: string;
    role: InventoryRole;
    action: "assign" | "revoke";
    userName: string;
    roleLabel: string;
  } | null>(null);
  const [comment, setComment] = useState("");
  const [showAudit, setShowAudit] = useState(false);

  // Audit filters
  const [fUser, setFUser] = useState<string>("all");
  const [fAction, setFAction] = useState<string>("all");
  const [fFrom, setFFrom] = useState<string>("");
  const [fTo, setFTo] = useState<string>("");
  const [page, setPage] = useState(0);

  type AuditRow = { id: string; created_at: string; action: string; role: string; target_user_id: string; comment: string | null };

  const filteredAudit = useMemo(() => {
    const rows = (audit as AuditRow[]) ?? [];
    const fromTs = fFrom ? new Date(fFrom).getTime() : null;
    const toTs = fTo ? new Date(fTo).getTime() + 86_400_000 : null;
    return rows.filter((r) => {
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
  const resetFilters = () => { setFUser("all"); setFAction("all"); setFFrom(""); setFTo(""); setPage(0); };
  const activeCount = (fUser !== "all" ? 1 : 0) + (fAction !== "all" ? 1 : 0) + (fFrom ? 1 : 0) + (fTo ? 1 : 0);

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
      { onSuccess: () => { setPending(null); setComment(""); } },
    );
  };

  const userColumns: MobileTableColumn[] = [{ label: tr("inventory:roles_panel.user"), kind: "primary" }, { label: tr("inventory:roles_panel.inventory_roles_2"), wide: true }, { label: tr("inventory:roles_panel.add"), wide: true }];
  const auditColumns: MobileTableColumn[] = [{ label: tr("inventory:roles_panel.date") }, { label: tr("inventory:roles_panel.action") }, { label: tr("inventory:roles_panel.role"), kind: "primary" }, { label: tr("inventory:roles_panel.target_user") }, { label: tr("inventory:roles_panel.comment"), wide: true }];
  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Warehouse className="w-4 h-4 text-primary" />
          <h3 className="text-sm font-medium text-foreground">{tr("inventory:roles_panel.inventory_roles")}</h3>
        </div>
        <Button variant="outline" size="sm" ref={auditTrigger} className="gap-1" onClick={() => setShowAudit(true)}>
          <History className="w-3 h-3" /> {tr("inventory:roles_panel.audit_n", { n: audit.length })}
        </Button>
      </div>

      <Table aria-label={tr("inventory:roles_panel.inventory_roles_by_user")} className="w-full text-xs" mobileColumns={userColumns}>
        <TableHeader><TableRow className="bg-muted/50">{userColumns.map(({ label }) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {users.length === 0 && (
            <TableRow><TableCell colSpan={3} className="px-4 py-6 text-center text-muted-foreground">{tr("inventory:roles_panel.no_user_in_the_organisation")}</TableCell></TableRow>
          )}
          {users.map((u) => {
            const userRoles = rolesByUser?.get(u.id) ?? [];
            const available = INVENTORY_ROLE_LABELS.filter((r) => !userRoles.includes(r.value));
            return (
              <TableRow key={u.id}>
                <TableCell className="px-4 py-2.5 font-medium text-foreground">{u.full_name || tr("inventory:roles_panel.no_name")}</TableCell>
                <TableCell className="px-4 py-2.5">
                  <div className="flex flex-wrap gap-1">
                    {userRoles.length === 0 && <span className="text-muted-foreground italic">—</span>}
                    {userRoles.map((r) => {
                      const def = INVENTORY_ROLE_LABELS.find((d) => d.value === r);
                      return (
                        <Badge key={r} variant="secondary" className="text-[10px] gap-1">
                          {def?.label.split(" — ")[0] ?? r}
                          <Button variant="ghost" size="icon" aria-label={tr("inventory:roles_panel.revoke_for", { role: def?.label ?? r, user: u.full_name || tr("inventory:roles_panel.this_user") })}
                            onClick={(event) => { assignmentTrigger.current = event.currentTarget; setPending({
                              target_user: u.id, role: r as InventoryRole, action: "revoke",
                              userName: u.full_name || "", roleLabel: def?.label ?? r,
                            }); }}
                            className="hover:text-destructive"
                          ><X className="w-2.5 h-2.5" /></Button>
                        </Badge>
                      );
                    })}
                  </div>
                </TableCell>
                <TableCell className="px-4 py-2.5">
                  {available.length > 0 && (
                    <select aria-label={tr("inventory:roles_panel.assign_to", { user: u.full_name || tr("inventory:roles_panel.this_user") })}
                      className="min-w-0 max-w-full h-11 sm:h-9 text-base sm:text-sm rounded border border-input bg-background px-2"
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) {
                          const def = INVENTORY_ROLE_LABELS.find((d) => d.value === e.target.value);
                          assignmentTrigger.current = e.currentTarget;
                          setPending({
                            target_user: u.id, role: e.target.value as InventoryRole, action: "assign",
                            userName: u.full_name || "", roleLabel: def?.label ?? e.target.value,
                          });
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="">{tr("inventory:roles_panel.assign")}</option>
                      {available.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      <Dialog open={!!pending} onOpenChange={(o) => { if (!o) { setPending(null); setComment(""); } }}>
        <DialogContent returnFocusRef={assignmentTrigger}>
          <DialogHeader>
            <DialogTitle>{pending?.action === "assign" ? tr("inventory:roles_panel.assign_the_role") : tr("inventory:roles_panel.revoke_the_role")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <p><strong>{pending?.roleLabel}</strong> → <strong>{pending?.userName || tr("inventory:roles_panel.user_2")}</strong></p>
            <div>
              <Label className="text-xs">{tr("inventory:roles_panel.comment")} {pending?.action === "revoke" && <span className="text-destructive">*</span>}</Label>
              <Input aria-label={tr("inventory:roles_panel.comment")} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={tr("inventory:roles_panel.reason_context_audit")} className="h-8 text-xs" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setPending(null); setComment(""); }}>{tr("inventory:roles_panel.cancel")}</Button>
            <Button size="sm" onClick={submit} disabled={assign.isPending || (pending?.action === "revoke" && !comment.trim())}>{tr("inventory:roles_panel.confirm")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showAudit} onOpenChange={(o) => { setShowAudit(o); if (!o) setPage(0); }}>
        <DialogContent returnFocusRef={auditTrigger} className="max-w-3xl">
          {auditQuery.isError && <Alert variant="destructive"><AlertDescription>{tr("inventory:roles_panel.the_audit_trail_could_not_be")}<Button variant="outline" onClick={() => void auditQuery.refetch()}>{tr("inventory:roles_panel.retry")}</Button></AlertDescription></Alert>}
          <DialogHeader><DialogTitle>{tr("inventory:roles_panel.audit_inventory_roles")}</DialogTitle></DialogHeader>

          <div className="flex flex-wrap items-end gap-2 pb-2 border-b border-border">
            <div className="space-y-1">
              <Label className="text-[10px] uppercase text-muted-foreground">{tr("inventory:roles_panel.user")}</Label>
              <Select value={fUser} onValueChange={(v) => { setFUser(v); setPage(0); }}>
                <SelectTrigger className="h-8 text-xs w-[180px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("inventory:roles_panel.all")}</SelectItem>
                  {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] uppercase text-muted-foreground">{tr("inventory:roles_panel.action")}</Label>
              <Select value={fAction} onValueChange={(v) => { setFAction(v); setPage(0); }}>
                <SelectTrigger className="h-8 text-xs w-[140px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("inventory:roles_panel.all_2")}</SelectItem>
                  <SelectItem value="assign">{tr("inventory:roles_panel.assignment")}</SelectItem>
                  <SelectItem value="revoke">{tr("inventory:roles_panel.revocation")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] uppercase text-muted-foreground">{tr("inventory:roles_panel.from")}</Label>
              <Input aria-label={tr("inventory:roles_panel.from")} type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px]" />
            </div>
            <div className="space-y-1">
              <Label className="text-[10px] uppercase text-muted-foreground">{tr("inventory:roles_panel.to")}</Label>
              <Input aria-label={tr("inventory:roles_panel.to")} type="date" value={fTo} onChange={(e) => { setFTo(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px]" />
            </div>
            {activeCount > 0 && (
              <Button variant="ghost" size="sm" className="h-8 text-xs gap-1" onClick={resetFilters}>
                <X className="w-3 h-3" /> {tr("inventory:roles_panel.clear_n", { n: activeCount })}
              </Button>
            )}
          </div>

          <div className="max-h-[55vh] overflow-auto">
            <Table aria-label={tr("inventory:roles_panel.inventory_role_audit")} className="w-full text-xs" mobileColumns={auditColumns}>
              <TableHeader><TableRow className="bg-muted/50">{auditColumns.map(({ label }) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {pageRows.length === 0 && (
                  <TableRow><TableCell colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                    {filteredAudit.length === 0 && (audit as unknown[]).length > 0
                      ? tr("inventory:roles_panel.no_action_matches_the_filters")
                      : tr("inventory:roles_panel.no_action_recorded")}
                  </TableCell></TableRow>
                )}
                {pageRows.map((row) => {
                  const u = users.find((x) => x.id === row.target_user_id);
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="px-3 py-1.5 text-muted-foreground tabular-nums">{formatDateTime(row.created_at, undefined, undefined, true)}</TableCell>
                      <TableCell className="px-3 py-1.5">
                        <Badge variant={row.action === "assign" ? "default" : "destructive"} className="text-[10px]">{row.action === "assign" ? tr("inventory:roles_panel.assignment") : row.action === "revoke" ? tr("inventory:roles_panel.revocation") : row.action}</Badge>
                      </TableCell>
                      <TableCell className="px-3 py-1.5">{INVENTORY_ROLE_LABELS.find((d) => d.value === row.role)?.label.split(" — ")[0] ?? row.role}</TableCell>
                      <TableCell className="px-3 py-1.5">{u?.full_name || row.target_user_id.slice(0, 8)}</TableCell>
                      <TableCell className="px-3 py-1.5 text-muted-foreground">{row.comment || "—"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {filteredAudit.length > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 border-t border-border text-xs">
              <span className="text-muted-foreground">
                {tr("inventory:roles_panel.range", { from: safePage * PAGE_SIZE + 1, to: Math.min((safePage + 1) * PAGE_SIZE, filteredAudit.length), total: filteredAudit.length })}
              </span>
              <div className="flex items-center gap-1 flex-wrap">
                <Button variant="ghost" size="icon" aria-label={tr("inventory:roles_panel.previous_audit_page")} className="h-7 w-7" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </Button>
                <span className="px-2 tabular-nums" role="status" aria-live="polite">{safePage + 1} / {totalPages}</span>
                <Button variant="ghost" size="icon" aria-label={tr("inventory:roles_panel.next_audit_page")} className="h-7 w-7" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>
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
