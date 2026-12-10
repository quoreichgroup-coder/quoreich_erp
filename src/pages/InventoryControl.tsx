import { Link } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatInventoryNumber, inventoryClosePrintSnapshot } from "@/lib/inventory-print";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertTriangle, ClipboardCheck, Lock, CheckCircle2, CalendarClock, Loader2 } from "lucide-react";
import {
  useMyInventoryRoles,
  useLowStockAlerts,
  useInventoryVariance,
  useInventoryPeriodCloses,
  useCloseInventoryPeriod,
} from "@/hooks/use-inventory-data";
import { actionTooltip, canDo } from "@/lib/inventory-roles";
import { isValidPeriod, closeMessage } from "@/lib/inventory-close";
import { toast } from "sonner";

const fmt = formatInventoryNumber;
const currentPeriod = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export default function InventoryControl() {
  const { data: tenantId } = useTenantId();
  return <InventoryControlContent key={tenantId} />;
}
function InventoryControlContent() {
  const company = useTenantInfo();
  const currency = company.data?.currency;
  const { data: access } = useMyAccess();
  const canReplenish = access?.permissions.includes("procurement.view");
  const { data: perms } = useMyInventoryRoles();
  const canClose = canDo(perms, "close");

  const lowStockQuery = useLowStockAlerts();
  const { data: lowStock = [], isLoading: lsLoading } = lowStockQuery;
  const varianceQuery = useInventoryVariance();
  const { data: variances = [], isLoading: vLoading } = varianceQuery;
  const closesQuery = useInventoryPeriodCloses();
  const { data: closes = [], isLoading: cLoading } = closesQuery;
  const closeMut = useCloseInventoryPeriod();

  const [period, setPeriod] = useState(currentPeriod());
  const alreadyClosed = useMemo(() => closes.some((c) => c.period === period), [closes, period]);
  const periodValid = isValidPeriod(period);

  const onClose = () => {
    if (!canClose) { toast.error(closeMessage("forbidden", period)); return; }
    if (!periodValid) { toast.error(closeMessage("invalid_period", period)); return; }
    if (alreadyClosed) { toast.info(closeMessage("idempotent", period)); return; }
    closeMut.mutate(period);
  };

  const status: "closed" | "running" | "pending" | "invalid" =
    !periodValid ? "invalid"
    : closeMut.isPending ? "running"
    : alreadyClosed ? "closed"
    : "pending";
  const statusBadge =
    status === "closed"  ? <Badge variant="outline" className="bg-success/15 text-success text-[10px]">Terminée</Badge> :
    status === "running" ? <Badge variant="outline" className="bg-warning/15 text-warning text-[10px] gap-1"><Loader2 className="w-2.5 h-2.5 animate-spin" />En cours</Badge> :
    status === "invalid" ? <Badge variant="destructive" className="text-[10px]">Format invalide</Badge> :
                           <Badge variant="outline" className="text-[10px]">À clôturer</Badge>;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Stocks" }, { label: "Gestion des stocks", href: "/inventory" }, { label: "Contrôle" }]} />
      <GuidanceBanner
        title="Contrôle Stock"
        description="Examinez les alertes, validez les inventaires puis clôturez le mois. La clôture fige les quantités, les coûts et la devise en fin de période ; un historique incomplet doit être régularisé avant de clôturer."
      />

      <PageHeader title="Contrôle & Clôture" />

      {/* Period close */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-primary" />Clôture mensuelle du stock
            <span className="ml-auto">{statusBadge}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          <div className="flex items-end gap-3 flex-wrap">
            <div className="space-y-1">
              <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">Période (AAAA-MM)</Label>
              <Input aria-label="Période (AAAA-MM)"
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                placeholder="2026-06"
                className="h-11 w-full text-base font-mono sm:h-9 sm:w-40 sm:text-sm"
                pattern="\d{4}-(0[1-9]|1[0-2])"
                aria-invalid={!periodValid}
              />
            </div>
            <Button
              size="sm" onClick={onClose}
              disabled={!canClose || !periodValid || closeMut.isPending || alreadyClosed || closesQuery.isError || closesQuery.isLoading}
              className="gap-1.5"
              title={
                !canClose ? closeMessage("forbidden", period) :
                !periodValid ? closeMessage("invalid_period", period) :
                alreadyClosed ? closeMessage("idempotent", period) :
                "Clôturer la période (idempotent, verrouille le module)"
              }
            >
              {!canClose && <Lock className="w-3 h-3" />}
              {alreadyClosed ? <CheckCircle2 className="w-3 h-3" /> : null}
              {closeMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              {closeMut.isPending ? "Clôture…" : alreadyClosed ? "Déjà clôturée" : "Clôturer la période"}
            </Button>
            <div className="text-[11px] text-muted-foreground flex flex-col gap-0.5">
              {!canClose && <span>{closeMessage("forbidden", period)}</span>}
              {canClose && !periodValid && <span className="text-destructive">{closeMessage("invalid_period", period)}</span>}
              {canClose && periodValid && alreadyClosed && <span>{closeMessage("idempotent", period)}</span>}
              {closeMut.isError && <span className="text-destructive">Erreur backend : {closeMut.error?.message}</span>}
            </div>
          </div>

          <div className="mt-4">
            <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Historique des clôtures</h3>
            {closesQuery.isError ? <Alert variant="destructive"><AlertDescription>Impossible de charger les clôtures.<Button variant="outline" onClick={() => void closesQuery.refetch()}>Réessayer</Button></AlertDescription></Alert> : cLoading ? (
              <div className="text-xs text-muted-foreground py-4">Chargement…</div>
            ) : closes.length === 0 ? (
              <div className="text-xs text-muted-foreground py-4">Aucune période clôturée</div>
            ) : (
              <Table mobileColumns={[{"label": "Période"}, {"label": "Clôturée le"}, {"label": "Par"}, {"label": "Statut"}, {"label": "Articles"}, {"label": "Valeur figée"}]} aria-label="Historique des clôtures de stock" className="w-full text-xs">
                <TableHeader><TableRow className="border-b border-border bg-muted/30">
                  {["Période", "Clôturée le", "Par", "Statut", "Articles", "Valeur figée"].map((h) =>
                    <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
                </TableRow></TableHeader>
                <TableBody>{closes.map((c) => (
                  <TableRow key={c.id} className="border-b border-border hover:bg-muted/20">
                    <TableCell className="px-3 py-2 font-mono font-medium">{c.period}</TableCell>
                    <TableCell className="px-3 py-2 text-muted-foreground">{new Date(c.closed_at).toLocaleString("fr-FR")}</TableCell>
                    <TableCell className="px-3 py-2 font-mono text-[10px] text-muted-foreground">{c.closed_by?.slice(0, 8) ?? "—"}</TableCell>
                    <TableCell className="px-3 py-2"><Badge variant="outline" className="bg-success/15 text-success text-[10px]">Terminée</Badge></TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono">{c.items_count}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono font-medium">{fmt(c.total_value)} {inventoryClosePrintSnapshot(c.snapshot).currency ?? "(devise non figée)"}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Low stock alerts */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-destructive" />Alertes stock bas
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {lowStockQuery.isError ? <Alert variant="destructive"><AlertDescription>Impossible de charger les alertes.<Button variant="outline" onClick={() => void lowStockQuery.refetch()}>Réessayer</Button></AlertDescription></Alert> : lsLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Chargement…</div>
          ) : lowStock.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Aucun article sous seuil</div>
          ) : (
            <Table mobileColumns={[{"label": "Code"}, {"label": "Article"}, {"label": "Disponible"}, {"label": "Seuil"}, {"label": "Écart"}, {"label": "Sévérité"}, {"label": "Action"}]} aria-label="Alertes stock bas" className="w-full text-xs">
              <TableHeader><TableRow className="border-b border-border bg-muted/30">
                {["Code", "Article", "Disponible", "Seuil", "Écart", "Sévérité", "Action"].map((h) =>
                  <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>{lowStock.map((a) => {
                const isOut = Number(a.quantity_on_hand) <= 0;
                return (
                  <TableRow key={a.item_id} className="border-b border-border hover:bg-muted/20">
                    <TableCell className="px-3 py-2 font-mono text-primary">{a.code}</TableCell>
                    <TableCell className="px-3 py-2 font-medium">{a.name}</TableCell>
                    <TableCell className={`px-3 py-2 text-right font-mono ${isOut ? "text-destructive font-medium" : ""}`}>{fmt(a.quantity_on_hand)}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono">{fmt(a.threshold)}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-destructive">{fmt(a.gap)}</TableCell>
                    <TableCell className="px-3 py-2">
                      <Badge variant={isOut ? "destructive" : "secondary"} className="text-[10px]">
                        {isOut ? "Rupture" : "Bas"}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      {canReplenish ? <Button asChild variant="outline" size="sm"><Link to="/procurement/transactions">Préparer un achat</Link></Button>
                        : <span className="text-muted-foreground">À transmettre aux achats</span>}
                    </TableCell>
                  </TableRow>
                );
              })}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Variance from real inventory counts */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-primary" />Écarts physique vs système (inventaires)
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {varianceQuery.isError || !currency ? <Alert variant="destructive"><AlertDescription>Impossible de charger les écarts ou la devise.<Button variant="outline" onClick={() => { void varianceQuery.refetch(); void company.refetch(); }}>Réessayer</Button></AlertDescription></Alert> : vLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Chargement…</div>
          ) : variances.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">Aucun inventaire enregistré</div>
          ) : (
            <Table mobileColumns={[{"label": "N°"}, {"label": "Date"}, {"label": "Entrepôt"}, {"label": "Statut"}, {"label": "Comptés"}, {"label": "Conformes"}, {"label": "Écarts"}, {"label": "Écart de valeur"}]} aria-label="Écarts physique et système des inventaires" className="w-full text-xs">
              <TableHeader><TableRow className="border-b border-border bg-muted/30">
                {["N°", "Date", "Entrepôt", "Statut", "Comptés", "Conformes", "Écarts", `Écart de valeur (${currency})`].map((h) =>
                  <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>{variances.map((v) => (
                <TableRow key={v.count_id} className="border-b border-border hover:bg-muted/20">
                  <TableCell className="px-3 py-2 font-mono text-primary">{v.count_number}</TableCell>
                  <TableCell className="px-3 py-2">{v.count_date}</TableCell>
                  <TableCell className="px-3 py-2 font-mono text-muted-foreground">{v.warehouse_code ?? "—"}</TableCell>
                  <TableCell className="px-3 py-2">
                    <Badge variant="outline" className="text-[10px]">{({ draft: "Brouillon", open: "Ouvert", in_progress: "En cours", submitted: "Soumis", validated: "Validé", completed: "Terminé", closed: "Clôturé", cancelled: "Annulé" } as Record<string, string>)[v.status] ?? v.status}</Badge>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono">{v.items_checked}</TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono text-success">{v.items_matched}</TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono text-destructive font-medium">{v.items_variance}</TableCell>
                  <TableCell className={`px-3 py-2 text-right font-mono ${Number(v.total_value_diff) < 0 ? "text-destructive" : "text-success"}`}>
                    {fmt(v.total_value_diff)}
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
