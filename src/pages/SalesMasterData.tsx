import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Link } from "react-router-dom";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableHead,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
 } from "@/components/ui/table";
import { DollarSign, Users, Package, Loader2 } from "lucide-react";
import { useCustomers, useARPaymentTerms } from "@/hooks/use-ar-data";
import { useTranslation } from "react-i18next";
import { useSellableCatalogue } from "@/hooks/use-inventory-catalog";
import { CatalogueReadState } from "@/components/inventory-catalog/CatalogueControls";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { allPages } from "@/lib/all-pages";
import { formatNumber } from "@/lib/locale-format";

const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 3 });

type RiskLevel = "none" | "critical" | "watch" | "ok";
const RISK_CLASS: Record<RiskLevel, string> = {
  none: "bg-muted text-muted-foreground",
  critical: "bg-destructive/15 text-destructive border-destructive/20",
  watch: "bg-warning/15 text-warning border-warning/20",
  ok: "bg-success/15 text-success border-success/20",
};

function useCustomerOutstanding() {
  return useQuery({
    queryKey: ["customer-outstanding"],
    queryFn: async () => {
      const data = isApiEnabled() ? await apiGet<any[]>("/api/v1/sales/ar-invoices-summary?excludeCancelled=true") : await allPages<any>((from, to) => supabase
        .from("ar_invoices")
        .select("customer_id, total, amount_paid, status")
        .neq("status", "cancelled").order("id").range(from, to));
      const map = new Map<string, number>();
      data.forEach((inv) => {
        if (inv.status === "paid") return;
        const due = Number(inv.total || 0) - Number(inv.amount_paid || 0);
        map.set(inv.customer_id, (map.get(inv.customer_id) ?? 0) + due);
      });
      return map;
    },
  });
}

export default function SalesMasterData() {
  const { data: customers = [], isLoading: lc } = useCustomers();
  const { data: outstanding } = useCustomerOutstanding();
  const { t } = useTranslation("sales");
  const { t: tc } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const catalogue = useSellableCatalogue();
  const { data: items = [] } = catalogue;
  const { data: terms = [], isLoading: lt } = useARPaymentTerms();

  return (
    <PageShell>
      <Breadcrumb
        items={[
          { label: t("master.breadcrumb_finance") },
          { label: t("master.breadcrumb_sales"), href: "/sales" },
          { label: t("master.breadcrumb_master") },
        ]}
      />
      <GuidanceBanner
        title={t("master.title")}
        description={t("master.description")}
      />

      <PageHeader title={t("master.title")} />

      <Tabs defaultValue="customers">
        <TabsList className="mb-4">
          <TabsTrigger value="customers" className="gap-1.5">
            <Users className="w-3.5 h-3.5" />
            {t("master.tab_customers", { count: customers.length })}
          </TabsTrigger>
          <TabsTrigger value="catalog" className="gap-1.5">
            <Package className="w-3.5 h-3.5" />
            {t("master.tab_catalog", { count: items.length })}
          </TabsTrigger>
          <TabsTrigger value="terms" className="gap-1.5">
            <DollarSign className="w-3.5 h-3.5" />
            {t("master.tab_terms", { count: terms.length })}
          </TabsTrigger>
        </TabsList>

        {/* CUSTOMERS — credit limit live */}
        <TabsContent value="customers">
          <div className="flex justify-end mb-2"><Link to="/customers" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-customers">{t("master.manage_customers")}</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {lc ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : customers.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  {t("master.no_customers")}
                </div>
              ) : (
                <Table aria-label={t("master.customers_table")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_customer")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_email")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_credit_limit")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_outstanding")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_used_pct")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_status")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customers.map((c) => {
                      const limit = Number(c.credit_limit || 0);
                      const used = outstanding?.get(c.id) ?? 0;
                      const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
                      const level: RiskLevel = limit === 0 ? "none" : pct >= 90 ? "critical" : pct >= 70 ? "watch" : "ok";
                      const risk = {
                        label: level === "none" ? "—" : level === "critical" ? t("master.risk_critical") : level === "watch" ? t("master.risk_watch") : t("master.risk_ok"),
                        cls: RISK_CLASS[level],
                      };
                      return (
                        <TableRow key={c.id} className="text-xs">
                          <TableCell className="font-medium">{c.name}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {c.email || "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {limit > 0 ? fmt(limit) : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono">{fmt(used)}</TableCell>
                          <TableCell className="text-right font-mono">
                            {limit > 0 ? t("master.percent", { value: pct }) : "—"}
                          </TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`text-[10px] ${risk.cls}`}>
                              {risk.label}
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

        {/* CATALOG — sellable items live */}
        <TabsContent value="catalog">
          <div className="flex justify-end mb-2"><Link to="/inventory/master-data" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-catalog">{t("master.manage_catalog")}</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {!catalogue.isSuccess ? (
                <CatalogueReadState pending={catalogue.isPending} error={catalogue.error} onRetry={() => void catalogue.refetch()} />
              ) : items.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  {t("master.no_items")}
                </div>
              ) : (
                <Table aria-label={t("master.catalog_table")} mobileColumns={["code", "name", "category", "salePrice", "unit"].map((label, index) => ({ label: tc(label), ...(index === 0 ? { kind: "primary" as const } : {}) }))}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_code")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_item")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_category")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_sale_price")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_unit")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((it) => (
                      <TableRow key={it.id} className="text-xs">
                        <TableCell className="font-mono text-primary">{it.code}</TableCell>
                        <TableCell className="font-medium">{it.name}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {it.category || "—"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-mono">
                          {it.sales_price_currency && it.selling_price != null
                            ? `${it.selling_price_exact ?? it.selling_price} ${it.sales_price_currency}`
                            : Number(it.selling_price) ? `${it.selling_price_exact ?? it.selling_price} · ${tc("unconfirmed")}` : tc("unconfirmed")}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {it.unit || "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* PAYMENT TERMS — live AR terms */}
        <TabsContent value="terms">
          <div className="flex justify-end mb-2"><Link to="/receivables/settings" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-terms">{t("master.manage_terms")}</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {lt ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : terms.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  {t("master.no_terms")}
                </div>
              ) : (
                <Table aria-label={t("master.terms_table")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_code")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_label")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_days")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        {t("master.col_discount_pct")}
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        {t("master.col_active")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {terms.map((term) => (
                      <TableRow key={term.id} className="text-xs">
                        <TableCell className="font-mono text-primary">{term.code}</TableCell>
                        <TableCell className="font-medium">{term.label}</TableCell>
                        <TableCell className="text-right font-mono">{term.days}</TableCell>
                        <TableCell className="text-right font-mono">
                          {t("master.percent", { value: term.discount_percent ?? 0 })}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              term.is_active
                                ? "bg-success/15 text-success border-success/20"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {term.is_active ? t("master.active") : t("master.inactive")}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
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
