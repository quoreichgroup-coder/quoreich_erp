import { localIsoDate } from "@/lib/locale-format";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Eye, ShieldAlert } from "lucide-react";
import { Breadcrumb } from "@/components/Breadcrumb";
import CrmAuditExportPreviewDialog from "@/components/CrmAuditExportPreviewDialog";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { LedgerList } from "@/components/ledger-grid";
import { ListSearch } from "@/components/ListSearch";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAddress } from "@/hooks/use-address";
import { useCrmOpportunities, useCrmRoleAudit, useCrmStageAudit, useMemberName, useMyCrmRoles } from "@/hooks/use-crm-data";
import { buildRoleAuditPreview, buildStageAuditPreview, type AuditNames, type AuditPreview } from "@/lib/crm-audit-export";
import { actionTooltip } from "@/lib/crm-roles";
import { matchesText } from "@/lib/search-text";
import { exportTable, type ExportFormat } from "@/lib/table-export";

/** Une ligne du journal : les textes montrés et exportés, plus la date et l'affaire d'origine. */
type Line = { id: string; at: string; opportunity: string | null; cells: Record<string, string> };

export default function CrmControl() {
  const { t } = useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: roles = [], isLoading: rolesLoading } = useCrmRoleAudit();
  const { data: stages = [], isLoading: stagesLoading } = useCrmStageAudit();
  const { data: opportunities = [], isLoading: namesLoading } = useCrmOpportunities();
  const member = useMemberName();
  const [address, setAddress] = useAddress();
  const tab = address.get("tab") === "stages" ? "stages" : "roles";
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<AuditPreview | null>(null);

  const names = useMemo<AuditNames>(() => {
    const byId = new Map(opportunities.map((o) => [o.id, { number: o.opportunity_number, name: o.name }]));
    return { member, opportunity: (id) => (id ? byId.get(id) : undefined) };
  }, [opportunities, member]);

  if (!perms.canAudit) {
    return (
      <PageShell>
        <div className="space-y-3">
          <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: t("control.breadcrumb") }]} />
          <PageHeader title={t("control.title")} />
          <Card><CardContent className="py-6 text-center text-xs text-muted-foreground">
            <ShieldAlert aria-hidden className="w-5 h-5 mx-auto mb-2 text-warning" />
            {t("control.restricted")}
          </CardContent></Card>
        </div>
      </PageShell>
    );
  }

  const audit = tab === "roles" ? buildRoleAuditPreview(perms, roles, names) : buildStageAuditPreview(perms, stages, names);
  const source: { id: string; created_at: string; opportunity_id?: string | null }[] = tab === "roles" ? roles : stages;
  const all: Line[] = source.map((r, i) => ({
    id: r.id, at: r.created_at, opportunity: names.opportunity(r.opportunity_id) ? r.opportunity_id ?? null : null, cells: audit.rows[i],
  }));
  const rows = all.filter((r) => matchesText(search, Object.values(r.cells)));
  const title = t(tab === "roles" ? "control.roles_log" : "control.stage_changes");

  /** L'aperçu montre exactement ce qui part dans le fichier. */
  function download(format: ExportFormat) {
    if (!preview || !perms.canExport) return;
    exportTable(format, preview.rows, preview.columns, `crm-audit-${preview.kind}-${localIsoDate()}`,
      `${t(preview.kind === "roles" ? "control.pdf_roles" : "control.pdf_stages")}${perms.canViewSensitive ? "" : t("control.masked_suffix")}`);
    setPreview(null);
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: t("control.breadcrumb") }]} />
        <PageHeader title={t("control.title")} />
        <GuidanceBanner title={t("control.title")} description={t("control.description")} />

        <Tabs value={tab} onValueChange={(next) => { setSearch(""); setAddress({ tab: next === "stages" ? next : null }); }}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="roles" className="text-xs">{t("control.tab_roles", { n: roles.length })}</TabsTrigger>
            <TabsTrigger value="stages" className="text-xs">{t("control.tab_stages", { n: stages.length })}</TabsTrigger>
          </TabsList>
          <TabsContent value={tab}>
            <Card>
              <ListSearch value={search} onChange={setSearch} label={t("control.search")} />
              {(tab === "roles" ? rolesLoading : stagesLoading || namesLoading) ? <p className="py-6 text-center text-xs text-muted-foreground">{t("shared.loading")}</p>
                : <LedgerList<Line> key={tab} id={`crm-audit-${tab}`} rows={rows} scope={search} rowKey={(r) => r.id} rowTestId="crm-audit-row" label={title}
                  empty={t(all.length ? "control.no_match" : tab === "roles" ? "control.no_movement" : "control.no_change")}
                  tools={(shown) => <div className="px-3 pb-2">
                    <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport} title={actionTooltip(perms, "export", t("control.preview_export_hint"))}
                      onClick={() => setPreview({ ...audit, rows: shown.map((r) => r.cells), totalCount: shown.length })}>
                      <Eye aria-hidden className="mr-1 h-3.5 w-3.5" /> {t("control.preview_export")}
                    </Button></div>}
                  columns={audit.columns.map((c, i) => ({
                    key: c.key, label: c.header, kind: i === 0 ? "primary" as const : undefined,
                    text: (r: Line) => r.cells[c.key], sort: c.key === "date" ? (r: Line) => r.at : undefined,
                    filter: c.key === "action" || c.key === "role" ? "values" as const : undefined,
                    cellClassName: c.key === "date" ? "tabular-nums md:whitespace-nowrap" : "[overflow-wrap:anywhere]",
                    cell: c.key === "opportunity"
                      ? (r: Line) => r.opportunity ? <Link to={`/crm/opportunities?opp=${r.opportunity}`} className="text-primary underline-offset-2 hover:underline">{r.cells.opportunity}</Link> : r.cells.opportunity
                      : undefined,
                  }))} />}
            </Card>
          </TabsContent>
        </Tabs>
      </div>

      <CrmAuditExportPreviewDialog open={!!preview} onClose={() => setPreview(null)} preview={preview} onConfirmCsv={() => download("csv")} onConfirmPdf={() => download("pdf")} />
    </PageShell>
  );
}
