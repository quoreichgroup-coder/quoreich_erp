import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCrmRoleAudit, useMyCrmRoles, useCrmStageAudit } from "@/hooks/use-crm-data";
import { ROLE_LABELS, actionTooltip, type CrmRole } from "@/lib/crm-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { buildRoleAuditPreview, buildStageAuditPreview, type AuditPreview } from "@/lib/crm-audit-export";
import CrmAuditExportPreviewDialog from "@/components/CrmAuditExportPreviewDialog";
import { ShieldAlert, Eye } from "lucide-react";
import { formatDateTime } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export default function CrmControl() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: audit = [], isLoading } = useCrmRoleAudit();
  const { data: stageAudit = [], isLoading: stageLoading } = useCrmStageAudit();
  const [preview, setPreview] = useState<AuditPreview | null>(null);


  if (!perms.canAudit) {
    return (
      <PageShell>
        <div className="space-y-3">
          <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:control.breadcrumb") }]} />
          <Card><CardContent className="py-6 text-center text-xs text-muted-foreground">
            <ShieldAlert className="w-5 h-5 mx-auto mb-2 text-warning" />
            {tr("crm:control.restricted")}
          </CardContent></Card>
        </div>
      </PageShell>
    );
  }

  function maskUser(id: string | null | undefined) {
    if (!id) return "—";
    return perms.canViewSensitive ? id : `${id.slice(0, 8)}…`;
  }
  function maskReason(reason: string | null | undefined) {
    if (!reason) return "—";
    return perms.canViewSensitive ? reason : "•••";
  }
  function maskSubject(subject: string) {
    return perms.canViewSensitive ? subject : subject.replace(/\b[\w-]{6,}\b/g, "•••");
  }

  function exportRolesCsv() {
    if (!perms.canExport) return;
    exportToCSV(
      audit.map((r) => ({
        date: new Date(r.created_at).toISOString(),
        action: r.action,
        role: ROLE_LABELS[r.role as CrmRole] ?? r.role,
        target_user: maskUser(r.target_user_id),
        performed_by: maskUser(r.performed_by),
        reason: maskReason(r.reason),
      })),
      [
        { key: "date", header: tr("crm:shared.date") }, { key: "action", header: tr("crm:shared.action") },
        { key: "role", header: tr("crm:shared.role") }, { key: "target_user", header: tr("crm:audit.target_user") },
        { key: "performed_by", header: tr("crm:audit.by") }, { key: "reason", header: tr("crm:audit.reason") },
      ],
      `crm-audit-roles-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function exportRolesPdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-audit-roles-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:control.pdf_roles"),
      subtitle: `${tr("crm:control.entries", { count: audit.length })}${perms.canViewSensitive ? "" : tr("crm:control.masked_suffix")}`,
      columns: [
        { key: "created_at", header: tr("crm:shared.date"), format: (r) => formatDateTime((r as { created_at: string }).created_at, undefined, undefined, true) },
        { key: "action", header: tr("crm:shared.action") },
        { key: "role", header: tr("crm:shared.role"), format: (r) => ROLE_LABELS[(r as { role: string }).role as CrmRole] ?? (r as { role: string }).role },
        { key: "target_user_id", header: tr("crm:control.target_short"), format: (r) => maskUser((r as { target_user_id: string }).target_user_id) },
        { key: "performed_by", header: tr("crm:audit.by"), format: (r) => maskUser((r as { performed_by: string | null }).performed_by) },
        { key: "reason", header: tr("crm:audit.reason"), format: (r) => maskReason((r as { reason: string | null }).reason) },
      ],
      rows: audit as unknown as Record<string, unknown>[],
    });
  }

  function exportStageCsv() {
    if (!perms.canExport) return;
    exportToCSV(
      stageAudit.map((a) => ({
        date: new Date(a.created_at).toISOString(),
        opportunity: a.opportunity_id ?? "",
        subject: maskSubject(a.subject),
        by: maskUser(a.created_by),
      })),
      [
        { key: "date", header: tr("crm:shared.date") },
        { key: "opportunity", header: tr("crm:shared.opportunity") },
        { key: "subject", header: tr("crm:audit.change") },
        { key: "by", header: tr("crm:audit.by") },
      ],
      `crm-audit-stages-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function exportStagePdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-audit-stages-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:control.pdf_stages"),
      subtitle: `${tr("crm:control.entries", { count: stageAudit.length })}${perms.canViewSensitive ? "" : tr("crm:control.masked_suffix")}`,
      columns: [
        { key: "created_at", header: tr("crm:shared.date"), format: (r) => formatDateTime((r as { created_at: string }).created_at, undefined, undefined, true) },
        { key: "opportunity_id", header: tr("crm:shared.opportunity") },
        { key: "subject", header: tr("crm:audit.change"), format: (r) => maskSubject((r as { subject: string }).subject) },
        { key: "created_by", header: tr("crm:audit.by"), format: (r) => maskUser((r as { created_by: string | null }).created_by) },
      ],
      rows: stageAudit as unknown as Record<string, unknown>[],
    });
  }

  const PreviewButton = ({ onClick }: { onClick: () => void }) => (
    <Button
      size="sm" variant="outline" className="h-7 text-[11px]"
      disabled={!perms.canExport}
      title={actionTooltip(perms, "export", tr("crm:control.preview_export_hint"))}
      onClick={onClick}
    >
      <Eye className="w-3 h-3 mr-1" /> {tr("crm:control.preview_export")}
    </Button>
  );

  function openRolesPreview() {
    setPreview(buildRoleAuditPreview(perms, audit));
  }
  function openStagesPreview() {
    setPreview(buildStageAuditPreview(perms, stageAudit));
  }
  function handleConfirmCsv() {
    if (!preview) return;
    if (preview.kind === "roles") exportRolesCsv(); else exportStageCsv();
    setPreview(null);
  }
  function handleConfirmPdf() {
    if (!preview) return;
    if (preview.kind === "roles") exportRolesPdf(); else exportStagePdf();
    setPreview(null);
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:control.breadcrumb") }]} />
        <PageHeader title={tr("crm:control.title")} />
      <GuidanceBanner
          title={tr("crm:control.title")}
          description={tr("crm:control.description")}
        />

        <Tabs defaultValue="roles">
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="roles" className="text-xs">{tr("crm:control.tab_roles", { n: audit.length })}</TabsTrigger>
            <TabsTrigger value="stages" className="text-xs">{tr("crm:control.tab_stages", { n: stageAudit.length })}</TabsTrigger>
          </TabsList>

          <TabsContent value="roles" className="mt-3">
            <Card>
              <CardHeader className="flex flex-col items-start justify-between gap-2 py-2 sm:flex-row sm:items-center sm:space-y-0">
                <CardTitle className="text-xs">{tr("crm:control.roles_log")}</CardTitle>
                <PreviewButton onClick={openRolesPreview} />
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                <Table aria-label={tr("crm:control.roles_log")} className="min-w-[640px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[11px]">{tr("crm:shared.date")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:shared.action")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:shared.role")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:audit.target_user")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:audit.by")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:audit.reason")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoading ? (
                      <TableRow><TableCell colSpan={6} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:shared.loading")}</TableCell></TableRow>
                    ) : audit.length === 0 ? (
                      <TableRow><TableCell colSpan={6} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:control.no_movement")}</TableCell></TableRow>
                    ) : audit.map((r) => (
                      <TableRow key={r.id} className="text-xs">
                        <TableCell className="font-mono text-[10px]">{formatDateTime(r.created_at, undefined, undefined, true)}</TableCell>
                        <TableCell>
                          <Badge variant={r.action === "grant" ? "default" : "outline"} className="text-[10px]">
                            {r.action === "grant" ? tr("crm:audit.granted") : tr("crm:audit.revoked")}
                          </Badge>
                        </TableCell>
                        <TableCell>{ROLE_LABELS[r.role as CrmRole] ?? r.role}</TableCell>
                        <TableCell className="font-mono text-[10px]">{maskUser(r.target_user_id)}</TableCell>
                        <TableCell className="font-mono text-[10px]">{maskUser(r.performed_by)}</TableCell>
                        <TableCell className="text-muted-foreground">{maskReason(r.reason)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="stages" className="mt-3">
            <Card>
              <CardHeader className="flex flex-col items-start justify-between gap-2 py-2 sm:flex-row sm:items-center sm:space-y-0">
                <CardTitle className="text-xs">{tr("crm:control.stage_changes")}</CardTitle>
                <PreviewButton onClick={openStagesPreview} />
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                <Table aria-label={tr("crm:control.stage_changes")} className="min-w-[640px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[11px]">{tr("crm:shared.date")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:shared.opportunity")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:audit.change")}</TableHead>
                      <TableHead className="text-[11px]">{tr("crm:audit.by")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {stageLoading ? (
                      <TableRow><TableCell colSpan={4} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:shared.loading")}</TableCell></TableRow>
                    ) : stageAudit.length === 0 ? (
                      <TableRow><TableCell colSpan={4} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:control.no_change")}</TableCell></TableRow>
                    ) : stageAudit.map((a) => (
                      <TableRow key={a.id} className="text-xs">
                        <TableCell className="font-mono text-[10px]">{formatDateTime(a.created_at, undefined, undefined, true)}</TableCell>
                        <TableCell className="font-mono text-[10px]">{a.opportunity_id?.slice(0, 8) ?? "—"}…</TableCell>
                        <TableCell>{maskSubject(a.subject)}</TableCell>
                        <TableCell className="font-mono text-[10px]">{maskUser(a.created_by)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <CrmAuditExportPreviewDialog
        open={!!preview}
        onClose={() => setPreview(null)}
        preview={preview}
        onConfirmCsv={handleConfirmCsv}
        onConfirmPdf={handleConfirmPdf}
      />
    </PageShell>
  );
}
