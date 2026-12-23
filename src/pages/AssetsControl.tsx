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

export default function AssetsControl() {
  const perms = useMyFixedAssetRoles();
  const assetQuery = useAssets();
  const disposalQuery = useAssetDisposals();
  const kpiQuery = useAssetKpis();
  const auditQuery = useFixedAssetRoleAudit();
  const todayIso = new Date().toISOString().slice(0, 10);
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
  const canExport = canDo(perms, "export") && !auditQuery.isError && !auditQuery.isLoading && auditRows.length > 0;

  const alerts = useMemo(() => {
    const out: { assetCode: string; type: string; message: string; severity: "critical" | "warning" | "info"; dueDate: string }[] = [];
    const today = new Date();
    assets.filter(asset => asset.status !== "disposed").forEach((a) => {
      if (canDo(perms, "view_sensitive") && Number(a.net_book_value) <= 0 && a.status === "active") {
        out.push({ assetCode: a.asset_code, type: "end_of_life", message: `${a.name} entièrement amorti — à reclasser`, severity: "warning", dueDate: today.toISOString().slice(0, 10) });
      }
      if (a.warranty_expiry) {
        const d = new Date(a.warranty_expiry);
        const days = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (days < 0) out.push({ assetCode: a.asset_code, type: "warranty", message: `Garantie expirée pour ${a.name}`, severity: "critical", dueDate: a.warranty_expiry });
        else if (days < 90) out.push({ assetCode: a.asset_code, type: "warranty", message: `Garantie expire dans ${days} jours — ${a.name}`, severity: "warning", dueDate: a.warranty_expiry });
      }
      if (a.next_maintenance) {
        const d = new Date(a.next_maintenance);
        const days = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (days < 0) out.push({ assetCode: a.asset_code, type: "maintenance", message: `Maintenance en retard — ${a.name}`, severity: "critical", dueDate: a.next_maintenance });
        else if (days < 30) out.push({ assetCode: a.asset_code, type: "maintenance", message: `Maintenance dans ${days} jours — ${a.name}`, severity: "warning", dueDate: a.next_maintenance });
      }
    });
    return out;
  }, [assets, perms]);

  const integrityChecks = useMemo(() => {
    const canViewAmounts = canDo(perms, "view_sensitive");
    const overDep = assets.filter((a) => Number(a.accumulated_depreciation) > Number(a.acquisition_cost) - Number(a.salvage_value || 0));
    const negNbv = assets.filter((a) => Number(a.net_book_value) < 0);
    const pendingDisposals = disposals.filter((d) => !d.journal_entry_id);
    return [
      { check: "VNC ≥ 0 pour les actifs", status: !canViewAmounts ? "Warning" : negNbv.length === 0 ? "Pass" : "Fail", details: !canViewAmounts ? "Montants protégés : contrôle indisponible" : negNbv.length === 0 ? `${assets.length} actifs vérifiés` : `${negNbv.length} actif(s) avec VNC négative` },
      { check: "Cumul ≤ (Coût − Résiduelle)", status: !canViewAmounts ? "Warning" : overDep.length === 0 ? "Pass" : "Fail", details: !canViewAmounts ? "Montants protégés : contrôle indisponible" : overDep.length === 0 ? "Aucun sur-amortissement" : `${overDep.length} sur-amortissement(s)` },
      { check: "Cessions avec écriture liée", status: pendingDisposals.length === 0 ? "Pass" : "Warning", details: pendingDisposals.length === 0 ? "Toutes les cessions ont une écriture" : `${pendingDisposals.length} sans écriture liée` },
      { check: "Indicateurs du registre lisibles", status: canViewAmounts && kpis && kpis.gross_value != null && kpis.accumulated != null && kpis.net_book_value != null && Math.abs((kpis.gross_value - kpis.accumulated) - kpis.net_book_value) < 1 ? "Pass" : "Warning", details: !canViewAmounts ? "Montants protégés : contrôle indisponible" : kpis?.gross_value != null && kpis.accumulated != null && kpis.net_book_value != null ? `Brut − Cumul = VNC (${maskAmount(perms, kpis.net_book_value)})` : "KPIs indisponibles" },
    ];
  }, [assets, disposals, kpis, perms]);

  const critical = alerts.filter((a) => a.severity === "critical").length;
  const warnings = alerts.filter((a) => a.severity === "warning").length;
  const passed = integrityChecks.filter((c) => c.status === "Pass").length;

  const handleExport = () => {
    if (!canExport) return;
    exportToCSV(
      auditRows.map((r) => ({
        Date: r.created_at, Acteur: r.actor_user_id, Cible: r.target_user_id || "",
        Rôle: r.role || "", Action: r.action, Commentaire: r.details?.comment || "",
      })),
      [
        { key: "Date", header: "Date" }, { key: "Acteur", header: "Acteur" },
        { key: "Cible", header: "Utilisateur cible" }, { key: "Rôle", header: "Rôle" },
        { key: "Action", header: "Action" }, { key: "Commentaire", header: "Commentaire" },
      ],
      `assets-audit-${new Date().toISOString().slice(0, 10)}`,
    );
  };

  const handleExportPDF = () => {
    if (!canExport) return;
    exportToPDF({
      filename: `assets-audit-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: "Piste d'audit RBAC — Immobilisations",
      subtitle: `${auditRows.length} évènement(s)`,
      columns: [
        { key: "Date", header: "Date", format: (r) => new Date(r.created_at).toLocaleString("fr-FR") },
        { key: "Acteur", header: "Acteur", format: (r) => String(r.actor_user_id || "").slice(0, 8) },
        { key: "Cible", header: "Cible", format: (r) => String(r.target_user_id || "").slice(0, 8) },
        { key: "Rôle", header: "Rôle", format: (r) => r.role || "" },
        { key: "Action", header: "Action", format: (r) => r.action },
        { key: "Commentaire", header: "Commentaire", format: (r) => r.details?.comment || "" },
      ],
      rows: auditRows,
    });
  };

  const exportTooltip = actionTooltip(perms, "export", "Exporter la piste d'audit");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Immobilisations", href: "/assets" }, { label: "Contrôle" }]} />
      <GuidanceBanner title="Contrôle & Validation Immobilisations" description="Alertes maintenance / garantie, contrôles d'intégrité et piste d'audit RBAC." />

      <PageHeader title="Contrôle" actions={<div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="gap-1.5"
          disabled={!canExport}
          onClick={handleExport}
          aria-label={exportTooltip} title={exportTooltip}>
          {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          Export audit CSV
        </Button>
        <Button size="sm" variant="outline" className="gap-1.5"
          disabled={!canExport}
          onClick={handleExportPDF}
          aria-label={exportTooltip} title={exportTooltip}>
          {canDo(perms, "export") ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
          Export audit PDF
        </Button>
        </div>} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />Alertes critiques</div>
          <div className="text-xl font-bold text-destructive">{alertsReady ? critical : "—"}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />Avertissements</div>
          <div className="text-xl font-bold text-warning">{alertsReady ? warnings : "—"}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><ShieldCheck className="w-3.5 h-3.5" />Contrôles intégrité</div>
          <div className="text-xl font-bold text-foreground">{checksReady ? `${passed}/${integrityChecks.length} OK` : "—"}</div>
        </CardContent></Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Alertes actives</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {assetQuery.isError ? <AssetReadError title="Alertes indisponibles" query={assetQuery} /> : assetQuery.isLoading ? Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14" />) :
              alerts.length === 0 ? (
                <div className="text-xs text-muted-foreground py-6 text-center">Aucune alerte. Tout est conforme.</div>
              ) : alerts.map((a, i) => (
                <div key={i} className={`flex items-start gap-3 p-3 rounded-lg border text-xs ${a.severity === "critical" ? "bg-destructive/5 border-destructive/20" : a.severity === "warning" ? "bg-warning/5 border-warning/20" : "bg-muted/30 border-border"}`}>
                  <FileWarning className={`w-4 h-4 mt-0.5 shrink-0 ${a.severity === "critical" ? "text-destructive" : a.severity === "warning" ? "text-warning" : "text-muted-foreground"}`} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <Badge variant="outline" className="text-[10px] capitalize">{a.type.replace(/_/g, " ")}</Badge>
                      <span className="font-mono text-primary">{a.assetCode}</span>
                    </div>
                    <div className="text-foreground">{a.message}</div>
                    <div className="text-muted-foreground mt-1">Échéance : {a.dueDate}</div>
                  </div>
                  <Badge variant={a.severity === "critical" ? "destructive" : a.severity === "warning" ? "secondary" : "outline"} className="text-[10px]">{a.severity}</Badge>
                </div>
              ))}
          </CardContent>
        </Card>

        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Contrôles d'intégrité</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {checksError ? <AssetReadError title="Contrôles d’intégrité indisponibles" query={checksError} /> : checksLoading ? (
              <Skeleton className="h-36" />
            ) : integrityChecks.map((c, i) => (
              <div key={i} className={`flex items-center gap-3 p-3 rounded-lg border text-xs ${c.status === "Pass" ? "bg-success/5 border-success/20" : c.status === "Fail" ? "bg-destructive/5 border-destructive/20" : "bg-warning/5 border-warning/20"}`}>
                <Badge variant={c.status === "Pass" ? "default" : c.status === "Fail" ? "destructive" : "secondary"} className="text-[10px]">{c.status}</Badge>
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
        <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Concordance avec le grand livre</CardTitle></CardHeader>
        <CardContent className="p-4 pt-0 space-y-2 text-xs">
          <p className="text-muted-foreground">Le registre est comparé, compte par compte, aux comptes d'immobilisations (2x) et d'amortissements (28x) des catégories. Le détail et les autres livres sont dans <Link className="text-primary underline underline-offset-2" to="/journal/control">Grand livre → Contrôle</Link>.</p>
          {reconQuery.isError ? <p className="text-destructive">Concordance indisponible : {(reconQuery.error as Error).message}</p> : reconQuery.isPending ? <Skeleton className="h-20" />
            : recon.length === 0 ? <p className="text-muted-foreground">Aucune catégorie avec comptes, ou contrôle désactivé dans les paramètres du grand livre.</p>
            : recon.map((r) => (
              <div key={r.area} data-testid={`asset-recon-${r.area}`} className={`rounded-lg border p-3 ${r.status === "pass" ? "bg-success/5 border-success/20" : "bg-warning/5 border-warning/20"}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{r.label}</span>
                  <Badge variant={r.status === "pass" ? "default" : "secondary"} className="text-[10px]">{r.status === "pass" ? "Concordant" : r.status === "pending" ? "À expliquer" : "Écart"}</Badge>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-1 font-mono sm:grid-cols-3">
                  <span>Registre : {maskAmount(perms, r.subledger)}</span><span>Grand livre : {maskAmount(perms, r.ledger)}</span><span>Écart : {maskAmount(perms, r.difference)}</span>
                </div>
                {r.detail && <p className="mt-1 text-muted-foreground">{r.detail}</p>}
              </div>))}
          <div data-testid="asset-depreciation-gaps" className={`rounded-lg border p-3 ${gaps.length === 0 ? "bg-success/5 border-success/20" : "bg-warning/5 border-warning/20"}`}>
            <div className="font-medium text-foreground">Dotations de {lastMonth}</div>
            {gapsQuery.isError ? <p className="text-destructive">Contrôle indisponible : {(gapsQuery.error as Error).message}</p> : gapsQuery.isPending ? <Skeleton className="mt-1 h-6" />
              : gaps.length === 0 ? <p className="text-muted-foreground">Toutes les immobilisations amortissables ont leur dotation du mois.</p>
              : <p className="text-muted-foreground">{gaps.length} immobilisation(s) sans dotation : {gaps.slice(0, 8).map((g) => g.asset_code).join(", ")}{gaps.length > 8 ? "…" : ""}. <Link className="text-primary underline underline-offset-2" to="/assets/transactions">Calculer les amortissements</Link>.</p>}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border mt-4">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2"><History className="w-4 h-4" />Piste d'audit RBAC (50 derniers)</CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-0">
          {auditQuery.isError ? <AssetReadError title="Piste d’audit indisponible" query={auditQuery} /> : auditQuery.isLoading ? (
            <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
          ) : auditRows.length === 0 ? (
            <div className="text-xs text-muted-foreground py-6 text-center">Aucun événement d'audit.</div>
          ) : (
            <div className="space-y-1 max-h-[320px] overflow-auto">
              {auditRows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 text-[11px] py-1.5 px-2 border-b border-border/60">
                  <span className="font-mono text-muted-foreground w-[140px] shrink-0">{new Date(r.created_at).toLocaleString("fr-FR")}</span>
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
