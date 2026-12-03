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

const fmt = (n: number) => Number(n || 0).toLocaleString("fr-FR");

function useCustomerOutstanding() {
  return useQuery({
    queryKey: ["customer-outstanding"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>("/api/v1/sales/ar-invoices-summary?excludeCancelled=true"), error: null } : await supabase
        .from("ar_invoices")
        .select("customer_id, total, amount_paid, status")
        .neq("status", "cancelled");
      if (error) throw error;
      const map = new Map<string, number>();
      (data ?? []).forEach((inv) => {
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
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const catalogue = useSellableCatalogue();
  const { data: items = [] } = catalogue;
  const { data: terms = [], isLoading: lt } = useARPaymentTerms();

  return (
    <PageShell>
      <Breadcrumb
        items={[
          { label: "Finance" },
          { label: "Ventes", href: "/sales" },
          { label: "Données de base" },
        ]}
      />
      <GuidanceBanner
        title="Données de base des ventes"
        description="Clients, catalogue vendable et conditions de paiement — données live."
      />

      <PageHeader title="Données de base des ventes" />

      <Tabs defaultValue="customers">
        <TabsList className="mb-4">
          <TabsTrigger value="customers" className="gap-1.5">
            <Users className="w-3.5 h-3.5" />
            Clients ({customers.length})
          </TabsTrigger>
          <TabsTrigger value="catalog" className="gap-1.5">
            <Package className="w-3.5 h-3.5" />
            Catalogue ({items.length})
          </TabsTrigger>
          <TabsTrigger value="terms" className="gap-1.5">
            <DollarSign className="w-3.5 h-3.5" />
            Conditions de paiement ({terms.length})
          </TabsTrigger>
        </TabsList>

        {/* CUSTOMERS — credit limit live */}
        <TabsContent value="customers">
          <div className="flex justify-end mb-2"><Link to="/customers" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-customers">Gérer les fiches clients (créer, modifier, désactiver) →</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {lc ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : customers.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  Aucun client enregistré
                </div>
              ) : (
                <Table aria-label="Clients">
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Client
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Email
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        Limite crédit
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        Encours
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        % utilisé
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Statut
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customers.map((c) => {
                      const limit = Number(c.credit_limit || 0);
                      const used = outstanding?.get(c.id) ?? 0;
                      const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
                      const risk =
                        limit === 0
                          ? { label: "—", cls: "bg-muted text-muted-foreground" }
                          : pct >= 90
                          ? {
                              label: "Critique",
                              cls: "bg-destructive/15 text-destructive border-destructive/20",
                            }
                          : pct >= 70
                          ? {
                              label: "Surveiller",
                              cls: "bg-warning/15 text-warning border-warning/20",
                            }
                          : {
                              label: "OK",
                              cls: "bg-success/15 text-success border-success/20",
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
                            {limit > 0 ? `${pct}%` : "—"}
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
          <div className="flex justify-end mb-2"><Link to="/inventory/master-data" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-catalog">Gérer les articles et prix dans Stocks → Données de base →</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {!catalogue.isSuccess ? (
                <CatalogueReadState pending={catalogue.isPending} error={catalogue.error} onRetry={() => void catalogue.refetch()} />
              ) : items.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  Aucun article actif — créez-les dans Inventory
                </div>
              ) : (
                <Table aria-label="Catalogue vendable" mobileColumns={["code", "name", "category", "salePrice", "unit"].map((label, index) => ({ label: t(label), ...(index === 0 ? { kind: "primary" as const } : {}) }))}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Code
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Article
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Catégorie
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        Prix vente
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Unité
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
                            : Number(it.selling_price) ? `${it.selling_price_exact ?? it.selling_price} · ${t("unconfirmed")}` : t("unconfirmed")}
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
          <div className="flex justify-end mb-2"><Link to="/receivables/settings" className="inline-flex min-h-11 items-center text-xs text-primary hover:underline sm:min-h-0" data-testid="manage-terms">Gérer les conditions de paiement dans Comptes clients → Paramètres →</Link></div>
          <Card className="border-border">
            <CardContent className="p-0">
              {lt ? (
                <div className="flex items-center justify-center py-12">
                  <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                </div>
              ) : terms.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted-foreground">
                  Aucune condition de paiement configurée
                </div>
              ) : (
                <Table aria-label="Conditions de paiement">
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Code
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Libellé
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        Jours
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground text-right">
                        Escompte %
                      </TableHead>
                      <TableHead className="text-[11px] font-medium text-muted-foreground">
                        Actif
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {terms.map((t) => (
                      <TableRow key={t.id} className="text-xs">
                        <TableCell className="font-mono text-primary">{t.code}</TableCell>
                        <TableCell className="font-medium">{t.label}</TableCell>
                        <TableCell className="text-right font-mono">{t.days}</TableCell>
                        <TableCell className="text-right font-mono">
                          {t.discount_percent ?? 0}%
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${
                              t.is_active
                                ? "bg-success/15 text-success border-success/20"
                                : "bg-muted text-muted-foreground"
                            }`}
                          >
                            {t.is_active ? "Actif" : "Inactif"}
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
