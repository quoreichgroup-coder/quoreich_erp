import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { PageHeader } from "@/components/PageHeader";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ShoppingCart, FileText, Users, Clock, Download, Plus, AlertTriangle, CheckCircle, XCircle, Package, Truck, BarChart3, Loader2 } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from "recharts";
import { cn } from "@/lib/utils";
import {
  useRequisitions,
  usePurchaseOrders,
  useGoodsReceipts,
  useApprovalQueue,
} from "@/hooks/use-procurement-data";
import { useSuppliers } from "@/hooks/use-ap-data";
import { useAuth } from "@/contexts/AuthContext";
import { actionsColumn, numberColumn, statusColumn } from "@/components/procurement/PurchaseLists";
import { amount, day, LedgerList, text } from "@/components/ledger-grid";
import { countsAsPurchase, purchaseStatus } from "@/lib/purchase-status";
import { Link, useNavigate } from "react-router-dom";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { apiGet, isApiEnabled } from "@/api/client";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });
const PIE_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))", "hsl(var(--muted-foreground))"];



export default function Procurement() {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: requisitions, isLoading: loadingPR } = useRequisitions();
  const { data: purchaseOrders, isLoading: loadingPO } = usePurchaseOrders();
  const { data: goodsReceipts, isLoading: loadingGR } = useGoodsReceipts();
  const { data: suppliers } = useSuppliers();
  // Cycle de vie (V39) : soumission, approbation par niveau, rejet, annulation ; la modification
  // d'une pièce se fait dans l'écran des transactions, qui porte le formulaire complet.
  const { data: approvals = [] } = useApprovalQueue(undefined, "all");
  const { data: thresholds } = useQuery({
    queryKey: ["approval-thresholds", "procurement-dashboard"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/procurement/thresholds");
      const { data, error } = await (supabase as any).from("procurement_approval_thresholds").select("id, doc_type, level, max_amount, approver, sla_hours")
        .order("doc_type").order("max_amount", { ascending: true, nullsFirst: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const open = (kind: "pr" | "po", id: string) => navigate(`/procurement/transactions?tab=${kind === "pr" ? "requisitions" : "po"}&${kind}=${id}`);
  const base = useBaseCurrency();


  const prs = requisitions || [];
  const pos = purchaseOrders || [];
  const grs = goodsReceipts || [];
  const supps = suppliers || [];

  const totalPRValue = prs.filter((p: any) => countsAsPurchase(p.status)).reduce((s: number, p: any) => s + p.estimated_total, 0);
  // Un brouillon, une pièce rejetée ou annulée n'est pas un achat : il ne compte ni dans la valeur ni dans les graphiques.
  const committed = pos.filter((p: any) => countsAsPurchase(p.status));
  const totalPOValue = committed.reduce((s: number, p: any) => s + p.total, 0);
  const draftPRs = prs.filter((r: any) => r.status === "draft").length;
  const draftPOs = pos.filter((p: any) => p.status === "draft").length;
  const awaitingApproval = [...prs, ...pos].filter((d: any) => d.status === "pending_approval").length;
  const completedGRs = grs.filter((g: any) => g.status === "completed").length;

  // Spend by supplier for charts
  const spendBySupplier = committed.reduce((acc: Record<string, number>, po: any) => {
    const name = (po.supplier as any)?.name || t("dashboard.unknown");
    acc[name] = (acc[name] || 0) + po.total;
    return acc;
  }, {});
  // Cinq fournisseurs puis « Autres » pour les parts, huit pour le classement : au-delà, les noms se recouvrent.
  const spendRanking = Object.entries(spendBySupplier).map(([name, amount]) => ({ name, amount: Number(amount) })).sort((a, b) => b.amount - a.amount);
  const others = spendRanking.slice(5).reduce((sum, x) => sum + x.amount, 0);
  const spendPieData = others > 0 ? [...spendRanking.slice(0, 5), { name: t("dashboard.other_suppliers"), amount: others }] : spendRanking.slice(0, 5);

  const isLoading = loadingPR || loadingPO || loadingGR;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.finance") }, { label: t("shared.procurement"), href: "/procurement" }]} />
      <GuidanceBanner title={t("shared.procurement")} description={t("dashboard.purchase_requisitions_po_tracking_multi")} />

      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <PageHeader title={t("shared.procurement")} />
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" className="gap-1.5" onClick={() => navigate("/procurement/transactions")}><Plus className="w-3.5 h-3.5" />{t("shared.new_requisition")}</Button>
          <ExportMenu size="sm" variant="outline" className="gap-1.5" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
            (purchaseOrders ?? []).map((p: any) => ({ numero: p.po_number, fournisseur: p.supplier?.name ?? "", date: p.order_date, total: p.total, statut: purchaseStatus(p.status) })),
            [{ key: "numero", header: t("shared.order_no") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.date") }, { key: "total", header: t("shared.total") }, { key: "statut", header: t("shared.status") }], "commandes")}><Download className="w-3.5 h-3.5" />{t("shared.export")}</ExportMenu>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><ShoppingCart className="w-3.5 h-3.5" />{t("shared.purchase_requisitions")}</div>
          <div className="text-xl font-bold text-foreground">{prs.length}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{t("dashboard.draft", { count: draftPRs })}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><FileText className="w-3.5 h-3.5" />{t("dashboard.requisition_value")}</div>
          <div className="text-xl font-bold text-foreground">{fmt(totalPRValue)}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{base}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Package className="w-3.5 h-3.5" />{t("shared.purchase_orders")}</div>
          <div className="text-xl font-bold text-foreground">{pos.length}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{fmt(totalPOValue)} {base}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Truck className="w-3.5 h-3.5" />{t("shared.receipts")}</div>
          <div className="text-xl font-bold text-foreground">{grs.length}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{t("dashboard.completed", { count: completedGRs })}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Users className="w-3.5 h-3.5" />{t("shared.suppliers")}</div>
          <div className="text-xl font-bold text-foreground">{supps.length}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{t("dashboard.active")}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />{t("shared.pending_approval")}</div>
          <div className={cn("text-xl font-bold", awaitingApproval > 0 ? "text-warning" : "text-foreground")}>{awaitingApproval}</div>
          <div className="text-[11px] text-muted-foreground mt-1">{t("dashboard.across_pr_po")}</div>
        </CardContent></Card>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : (
        <Tabs defaultValue="requisitions">
          <TabsList className="mb-4">
            <TabsTrigger value="requisitions" className="gap-1.5"><ShoppingCart className="w-3.5 h-3.5" />{t("shared.purchase_requisitions_2", { count: prs.length })}</TabsTrigger>
            <TabsTrigger value="po" className="gap-1.5"><Package className="w-3.5 h-3.5" />{t("shared.purchase_orders_2", { count: pos.length })}</TabsTrigger>
            <TabsTrigger value="workflow" className="gap-1.5"><CheckCircle className="w-3.5 h-3.5" />{t("shared.approval_workflow")}</TabsTrigger>
            <TabsTrigger value="reporting" className="gap-1.5"><BarChart3 className="w-3.5 h-3.5" />{t("shared.reports")}</TabsTrigger>
          </TabsList>

          <TabsContent value="requisitions">
            <Card className="border-border"><CardContent className="p-0">
              <LedgerList<any> id="procurement-dashboard-pr" rows={prs} rowKey={(r) => r.id} label={t("dashboard.recent_purchase_requisitions")} empty={t("shared.no_purchase_requisitions")} onRow={(r) => open("pr", r.id)}
                columns={[
                  numberColumn(t("transactions.requisition_no"), (r) => r.pr_number, (r) => open("pr", r.id)),
                  text("subject", t("shared.subject"), (r) => r.description, { wide: true, cellClassName: "font-medium break-words" }),
                  amount("total", t("transactions.estimated_total"), (r) => r.estimated_total),
                  statusColumn(t("shared.status")),
                  day("date", t("shared.date"), (r) => r.request_date),
                  actionsColumn(t("shared.actions"), (r) => <ProcurementLifecycleActions docType="PR" doc={r} approvals={approvals} onEdit={() => open("pr", r.id)} />),
                ]} />
            </CardContent></Card>
          </TabsContent>

          <TabsContent value="po">
            <Card className="border-border"><CardContent className="p-0">
              <LedgerList<any> id="procurement-dashboard-po" rows={pos} rowKey={(p) => p.id} label={t("dashboard.recent_purchase_orders")} empty={t("dashboard.no_purchase_orders")} onRow={(p) => open("po", p.id)}
                columns={[
                  numberColumn(t("shared.order_no"), (p) => p.po_number, (p) => open("po", p.id)),
                  text("supplier", t("shared.supplier"), (p) => p.supplier?.name, { wide: true, cellClassName: "font-medium break-words" }),
                  amount("total", t("shared.total"), (p) => p.total),
                  statusColumn(t("shared.status")),
                  day("date", t("shared.date"), (p) => p.order_date),
                  actionsColumn(t("shared.actions"), (p) => <ProcurementLifecycleActions docType="PO" doc={p} approvals={approvals} onEdit={() => open("po", p.id)} />),
                ]} />
            </CardContent></Card>
          </TabsContent>

          {/* Approval Workflow */}
          <TabsContent value="workflow">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.approval_levels")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0 space-y-3">
                  {/* Niveaux réellement paramétrés (Paramètres → Niveaux d'approbation), par plafond croissant. */}
                  {(thresholds ?? []).length === 0 && <p className="text-xs text-muted-foreground">{t("shared.no_threshold_set_up_every")}</p>}
                  {(thresholds ?? []).map((w: any) => (
                    <div key={w.id} className="flex items-center gap-4 p-3 rounded-lg border border-border bg-muted/20" data-testid="workflow-level">
                      <div className="w-12 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold text-[11px]">{w.doc_type === "PR" ? t("shared.pr") : t("shared.po")}</div>
                      <div className="flex-1">
                        <div className="text-sm font-medium text-foreground">{w.level}</div>
                        <div className="text-xs text-muted-foreground">{w.approver} · {w.max_amount == null ? t("shared.no_ceiling") : t("shared.up_to", { max_amount: fmt(Number(w.max_amount)), base })}</div>
                      </div>
                      <div className="text-xs font-medium text-foreground">{t("shared.target_time_h", { sla_hours: w.sla_hours })}</div>
                    </div>
                  ))}
                  <Link to="/procurement/settings" className="inline-flex min-h-11 items-center text-xs text-primary underline md:min-h-0">{t("shared.edit_levels_settings")}</Link>
                </CardContent>
              </Card>

              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.pending_requisitions")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0 space-y-2">
                  {prs.filter((r: any) => r.status === "pending_approval").map((r: any) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg border border-border">
                      <div className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                        <div className="text-xs font-medium">{r.description}</div>
                        <div className="text-[10px] text-muted-foreground">{r.pr_number}</div>
                      </div>
                      <div className="text-xs font-mono font-medium">{fmt(r.estimated_total)} {base}</div>
                      <div className="flex flex-wrap gap-1">
                        <ProcurementLifecycleActions docType="PR" doc={r} approvals={approvals} onEdit={() => open("pr", r.id)} />
                      </div>
                    </div>
                  ))}
                  {prs.filter((r: any) => r.status === "pending_approval").length === 0 && (
                    <div className="text-center text-muted-foreground text-xs py-6">{t("dashboard.no_pending_requisitions")}</div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* Reporting */}
          <TabsContent value="reporting">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.spend_by_supplier")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  {spendPieData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={280}>
                      <PieChart>
                        <Pie data={spendPieData} dataKey="amount" nameKey="name" cx="50%" cy="50%" outerRadius={90}
                          isAnimationActive={false}>
                          {spendPieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                        </Pie>
                        <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="text-center text-muted-foreground text-xs py-16">{t("dashboard.no_data_yet")}</div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.top_suppliers_po_value")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  {spendPieData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={280}>
                      <BarChart data={spendRanking.slice(0, 8)} layout="vertical">
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v: number) => formatNumber(v, { notation: "compact", maximumFractionDigits: 1 })} stroke="hsl(var(--muted-foreground))" />
                        <YAxis dataKey="name" type="category" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={130} tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)} />
                        <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                        <Bar dataKey="amount" name={t("dashboard.po_value")} fill="hsl(var(--chart-2))" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="text-center text-muted-foreground text-xs py-16">{t("dashboard.no_data_yet")}</div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      )}

    </PageShell>
  );
}
