import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AssetReadError } from "@/components/AssetReadError";
import { AlertTriangle, ShieldCheck, FileWarning, Download, FileText, Lock, History } from "lucide-react";
import { useAssets } from "@/hooks/use-asset-data";
import {
  useFixedAssetRoleAudit,
  useMyFixedAssetRoles,
  useAssetDisposals,
  useAssetKpis,
} from "@/hooks/use-fixed-assets-data";
import { actionTooltip, canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { Link } from "react-router-dom";
import { useGlReconciliation } from "@/hooks/use-gl-controls";
import { useAssetDepreciationGaps } from "@/hooks/use-asset-accounting";
import { useTranslation } from "react-i18next";
import { localIsoDate, formatDateTime } from "@/lib/locale-format";

// Les codes restent ceux de la logique ; seuls leurs libellés suivent la langue.
const STATUS_KEYS: Record<string, string> = { Pass: "control.status_pass", Fail: "control.status_fail", Warning: "control.status_warning" };
const SEVERITY_KEYS = { critical: "control.severity_critical", warning: "control.severity_warning", info: "control.severity_info" } as const;
const TYPE_KEYS: Record<string, string> = { end_of_life: "control.type_end_of_life", warranty: "control.type_warranty", maintenance: "control.type_maintenance" };

export default function AssetsControl() {
  const { t } = useTranslation("assets");
  const perms = useMyFixedAssetRoles();
  const assetQuery = useAssets();
  const disposalQuery = useAssetDisposals();
  const kpiQuery = useAssetKpis();
  const auditQuery = useFixedAssetRoleAudit();
  const todayIso = localIsoDate();
  // Mois précédent : celui dont la dotation doit être passée avant la clôture.
  const lastMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; })();
  const reconQuery = useGlReconciliation(todayIso);
  const gapsQuery = useAssetDepreciationGaps(lastMonth);
  const recon = (reconQuery.data ?? []).filter((r) => r.area === "FA_GROSS" || r.area === "FA_DEPR");
  const gaps = gapsQuery.data ?? [];
  const { data: assets = [] } = assetQuery;
  const { data: disposals = [] } = disposalQuery;
  const { data: kpis } = kpiQuery;
  const { data: audit = [] } = auditQuery;
  const checksQueries = [assetQuery, disposalQuery, kpiQuery];
  const checksError = checksQueries.find(query => query.isError);
  const checksLoading = checksQueries.some(query => query.isLoading);
  const alertsReady = !assetQuery.isError && !assetQuery.isLoading;
  const checksReady = !checksError && !checksLoading;
  const auditRows = audit.slice(0, 50);
  const canExport = canDo(perms, "export") && !auditQuery.isError && !auditQuery.isLoading && audit.length > 0;

  const alerts = useMemo(() => {
    const out: { assetCode: string; type: string; message: string; severity: "critical" | "warning" | "info"; dueDate: string }[] = [];
    const today = new Date();
    assets.filter(asset => asset.status !== "disposed").forEach((a) => {
      if (canDo(perms, "view_sensitive") && Number(a.net_book_value) <= 0 && a.status === "active") {
        out.push({ assetCode: a.asset_code, type: "end_of_life", message: t("control.alert_fully_depreciated", { name: a.name }), severity: "warning", dueDate: localIsoDate(today) });
      }
      if (a.warranty_expiry) {
        const d = new Date(a.warranty_expiry);
        const days = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (days < 0) out.push({ assetCode: a.asset_code, type: "warranty", message: t("control.alert_warranty_expired", { name: a.name }), severity: "critical", dueDate: a.warranty_expiry });
        else if (days < 90) out.push({ assetCode: a.asset_code, type: "warranty", message: t("control.alert_warranty_expiring", { days, name: a.name }), severity: "warning", dueDate: a.warranty_expiry });
      }
      if (a.next_maintenance) {
        const d = new Date(a.next_maintenance);
        const days = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (days < 0) out.push({ assetCode: a.asset_code, type: "maintenance", message: t("control.alert_maintenance_late", { name: a.name }), severity: "critical", dueDate: a.next_maintenance });
        else if (days < 30) out.push({ assetCode: a.asset_code, type: "maintenance", message: t("control.alert_maintenance_due", { days, name: a.name }), severity: "warning", dueDate: a.next_maintenance });
      }
    });
    return out;
  }, [assets, perms, t]);

  const integrityChecks = useMemo(() => {
    const canViewAmounts = canDo(perms, "view_sensitive");
    const overDep = assets.filter((a) => Number(a.accumulated_depreciation) > Number(a.acquisition_cost) - Number(a.salvage_value || 0));
    const negNbv = assets.filter((a) => Number(a.net_book_value) < 0);
    const pendingDisposals = disposals.filter((d) => !d.journal_entry_id);
    return [
      { check: t("control.check_nbv"), status: !canViewAmounts ? "Warning" : negNbv.length === 0 ? "Pass" : "Fail", details: !canViewAmounts ? t("control.amounts_protected") : negNbv.length === 0 ? t("control.assets_checked", { n: assets.length }) : t("control.negative_nbv", { n: negNbv.length }) },
      { check: t("control.check_over_depreciation"), status: !canViewAmounts ? "Warning" : overDep.length === 0 ? "Pass" : "Fail", details: !canViewAmounts ? t("control.amounts_protected") : overDep.length === 0 ? t("control.no_over_depreciation") : t("control.over_depreciation", { n: overDep.length }) },
      { check: t("control.check_disposals"), status: pendingDisposals.length === 0 ? "Pass" : "Warning", details: pendingDisposals.length === 0 ? t("control.disposals_all_linked") : t("control.disposals_unlinked", { n: pendingDisposals.length }) },
      { check: t("control.check_register"), status: canViewAmounts && kpis && kpis.gross_value != null && kpis.accumulated != null && kpis.net_book_value != null && Math.abs((kpis.gross_value - kpis.accumulated) - kpis.net_book_value) < 1 ? "Pass" : "Warning", details: !canViewAmounts ? t("control.amounts_protected") : kpis?.gross_value != null && kpis.accumulated != null && kpis.net_book_value != null ? t("control.register_equation", { amount: maskAmount(perms, kpis.net_book_value) }) : t("control.kpis_unavailable") },
    ];
  }, [assets, disposals, kpis, perms, t]);

  const critical = alerts.filter((a) => a.severity === "critical").length;
  const warnings = alerts.filter((a) => a.severity === "warning").length;
  const passed = integrityChecks.filter((c) => c.status === "Pass").length;

  const handleExport = () => {
    if (!canExport) return;
    exportToCSV(
      audit.map((r) => ({
        Date: r.created_at, Acteur: r.actor_user_id, Cible: r.target_user_id || "",
        Rôle: r.role || "", Action: r.action, Commentaire: r.details?.comment || "",
      })),
      [
        { key: "Date", header: t("control.col_date") }, { key: "Acteur", header: t("control.col_actor") },
        { key: "Cible", header: t("control.col_target_user") }, { key: "Rôle", header: t("control.col_role") },
        { key: "Action", header: t("control.col_action") }, { key: "Commentaire", header: t("control.col_comment") },
      ],
      `assets-audit-${localIsoDate()}`,
    );
  };

  const handleExportPDF = () => {
    if (!canExport) return;
    exportToPDF({
      filename: `assets-audit-${localIsoDate()}.pdf`,
      title: t("control.pdf_title"),
      subtitle: t("control.pdf_subtitle", { n: audit.length }),
      columns: [
        { key: "Date", header: t("control.col_date"), format: (r) => formatDateTime(r.created_at, undefined, undefined, true) },
        { key: "Acteur", header: t("control.col_actor"), format: (r) => String(r.actor_user_id || "").slice(0, 8) },
        { key: "Cible", header: t("control.col_target"), format: (r) => String(r.target_user_id || "").slice(0, 8) },
        { key: "Rôle", header: t("control.col_role"), format: (r) => r.role || "" },
        { key: "Action", header: t("control.col_action"), format: (r) => r.action },
        { key: "Commentaire", header: t("control.col_comment"), format: (r) => r.details?.comment || "" },
      ],
      rows: audit,
    });
  };

  const exportTooltip = actionTooltip(perms, "export", t("control.export_tooltip"));

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("control.bc_finance") }, { label: t("control.bc_assets"), href: "/assets" }, { label: t("control.bc_control") }]} />
      <GuidanceBanner title={t("control.banner_title")} description={t("control.banner_description")} />

      <PageHeader title={t("control.title")} actions={<div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="gap-1.5"
          disabled={!canExport}
          onClick={handleExport}
          aria-label={exportTooltip} title={exportTooltip}>
          {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          {t("control.export_csv")}
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5"
          disabled={!canExport}
          onClick={handleExportPDF}
          aria-label={exportTooltip} title={exportTooltip}>
          {canDo(perms, "export") ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          {t("control.export_pdf")}
        </Button>
        </div>} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />{t("control.alerts_critical")}</div>
          <div className="text-xl font-bold text-destructive">{alertsReady ? critical : "—"}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />{t("control.warnings")}</div>
          <div className="text-xl font-bold text-warning">{alertsReady ? warnings : "—"}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><ShieldCheck className="w-3.5 h-3.5" />{t("control.integrity_kpi")}</div>
          <div className="text-xl font-bold text-foreground">{checksReady ? t("control.passed", { passed, total: integrityChecks.length }) : "—"}</div>
        </CardContent></Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("control.active_alerts")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {assetQuery.isError ? <AssetReadError title={t("control.alerts_unavailable")} query={assetQuery} /> : assetQuery.isLoading ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />) :
              alerts.length === 0 ? (
                <div className="text-xs text-muted-foreground py-6 text-center">{t("control.no_alerts")}</div>
              ) : alerts.map((a, i) => (
                <div key={i} className={`flex items-start gap-3 p-3 rounded-lg border text-xs ${a.severity === "critical" ? "bg-destructive/5 border-destructive/20" : a.severity === "warning" ? "bg-warning/5 border-warning/20" : "bg-muted/30 border-border"}`}>
                  <FileWarning className={`w-4 h-4 mt-0.5 shrink-0 ${a.severity === "critical" ? "text-destructive" : a.severity === "warning" ? "text-warning" : "text-muted-foreground"}`} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <Badge variant="outline" className="text-[10px] capitalize">{TYPE_KEYS[a.type] ? t(TYPE_KEYS[a.type]) : a.type}</Badge>
                      <span className="font-mono text-primary">{a.assetCode}</span>
                    </div>
                    <div className="text-foreground">{a.message}</div>
                    <div className="text-muted-foreground mt-1">{t("control.due", { date: a.dueDate })}</div>
                  </div>
                  <Badge variant={a.severity === "critical" ? "destructive" : a.severity === "warning" ? "secondary" : "outline"} className="text-[10px]">{t(SEVERITY_KEYS[a.severity])}</Badge>
                </div>
              ))}
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("control.integrity_checks")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {checksError ? <AssetReadError title={t("control.integrity_unavailable")} query={checksError} /> : checksLoading ? (
              <Skeleton className="h-36" />
            ) : integrityChecks.map((c, i) => (
              <div key={i} className={`flex items-center gap-3 p-3 rounded-lg border text-xs ${c.status === "Pass" ? "bg-success/5 border-success/20" : c.status === "Fail" ? "bg-destructive/5 border-destructive/20" : "bg-warning/5 border-warning/20"}`}>
                <Badge variant={c.status === "Pass" ? "default" : c.status === "Fail" ? "destructive" : "secondary"} className="text-[10px]">{t(STATUS_KEYS[c.status])}</Badge>
                <div className="flex-1">
                  <div className="font-medium text-foreground">{c.check}</div>
                  <div className="text-muted-foreground mt-0.5">{c.details}</div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <Card className="border-border mt-4" data-testid="asset-gl-reconciliation">
        <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("control.recon_title")}</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0 space-y-2 text-xs">
          <p className="text-muted-foreground">{t("control.recon_intro")}{" "}<Link className="text-primary underline underline-offset-2" to="/journal/control">{t("control.recon_link")}</Link>.</p>
          {reconQuery.isError ? <p className="text-destructive">{t("control.recon_unavailable", { message: (reconQuery.error as Error).message })}</p> : reconQuery.isPending ? <Skeleton className="h-20" />
            : recon.length === 0 ? <p className="text-muted-foreground">{t("control.recon_none")}</p>
            : recon.map((r) => (
              <div key={r.area} data-testid={`asset-recon-${r.area}`} className={`rounded-lg border p-3 ${r.status === "pass" ? "bg-success/5 border-success/20" : "bg-warning/5 border-warning/20"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{r.label}</span>
                  <Badge variant={r.status === "pass" ? "default" : "secondary"} className="text-[10px]">{r.status === "pass" ? t("control.recon_matched") : r.status === "pending" ? t("control.recon_pending") : t("control.recon_gap")}</Badge>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-1 font-mono sm:grid-cols-3">
                  <span>{t("control.recon_register", { amount: maskAmount(perms, r.subledger) })}</span><span>{t("control.recon_ledger", { amount: maskAmount(perms, r.ledger) })}</span><span>{t("control.recon_difference", { amount: maskAmount(perms, r.difference) })}</span>
                </div>
                {r.detail && <p className="mt-1 text-muted-foreground">{r.detail}</p>}
              </div>))}
          <div data-testid="asset-depreciation-gaps" className={`rounded-lg border p-3 ${gaps.length === 0 ? "bg-success/5 border-success/20" : "bg-warning/5 border-warning/20"}`}>
            <div className="font-medium text-foreground">{t("control.gaps_title", { month: lastMonth })}</div>
            {gapsQuery.isError ? <p className="text-destructive">{t("control.gaps_unavailable", { message: (gapsQuery.error as Error).message })}</p> : gapsQuery.isPending ? <Skeleton className="mt-1 h-6" />
              : gaps.length === 0 ? <p className="text-muted-foreground">{t("control.gaps_none")}</p>
              : <p className="text-muted-foreground">{t("control.gaps_missing", { n: gaps.length, codes: gaps.slice(0, 8).map((g) => g.asset_code).join(", ") + (gaps.length > 8 ? "…" : "") })} <Link className="text-primary underline underline-offset-2" to="/assets/transactions">{t("control.gaps_link")}</Link>.</p>}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border mt-4">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2"><History className="w-4 h-4" />{t("control.audit_title")}{audit.length > auditRows.length && <span className="font-normal text-muted-foreground">{t("control.audit_shown", { shown: auditRows.length, total: audit.length })}</span>}</CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {auditQuery.isError ? <AssetReadError title={t("control.audit_unavailable")} query={auditQuery} /> : auditQuery.isLoading ? (
            <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          ) : auditRows.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center">{t("control.audit_empty")}</div>
          ) : (
            <div className="space-y-1 max-h-[320px] overflow-auto">
              {auditRows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 text-[11px] py-1.5 px-2 border-b border-border/60">
                  <span className="font-mono text-muted-foreground w-[140px] shrink-0">{formatDateTime(r.created_at, undefined, undefined, true)}</span>
                  <Badge variant="outline" className="text-[10px]">{r.action}</Badge>
                  {r.role && <Badge variant="secondary" className="text-[10px]">{r.role}</Badge>}
                  <span className="font-mono text-[10px] truncate">{r.actor_user_id?.slice(0, 8)} → {r.target_user_id?.slice(0, 8) || "—"}</span>
                  {r.details?.comment && <span className="text-muted-foreground truncate">— {r.details.comment}</span>}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
