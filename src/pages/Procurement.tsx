import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { PageHeader } from "@/components/PageHeader";
import { exportToCSV } from "@/lib/csv-export";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useRef, useState } from "react";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ShoppingCart, FileText, Users, Clock, Download, Plus, AlertTriangle, CheckCircle, XCircle, Package, Truck, BarChart3, Loader2 } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts";
import { cn } from "@/lib/utils";
import {
  useRequisitions,
  usePurchaseOrders,
  useGoodsReceipts,
  useApprovalQueue,
} from "@/hooks/use-procurement-data";
import { useSuppliers } from "@/hooks/use-ap-data";
import { useAuth } from "@/contexts/AuthContext";
import { Link, useNavigate } from "react-router-dom";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { apiGet, isApiEnabled } from "@/api/client";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 3 });
const PIE_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))", "hsl(var(--muted-foreground))"];

const statusBadge = (s: string) => {
  switch (s) {
    case "approved": case "converted": case "completed": case "received": return "bg-success/15 text-success border-success/20";
    case "draft": case "pending": return "bg-muted text-muted-foreground";
    default: return "bg-warning/15 text-warning border-warning/20";
  }
};
const statusLabel: Record<string, string> = lazyValue(() => ({ draft: tr("procurement:shared.draft"), pending: tr("procurement:shared.pending"), pending_approval: tr("procurement:shared.pending_approval"), approved: tr("procurement:shared.approved"), rejected: tr("procurement:shared.rejected"), cancelled: tr("procurement:shared.cancelled"), converted: tr("procurement:shared.converted"), ordered: tr("procurement:shared.ordered"), partially_received: tr("procurement:dashboard.partially_received"), received: tr("procurement:shared.received"), completed: tr("procurement:shared.completed"), closed: tr("procurement:shared.closed_2") }));


export default function Procurement() {
  const { t } = useTranslation("procurement");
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
  const editer = () => navigate("/procurement/transactions");
  const base = useBaseCurrency();

  const [selectedPR, setSelectedPR] = useState<any | null>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);

  const prs = requisitions || [];
  const pos = purchaseOrders || [];
  const grs = goodsReceipts || [];
  const supps = suppliers || [];

  const totalPRValue = prs.reduce((s: number, p: any) => s + p.estimated_total, 0);
  const totalPOValue = pos.reduce((s: number, p: any) => s + p.total, 0);
  const draftPRs = prs.filter((r: any) => r.status === "draft").length;
  const draftPOs = pos.filter((p: any) => p.status === "draft").length;
  const awaitingApproval = [...prs, ...pos].filter((d: any) => d.status === "pending_approval").length;
  const completedGRs = grs.filter((g: any) => g.status === "completed").length;

  // Spend by supplier for charts
  const spendBySupplier = pos.reduce((acc: Record<string, number>, po: any) => {
    const name = (po.supplier as any)?.name || t("dashboard.unknown");
    acc[name] = (acc[name] || 0) + po.total;
    return acc;
  }, {});
  const spendPieData = Object.entries(spendBySupplier).map(([name, amount]) => ({ name, amount: Number(amount) }));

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
            (purchaseOrders ?? []).map((p: any) => ({ numero: p.po_number, fournisseur: p.supplier?.name ?? "", date: p.order_date, total: p.total, statut: p.status })),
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

          {/* Requisitions */}
          <TabsContent value="requisitions">
            <Card className="border-border"><CardContent className="p-0">
              <Table aria-label={t("dashboard.recent_purchase_requisitions")}><TableHeader><TableRow className="bg-muted/30">
                <TableHead className="text-xs">{t("dashboard.pr")}</TableHead>
                <TableHead className="text-xs">{t("dashboard.description")}</TableHead>
                <TableHead className="text-xs text-right">{t("dashboard.est_total")}</TableHead>
                <TableHead className="text-xs">{t("shared.status")}</TableHead>
                <TableHead className="text-xs">{t("shared.po_ref")}</TableHead>
                <TableHead className="text-xs">{t("shared.date")}</TableHead>
                <TableHead className="text-xs">{t("shared.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {prs.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">{t("shared.no_purchase_requisitions")}</TableCell></TableRow>
                ) : prs.map((pr: any) => (
                  <TableRow key={pr.id} className="text-xs cursor-pointer hover:bg-muted/20" onClick={event => { detailTrigger.current = event.currentTarget.querySelector("button"); setSelectedPR(pr); }}>
                    <TableCell className="font-mono text-primary"><Button variant="link" size="sm" className="h-auto whitespace-normal px-0 text-left" onClick={event => { event.stopPropagation(); detailTrigger.current = event.currentTarget; setSelectedPR(pr); }}>{pr.pr_number}</Button></TableCell>
                    <TableCell className="font-medium max-w-[200px] truncate">{pr.description}</TableCell>
                    <TableCell className="text-right font-mono">{fmt(pr.estimated_total)}</TableCell>
                    <TableCell><Badge className={`text-[10px] ${statusBadge(pr.status)}`} variant="outline">{statusLabel[pr.status] ?? pr.status}</Badge></TableCell>
                    <TableCell className="font-mono text-[10px]">{pr.po_id ? t("dashboard.to_po") : "—"}</TableCell>
                    <TableCell>{pr.request_date}</TableCell>
                    <TableCell>
                      <span onClick={(e) => e.stopPropagation()}>
                        <ProcurementLifecycleActions docType="PR" doc={pr} approvals={approvals} onEdit={editer} />
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody></Table>
            </CardContent></Card>
          </TabsContent>

          {/* Purchase Orders */}
          <TabsContent value="po">
            <Card className="border-border"><CardContent className="p-0">
              <Table aria-label={t("dashboard.recent_purchase_orders")}><TableHeader><TableRow className="bg-muted/30">
                <TableHead className="text-xs">{t("dashboard.po")}</TableHead>
                <TableHead className="text-xs">{t("shared.supplier")}</TableHead>
                <TableHead className="text-xs text-right">{t("shared.total")}</TableHead>
                <TableHead className="text-xs">{t("shared.status")}</TableHead>
                <TableHead className="text-xs">{t("shared.lines")}</TableHead>
                <TableHead className="text-xs">{t("shared.date")}</TableHead>
                <TableHead className="text-xs">{t("shared.actions")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {pos.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground py-8">{t("dashboard.no_purchase_orders")}</TableCell></TableRow>
                ) : pos.map((po: any) => (
                  <TableRow key={po.id} className="text-xs">
                    <TableCell className="font-mono text-primary">{po.po_number}</TableCell>
                    <TableCell className="font-medium">{(po.supplier as any)?.name || "—"}</TableCell>
                    <TableCell className="text-right font-mono">{fmt(po.total)}</TableCell>
                    <TableCell><Badge className={`text-[10px] ${statusBadge(po.status)}`} variant="outline">{statusLabel[po.status] ?? po.status}</Badge></TableCell>
                    <TableCell className="text-[10px]">{t("dashboard.item", { count: po.lines?.length || 0 })}</TableCell>
                    <TableCell>{po.order_date}</TableCell>
                    <TableCell>
                      <ProcurementLifecycleActions docType="PO" doc={po} approvals={approvals} onEdit={editer} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody></Table>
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
                  {prs.filter((r: any) => r.status === "draft").map((r: any) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg border border-border">
                      <div className="min-w-0 flex-1 break-words">
                        <div className="text-xs font-medium">{r.description}</div>
                        <div className="text-[10px] text-muted-foreground">{r.pr_number}</div>
                      </div>
                      <div className="text-xs font-mono font-medium">{fmt(r.estimated_total)} {base}</div>
                      <div className="flex flex-wrap gap-1">
                        <ProcurementLifecycleActions docType="PR" doc={r} approvals={approvals} onEdit={editer} />
                      </div>
                    </div>
                  ))}
                  {prs.filter((r: any) => r.status === "draft").length === 0 && (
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
                        <Pie data={spendPieData} dataKey="amount" nameKey="name" cx="50%" cy="50%" outerRadius={100}
                          label={({ name, percent }) => `${name} (${(percent * 100).toFixed(0)}%)`}
                          labelLine={{ stroke: "hsl(var(--muted-foreground))" }}>
                          {spendPieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                        </Pie>
                        <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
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
                      <BarChart data={spendPieData.sort((a, b) => b.amount - a.amount)} layout="vertical">
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                        <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                        <YAxis dataKey="name" type="category" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" width={130} />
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

      {/* Side Panel */}
      <Sheet open={!!selectedPR} onOpenChange={() => setSelectedPR(null)}>
        <SheetContent className="w-full max-w-[calc(100vw-1rem)] overflow-y-auto sm:w-[480px] sm:max-w-lg" onCloseAutoFocus={event => { event.preventDefault(); detailTrigger.current?.focus(); }}>
          {selectedPR && (
            <>
              <SheetHeader>
                <SheetTitle className="text-sm">{t("dashboard.details", { pr_number: selectedPR.pr_number })}</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-4">
                <div><div className="text-xs text-muted-foreground">{t("dashboard.description")}</div><div className="text-sm font-medium">{selectedPR.description}</div></div>
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div><span className="text-muted-foreground">{t("dashboard.status")}</span> <Badge className={`text-[10px] ${statusBadge(selectedPR.status)}`} variant="outline">{statusLabel[selectedPR.status] ?? selectedPR.status}</Badge></div>
                  <div><span className="text-muted-foreground">{t("dashboard.total")}</span> {fmt(selectedPR.estimated_total)} {base}</div>
                  <div><span className="text-muted-foreground">{t("dashboard.date")}</span> {selectedPR.request_date}</div>
                  <div><span className="text-muted-foreground">{t("dashboard.lines")}</span> {selectedPR.lines?.length || 0}</div>
                </div>
                {selectedPR.lines && selectedPR.lines.length > 0 && (
                  <div>
                    <div className="text-xs font-medium mb-2">{t("shared.lines")}</div>
                    <div className="space-y-1.5">
                      {selectedPR.lines.map((l: any) => (
                        <div key={l.id} className="flex flex-wrap justify-between gap-2 text-xs p-2 bg-muted/30 rounded">
                          <span>{l.description}</span>
                          <span className="font-mono">{l.quantity} × {fmt(l.estimated_unit_cost)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-1">
                  <ProcurementLifecycleActions docType="PR" doc={selectedPR} approvals={approvals} onEdit={editer} />
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
