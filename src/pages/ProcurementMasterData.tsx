import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SupplierCatalogPanel } from "@/components/Replenishment";

/*
 * Approvisionnement → Données de base : catalogue fournisseur réel (V54) et accès aux fiches
 * fournisseurs. Les contrats-cadres et l'évaluation des fournisseurs (anciennement des données
 * fictives sur cet écran) sont le lot A3 de l'audit (docs/audit-erp/11).
 */
export default function ProcurementMasterData() {
  const { t } = useTranslation("procurement");
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "suppliers" ? "suppliers" : "catalog";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.purchasing_and_suppliers") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("master_data.master_data") }]} />
      <GuidanceBanner title={t("master_data.supplier_catalogue")}
        description={t("master_data.which_supplier_delivers_which_item")} />
      <PageHeader className="mb-4" title={t("master_data.procurement_master_data")} />
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => { sp.set("tab", v); return sp; }, { replace: true })}>
        <TabsList className="mb-4">
          <TabsTrigger value="catalog">{t("master_data.supplier_catalogue")}</TabsTrigger>
          <TabsTrigger value="suppliers">{t("shared.suppliers")}</TabsTrigger>
        </TabsList>
        <TabsContent value="catalog"><Card className="border-border"><CardContent className="p-4"><SupplierCatalogPanel /></CardContent></Card></TabsContent>
        <TabsContent value="suppliers">
          <Card className="border-border"><CardContent className="p-4 text-xs space-y-2">
            <p>{t("master_data.supplier_records_contact_details_tax")}</p>
            <Link to="/suppliers" className="inline-flex min-h-11 items-center text-primary underline sm:min-h-0">{t("master_data.open_supplier_records")}</Link>
          </CardContent></Card>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
