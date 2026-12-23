import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Activity, Clock, History, Download, Loader2, PackageCheck } from "lucide-react";
import { SalesDeliveredNotInvoiced } from "@/components/SalesDeliveredNotInvoiced";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { useTranslation } from "react-i18next";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/locale-format";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import {
  useSalesPipeline,
  useSalesSLA,
  useSalesAudit,
  useSalesSettings,
} from "@/hooks/use-sales-data";

const salesStatusLabel: Record<string, string> = lazyValue(() => ({
  draft: tr("sales:control.status_draft"),
  sent: tr("sales:control.status_sent"),
  accepted: tr("sales:control.status_accepted"),
  expired: tr("sales:control.status_expired"),
  converted: tr("sales:control.status_converted"),
  confirmed: tr("sales:control.status_confirmed"),
  in_production: tr("sales:control.status_in_production"),
  partially_delivered: tr("sales:control.status_partially_delivered"),
  delivered: tr("sales:control.status_delivered"),
  completed: tr("sales:control.status_completed"),
  cancelled: tr("sales:control.status_cancelled"),
  pending: tr("sales:control.status_pending"),
  pending_approval: tr("sales:control.status_pending_approval"),
  approved: tr("sales:control.status_approved"),
  validated: tr("sales:control.status_validated"),
  posted: tr("sales:control.status_posted"),
  rejected: tr("sales:control.status_rejected"),
}));

const fmt = (n: number | string | null | undefined) => formatNumber(Number(n || 0), { maximumFractionDigits: 3 });

function csvDownload(filename: string, rows: (string | number | null | undefined)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function SalesControl() {
  const { t } = useTranslation("sales");
  const base = useBaseCurrency();
  const { data: pipeline = [], isLoading: lp } = useSalesPipeline();
  const { data: sla = [], isLoading: ls } = useSalesSLA();
  const { data: audit = [], isLoading: la } = useSalesAudit();
  const { data: settings } = useSalesSettings();

  const SLA_Q_HOURS = Number(settings?.sla_quote_hours ?? 48);
  const SLA_Q2SO_HOURS = Number(settings?.sla_quote_to_so_hours ?? 72);
  const SLA_SO2DN_DAYS = Number(settings?.sla_so_to_dn_days ?? 7);
  const SLA_DN2INV_DAYS = Number(settings?.sla_dn_to_invoice_days ?? 2);
  const WARN = Number(settings?.sla_warning_pct ?? 75) / 100;

  const slaColor = (actual: number | null | undefined, threshold: number) => {
    if (actual == null) return "text-muted-foreground";
    if (actual <= threshold * WARN) return "text-success";
    if (actual <= threshold) return "text-warning";
    return "text-destructive";
  };

  const stageLabel = {
    quote: t("control.stage_quote"),
    sales_order: t("control.stage_sales_order"),
    delivered: t("control.stage_delivered"),
    invoiced: t("control.stage_invoiced"),
  };

  const exportSLA = () => {
    const header = [
      t("control.col_order_number"),
      t("control.col_order_date"),
      t("control.col_quote_to_order"),
      t("control.col_order_to_delivery"),
      t("control.col_delivery_to_invoice"),
      t("control.col_status"),
    ];
    const rows: (string | number | null | undefined)[][] = [
      header,
      ...sla.map((s) => [
        (s as { so_number: string | null }).so_number,
        (s as { order_date: string | null }).order_date,
        (s as { quote_to_so_hours: number | null }).quote_to_so_hours,
        (s as { so_to_dn_days: number | null }).so_to_dn_days,
        (s as { dn_to_invoice_days: number | null }).dn_to_invoice_days,
        (s as { status: string | null }).status,
      ]),
      [],
      [
        t("control.csv_thresholds", {
          quote: SLA_Q_HOURS, quote_to_order: SLA_Q2SO_HOURS, order_to_delivery: SLA_SO2DN_DAYS, delivery_to_invoice: SLA_DN2INV_DAYS,
        }),
      ],
    ];
    csvDownload(`sales_sla_${new Date().toISOString().slice(0, 10)}.csv`, rows);
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("control.bc_finance") }, { label: t("control.bc_sales"), href: "/sales" }, { label: t("control.bc_control") }]} />
      <GuidanceBanner
        title={t("control.title")}
        description={t("control.guidance")}
      />

      <PageHeader title={t("control.title")} />

      <Tabs defaultValue="pipeline">
        <TabsList className="mb-3">
          <TabsTrigger value="pipeline" className="gap-1.5">
            <Activity className="w-3.5 h-3.5" />
            {t("control.tab_pipeline")}
          </TabsTrigger>
          <TabsTrigger value="sla" className="gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            {t("control.tab_sla")}
          </TabsTrigger>
          <TabsTrigger value="uninvoiced" className="gap-1.5">
            <PackageCheck className="w-3.5 h-3.5" />
            {t("uninvoiced.tab")}
          </TabsTrigger>
          <TabsTrigger value="audit" className="gap-1.5">
            <History className="w-3.5 h-3.5" />
            {t("control.tab_audit")}
          </TabsTrigger>
        </TabsList>

        {/* PIPELINE */}
        <TabsContent value="pipeline">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {lp ? (
              <div className="col-span-full flex items-center justify-center py-12">
                <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              </div>
            ) : (
              (["quote", "sales_order", "delivered", "invoiced"] as const).map((stage) => {
                const row = pipeline.find(
                  (p) => (p as { stage: string }).stage === stage
                ) as { docs?: number; amount?: number } | undefined;
                return (
                  <Card key={stage} className="border-border">
                    <CardContent className="p-3.5">
                      <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        {stageLabel[stage]}
                      </div>
                      <div className="text-2xl font-semibold tabular-nums mt-1">{fmt(row?.docs)}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">
                        {formatMoney(Number(row?.amount || 0), base)}
                      </div>
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </TabsContent>

        {/* SLA */}
        <TabsContent value="sla">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2 flex flex-row items-start justify-between">
              <div>
                <CardTitle className="text-sm">{t("control.sla_title")}</CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  {t("control.sla_thresholds", {
                    quote_to_order: SLA_Q2SO_HOURS, order_to_delivery: SLA_SO2DN_DAYS, delivery_to_invoice: SLA_DN2INV_DAYS,
                  })}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <Button asChild size="sm" variant="ghost" className="h-7 text-[11px]">
                  <a href="/sales/settings">{t("control.configure_sla")}</a>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={exportSLA}
                  disabled={!sla || sla.length === 0}
                >
                  <Download className="w-3 h-3 mr-1" />
                  {t("control.export_csv")}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {ls ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : sla.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  {t("control.sla_empty")}
                </div>
              ) : (
                <Table aria-label={t("control.sla_table_label")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30 text-[11px]">
                      <TableHead>{t("control.col_order_number")}</TableHead>
                      <TableHead>{t("control.col_order_date")}</TableHead>
                      <TableHead className="text-right">{t("control.col_quote_to_order")}</TableHead>
                      <TableHead className="text-right">{t("control.col_order_to_delivery")}</TableHead>
                      <TableHead className="text-right">{t("control.col_delivery_to_invoice")}</TableHead>
                      <TableHead>{t("control.col_status")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {sla.map((s, i) => {
                      const row = s as {
                        so_id: string;
                        so_number: string | null;
                        order_date: string | null;
                        quote_to_so_hours: number | null;
                        so_to_dn_days: number | null;
                        dn_to_invoice_days: number | null;
                        status: string | null;
                      };
                      return (
                        <TableRow key={row.so_id || i} className="text-xs">
                          <TableCell className="font-mono text-primary">
                            {row.so_number}
                          </TableCell>
                          <TableCell>{row.order_date ? formatDate(row.order_date) : ""}</TableCell>
                          <TableCell
                            className={`text-right font-mono ${slaColor(
                              row.quote_to_so_hours,
                              SLA_Q2SO_HOURS
                            )}`}
                          >
                            {row.quote_to_so_hours == null
                              ? "—"
                              : formatNumber(Number(row.quote_to_so_hours), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                          </TableCell>
                          <TableCell
                            className={`text-right font-mono ${slaColor(
                              row.so_to_dn_days,
                              SLA_SO2DN_DAYS
                            )}`}
                          >
                            {row.so_to_dn_days ?? "—"}
                          </TableCell>
                          <TableCell
                            className={`text-right font-mono ${slaColor(
                              row.dn_to_invoice_days,
                              SLA_DN2INV_DAYS
                            )}`}
                          >
                            {row.dn_to_invoice_days ?? "—"}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">
                              {salesStatusLabel[row.status] ?? row.status}
                            </Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* AUDIT */}
        <TabsContent value="uninvoiced"><SalesDeliveredNotInvoiced /></TabsContent>

        <TabsContent value="audit">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">{t("control.audit_title")}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {la ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : audit.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  {t("control.audit_empty")}
                </div>
              ) : (
                <Table aria-label={t("control.audit_table_label")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30 text-[11px]">
                      <TableHead>{t("control.col_date")}</TableHead>
                      <TableHead>{t("control.col_event")}</TableHead>
                      <TableHead>{t("control.col_action")}</TableHead>
                      <TableHead>{t("control.col_detail")}</TableHead>
                      <TableHead>{t("control.col_target")}</TableHead>
                      <TableHead>{t("control.col_comment")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {audit.map((a, i) => {
                      const row = a as {
                        created_at: string;
                        event_type: string;
                        action: string;
                        detail: string;
                        target: string;
                        comment: string | null;
                      };
                      return (
                        <TableRow key={i} className="text-xs">
                          <TableCell className="font-mono text-muted-foreground">
                            {formatDateTime(row.created_at, undefined, undefined, true)}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px]">
                              {row.event_type}
                            </Badge>
                          </TableCell>
                          <TableCell className="font-medium">{row.action}</TableCell>
                          <TableCell className="font-mono">{row.detail}</TableCell>
                          <TableCell className="font-mono text-muted-foreground">
                            {row.target?.slice(0, 8)}
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {row.comment || "—"}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
