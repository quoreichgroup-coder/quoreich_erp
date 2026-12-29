import { useTranslation } from "react-i18next";
import { formatDateTime } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useId, useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download, FileText, Lock, X, History, Columns3 } from "lucide-react";
import { useHrRoleAudit, useMyHrRoles } from "@/hooks/use-hr-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { canDo, type HrRole } from "@/lib/hr-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";

type ColKey = "date" | "action" | "role" | "actor" | "target" | "reason";
const ALL_COLS = lazyValue((): { key: ColKey; header: string }[] => [
  { key: "date", header: tr("grc:shared.date") },
  { key: "action", header: tr("grc:shared.action") },
  { key: "role", header: tr("grc:roles.role") },
  { key: "actor", header: tr("grc:audit.actor") },
  { key: "target", header: tr("grc:roles.target_user") },
  { key: "reason", header: tr("grc:shared.reason") },
]);

const ROLE_LABELS = lazyValue((): Record<HrRole, string> => ({
  hr_clerk: tr("grc:role.hr_clerk"),
  hr_approver: tr("grc:role.hr_approver"),
  payroll_officer: tr("grc:role.payroll_officer"),
  hr_auditor: tr("grc:role.hr_auditor"),
  hr_admin: tr("grc:role.hr_admin"),
}));

const PAGE_SIZE = 25;

export default function AuditHr() {
  const { t } = useTranslation("grc");
  const designFieldId = useId();
  const perms = useMyHrRoles();
  const canView = canDo(perms, "view_sensitive");
  const canExport = canDo(perms, "export");
  const exportTip = canExport ? t("roles.export_audit") : t("audit.hr_locked");
  const viewTip = canView ? t("audit.view") : t("audit.hr_locked");

  const { data: audit = [], isLoading } = useHrRoleAudit();
  const { data: users = [] } = useTenantProfiles();

  const [fUser, setFUser] = useState("all");
  const [fActor, setFActor] = useState("all");
  const [fAction, setFAction] = useState("all");
  const [fRole, setFRole] = useState("all");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [page, setPage] = useState(0);
  const [selectedCols, setSelectedCols] = useState<Set<ColKey>>(
    () => new Set(ALL_COLS.map((c) => c.key)),
  );
  const toggleCol = (k: ColKey) =>
    setSelectedCols((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      if (next.size === 0) next.add(k); // keep at least one
      return next;
    });
  const activeCols = ALL_COLS.filter((c) => selectedCols.has(c.key));

  const filtered = useMemo(() => {
    const fromTs = fFrom ? new Date(fFrom).getTime() : null;
    const toTs = fTo ? new Date(fTo).getTime() + 86_400_000 : null;
    return audit.filter((r) => {
      if (fUser !== "all" && r.target_user_id !== fUser) return false;
      if (fActor !== "all" && r.performed_by !== fActor) return false;
      if (fAction !== "all" && r.action !== fAction) return false;
      if (fRole !== "all" && r.role !== fRole) return false;
      const ts = new Date(r.created_at).getTime();
      if (fromTs && ts < fromTs) return false;
      if (toTs && ts >= toTs) return false;
      return true;
    });
  }, [audit, fUser, fActor, fAction, fRole, fFrom, fTo]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);
  const activeCount =
    (fUser !== "all" ? 1 : 0) + (fActor !== "all" ? 1 : 0) +
    (fAction !== "all" ? 1 : 0) + (fRole !== "all" ? 1 : 0) +
    (fFrom ? 1 : 0) + (fTo ? 1 : 0);

  const resetFilters = () => {
    setFUser("all"); setFActor("all"); setFAction("all"); setFRole("all");
    setFFrom(""); setFTo(""); setPage(0);
  };

  const nameOf = (id: string) => users.find((u) => u.id === id)?.full_name || id.slice(0, 8);

  const rowToFlat = (r: any) => ({
    date: new Date(r.created_at).toISOString(),
    action: r.action === "grant" ? t("roles.grant") : t("roles.revoke"),
    role: ROLE_LABELS[r.role as HrRole] ?? r.role,
    actor: nameOf(r.performed_by),
    target: nameOf(r.target_user_id),
    reason: r.reason ?? "",
  });

  const exportCSV = () => {
    if (!canExport || activeCols.length === 0) return;
    exportToCSV(
      filtered.map(rowToFlat),
      activeCols.map((c) => ({ key: c.key as keyof ReturnType<typeof rowToFlat>, header: c.header })),
      `hr-role-audit-${new Date().toISOString().slice(0, 10)}`,
    );
  };

  const exportPDF = () => {
    if (!canExport || activeCols.length === 0) return;
    const formatters: Record<ColKey, (r: any) => string> = {
      date: (r) => formatDateTime(r.created_at, undefined, undefined, true),
      action: (r) => (r.action === "grant" ? t("roles.grant") : t("roles.revoke")),
      role: (r) => ROLE_LABELS[r.role as HrRole] ?? r.role,
      actor: (r) => nameOf(r.performed_by),
      target: (r) => nameOf(r.target_user_id),
      reason: (r) => r.reason ?? "",
    };
    exportToPDF({
      filename: `hr-role-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: t("audit.hr_title"),
      subtitle: `${t("shared.lines", { count: filtered.length })} · ${t("audit.columns_count", { count: activeCols.length })}`,
      columns: activeCols.map((c) => ({ key: c.key, header: c.header, format: formatters[c.key] })),
      rows: filtered as any[],
    });
  };

  if (!canView) {
    return (
      <PageShell>
        <Breadcrumb items={[{ label: t("audit.breadcrumb") }, { label: t("audit.hr_roles") }]} />
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <Lock className="w-8 h-8 mx-auto mb-3 text-muted-foreground" />
          <h2 className="text-base font-semibold mb-1">{t("audit.restricted")}</h2>
          <p className="text-sm text-muted-foreground">{viewTip}</p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("audit.breadcrumb") }, { label: t("audit.hr_roles") }]} />
      <GuidanceBanner
        title={t("audit.hr_guidance_title")}
        description={t("audit.hr_guidance")}
      />

      <div className="flex items-center justify-between mb-4 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">
          <History className="w-4 h-4 text-primary" /> {t("audit.hr_title")}
        </span>} />
        <div className="flex gap-2 flex-wrap">
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="outline" size="sm" className="h-8 text-xs gap-1"
                disabled={!canExport}
                title={canExport ? t("audit.columns_choose") : exportTip}
                aria-label={t("audit.columns_label")}
              >
                {canExport ? <Columns3 className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                {t("audit.columns_button", { n: activeCols.length, total: ALL_COLS.length })}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-2">
              <div className="text-[11px] font-medium text-muted-foreground uppercase px-1 pb-1">
                {t("audit.columns_title")}
              </div>
              {ALL_COLS.map((c) => (
                <label key={c.key} className="flex items-center gap-2 px-1 py-1.5 text-xs rounded hover:bg-muted/40 cursor-pointer">
                  <Checkbox
                    checked={selectedCols.has(c.key)}
                    onCheckedChange={() => toggleCol(c.key)}
                  />
                  {c.header}
                </label>
              ))}
              <div className="flex justify-between pt-2 border-t border-border mt-1 flex-wrap">
                <Button variant="ghost" size="sm" className="h-6 text-[11px]"
                  onClick={() => setSelectedCols(new Set(ALL_COLS.map((c) => c.key)))}>
                  {t("audit.columns_all")}
                </Button>
                <Button variant="ghost" size="sm" className="h-6 text-[11px]"
                  onClick={() => setSelectedCols(new Set([ALL_COLS[0].key]))}>
                  {t("audit.columns_min")}
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <Button
            variant="outline" size="sm" className="h-8 text-xs gap-1"
            disabled={!canExport || filtered.length === 0 || activeCols.length === 0}
            aria-label={exportTip} title={exportTip} onClick={exportCSV}
          >
            {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} CSV
          </Button>
          <Button
            variant="outline" size="sm" className="h-8 text-xs gap-1"
            disabled={!canExport || filtered.length === 0 || activeCols.length === 0}
            aria-label={exportTip} title={exportTip} onClick={exportPDF}
          >
            {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} PDF
          </Button>
        </div>
      </div>

      <div className="bg-card rounded-lg border border-border p-3 mb-3 flex flex-wrap items-end gap-2">
        <FilterSelect label={t("roles.target_user")} value={fUser} onChange={(v) => { setFUser(v); setPage(0); }}>
          <SelectItem value="all">{t("common:table.all")}</SelectItem>
          {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
        </FilterSelect>
        <FilterSelect label={t("audit.actor")} value={fActor} onChange={(v) => { setFActor(v); setPage(0); }}>
          <SelectItem value="all">{t("common:table.all")}</SelectItem>
          {users.map((u) => <SelectItem key={u.id} value={u.id}>{u.full_name || u.id.slice(0, 8)}</SelectItem>)}
        </FilterSelect>
        <FilterSelect label={t("shared.action")} value={fAction} onChange={(v) => { setFAction(v); setPage(0); }} width={140}>
          <SelectItem value="all">{t("roles.all_actions")}</SelectItem>
          <SelectItem value="grant">{t("roles.grant")}</SelectItem>
          <SelectItem value="revoke">{t("roles.revoke")}</SelectItem>
        </FilterSelect>
        <FilterSelect label={t("roles.role")} value={fRole} onChange={(v) => { setFRole(v); setPage(0); }}>
          <SelectItem value="all">{t("common:table.all")}</SelectItem>
          {(Object.keys(ROLE_LABELS) as HrRole[]).map((r) => (
            <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>
          ))}
        </FilterSelect>
        <div className="space-y-1">
          <Label htmlFor={`${designFieldId}-0`} className="text-[10px] uppercase text-muted-foreground">{t("roles.from")}</Label>
          <Input id={`${designFieldId}-0`} type="date" value={fFrom} onChange={(e) => { setFFrom(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${designFieldId}-1`} className="text-[10px] uppercase text-muted-foreground">{t("roles.to")}</Label>
          <Input id={`${designFieldId}-1`} type="date" value={fTo} onChange={(e) => { setFTo(e.target.value); setPage(0); }} className="h-8 text-xs w-[140px] max-w-full" />
        </div>
        {activeCount > 0 && (
          <Button variant="ghost" size="sm" className="h-8 text-xs gap-1" onClick={resetFilters}>
            <X className="w-3 h-3" /> {t("roles.clear", { n: activeCount })}
          </Button>
        )}
        <span className="text-[11px] text-muted-foreground ml-auto">
          {t("audit.entries", { shown: filtered.length, count: audit.length })}
        </span>
      </div>

      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="overflow-auto">
          <Table aria-label={t("audit.hr_table")} className="w-full text-xs min-w-[40rem]">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>{t("shared.date")}</Th><Th>{t("shared.action")}</Th><Th>{t("roles.role")}</Th>
                <Th>{t("audit.actor")}</Th><Th>{t("roles.target_user")}</Th><Th>{t("shared.reason")}</Th>
              </tr>
            </thead>
            <tbody>
              {isLoading && <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">{t("audit.loading")}</td></tr>}
              {!isLoading && pageRows.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  {activeCount > 0 ? t("audit.none_match") : t("roles.no_action")}
                </td></tr>
              )}
              {pageRows.map((row) => (
                <tr key={row.id} className="border-b border-border/50 hover:bg-muted/20">
                  <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(row.created_at, undefined, undefined, true)}</td>
                  <td className="px-3 py-2">
                    <Badge variant={row.action === "grant" ? "default" : "destructive"} className="text-[10px]">
                      {row.action === "grant" ? t("roles.grant") : t("roles.revoke")}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">{ROLE_LABELS[row.role as HrRole] ?? row.role}</td>
                  <td className="px-3 py-2">{nameOf(row.performed_by)}</td>
                  <td className="px-3 py-2">{nameOf(row.target_user_id)}</td>
                  <td className="px-3 py-2 text-muted-foreground">{row.reason || "—"}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-3 py-2 border-t border-border text-xs flex-wrap">
            <span className="text-muted-foreground">{t("audit.page", { page: safePage + 1, total: totalPages })}</span>
            <div className="flex gap-1 flex-wrap">
              <Button variant="outline" size="sm" className="h-7 text-xs" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>{t("roles.previous")}</Button>
              <Button variant="outline" size="sm" className="h-7 text-xs" disabled={safePage >= totalPages - 1} onClick={() => setPage(safePage + 1)}>{t("roles.next")}</Button>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}

function Th({ children }: { children?: React.ReactNode }) {
  return <th className="text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider">{children}</th>;
}

function FilterSelect({
  label, value, onChange, children, width = 180,
}: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode; width?: number }) {
  const designFieldId1 = useId();
  return (
    <div className="space-y-1">
      <Label htmlFor={`${designFieldId1}-2`} className="text-[10px] uppercase text-muted-foreground">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={`${designFieldId1}-2`} className="h-8 text-xs" style={{ width }}><SelectValue /></SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  );
}
