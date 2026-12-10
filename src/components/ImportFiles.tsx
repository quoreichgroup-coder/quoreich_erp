import { importSteps, nextImportAction } from "@/lib/import-steps";
import { suggestTec, TEC, type TecShare } from "@/lib/customs-tec";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useMemo, useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Attachments } from "@/components/Attachments";
import { DocumentPrintButtons, documentFileName } from "@/components/DocumentDetail";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPatch, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { cn } from "@/lib/utils";
import { ShipmentTracking, TrackingBadge, useTrackingStatus } from "@/components/ShipmentTracking";
import { ImportFileProcess } from "@/components/ImportProcess";

/*
 * Dossiers d'importation (V129, lot I2) : commandes rattachées, lignes reçues, frais d'approche (factures du transitaire,
 * du transporteur, de l'assureur, de la douane), estimation des droits UEMOA, répartition dans le coût du stock (part en
 * stock : coût moyen relevé, 311 / 6031 en inventaire permanent ; part consommée : en charges). Droit procurement.import.
 */
const db = supabase as any;
const P = "/api/v1/procurement";
const fmt = (n: number) => Number(n || 0).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const STATUS: Record<string, string> = { open: "Ouvert", in_transit: "En transit", arrived: "Arrivé", cleared: "Dédouané", allocated: "Frais répartis", closed: "Clos" };
const TRANSPORT: Record<string, string> = { sea: "Maritime", air: "Aérien", road: "Routier", rail: "Ferroviaire", multimodal: "Multimodal" };
const BASIS: Record<string, string> = { value: "Valeur", quantity: "Quantité", weight: "Poids", volume: "Volume" };

async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

function useImportData<T>(key: unknown[], api: string | null, cloud: () => PromiseLike<{ data: T; error: unknown }>, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [...key, tenantId],
    enabled: Boolean(tenantId) && enabled,
    retry: false,
    queryFn: async (): Promise<T> => (isApiEnabled() && api ? apiGet<T>(api) : check<T>(cloud())),
  });
}

function useImportMutation<I>(run: (i: I) => Promise<unknown>, success: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const k of [...INVENTORY_QUERY_KEYS, "import-files", "import-file-costs", "import-file-lines", "import-file-allocations", "items", "journal-entries", "tracking-status", "shipment-timeline", "import-cost-report", "cost-comparison", "import-transfers", "consolidation-stock", "import-tec-suggestion"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(success);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function ImportFiles({ suppliers, purchaseOrders }: { suppliers: any[]; purchaseOrders: any[] }) {
  const access = useMyAccess();
  const canEdit = access.data?.permissions.includes("procurement.import") ?? false;
  const files = useImportData<any[]>(["import-files"], `${P}/import-files`,
    () => db.from("import_files").select("*, supplier:suppliers!import_files_supplier_id_fkey(name), orders:import_file_orders(po_id)").order("created_at", { ascending: false }));
  const [selected, setSelected] = useState<string | null>(null);
  // V188 : le dossier naît de la commande import (approbation) ; la saisie libre reste possible mais repliée,
  // préremplie depuis la fiche fournisseur et le pays de la société (plus de « BF » codé en dur).
  const { data: tenantId } = useTenantId();
  const importSettings = useQuery({ queryKey: ["import-settings", tenantId], enabled: Boolean(tenantId),
    queryFn: async (): Promise<any> => isApiEnabled() ? apiGet<any>(`${P}/import-settings`)
      : (await check<any[]>(db.from("import_settings").select("*").limit(1)))[0] ?? null });
  const homeCountry: string = importSettings.data?.home_country ?? "";
  const [manual, setManual] = useState(false);
  const [form, setForm] = useState({ supplier_id: "", forwarder_id: "", incoterm: "", transport_mode: "", bill_of_lading: "", destination_country: "", tec_category: "", eta: "" });
  const pickSupplier = (id: string) => {
    const sup = suppliers.find((x) => x.id === id);
    setForm((f) => ({ ...f, supplier_id: id, forwarder_id: sup?.default_forwarder_id ?? f.forwarder_id,
      transport_mode: sup?.default_transport_mode ?? f.transport_mode, incoterm: sup?.default_incoterm ?? f.incoterm }));
  };
  const create = useImportMutation(async () => {
    const body = { ...form, forwarder_id: form.forwarder_id || null, incoterm: form.incoterm || null, transport_mode: form.transport_mode || null,
      destination_country: (form.destination_country || homeCountry) || null,
      tec_category: form.tec_category === "" ? null : Number(form.tec_category), eta: form.eta || null, bill_of_lading: form.bill_of_lading || null };
    // Le dossier créé s'ouvre aussitôt (pas de recherche dans la liste).
    const created: any = isApiEnabled() ? await apiPost(`${P}/import-files`, body)
      : await check(db.from("import_files").insert({ ...body, tenant_id: (await db.from("profiles").select("tenant_id").limit(1).single()).data?.tenant_id }).select("id"));
    const newId = Array.isArray(created) ? created[0]?.id : created?.id;
    if (newId) setSelected(newId);
    return created;
  }, "Dossier d'importation ouvert");
  const list = (files.data ?? []).map((f: any) => ({ ...f, supplier_name: f.supplier_name ?? f.supplier?.name, po_ids: f.po_ids ?? (f.orders ?? []).map((o: any) => o.po_id) }));
  const tracking = useTrackingStatus();
  const trackingById = new Map((tracking.data ?? []).map((t: any) => [t.import_file_id, t]));
  // Dossier ouvert depuis une commande (V131) : fournisseur, Incoterm, date prévue et commande repris, sans ressaisie.
  const linked = new Set(list.flatMap((f) => f.po_ids));
  const openable = purchaseOrders.filter((p) => !linked.has(p.id) && ["approved", "ordered", "partially_received", "received"].includes(p.status))
    .sort((a, b) => Number(b.supply_type === "import") - Number(a.supply_type === "import"));
  const fromPo = useImportMutation(async (poId: string) => isApiEnabled() ? apiPost(`${P}/purchase-orders/${poId}/import-file`, {})
    : check(db.rpc("create_import_file_from_po", { _po: poId })), "Dossier d'importation ouvert depuis la commande");
  const current = list.find((f) => f.id === selected) ?? null;

  return (
    <div className="space-y-3" data-testid="import-files">
      {canEdit && (
        <div className="bg-card border border-border rounded-lg p-3 grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3" data-testid="import-file-form">
          <p className="basis-full text-muted-foreground text-[11px]">Une commande « Import » approuvée ouvre son dossier automatiquement (Paramètres → Achats internationaux). Le fournisseur, le transitaire, le transport, l'Incoterm et l'arrivée prévue viennent de la commande et de la fiche fournisseur.</p>
          {openable.length > 0 && <div className="min-w-0 max-w-full space-y-1 "><Label className="text-xs" htmlFor="imp-from-po">Ouvrir le dossier d'une commande (déjà rempli)</Label>
            <select id="imp-from-po" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value="" disabled={fromPo.isPending}
              onChange={(e) => e.target.value && fromPo.mutate(e.target.value)}>
              <option value="">— Commande —</option>{openable.map((p) => <option key={p.id} value={p.id}>{p.po_number} · {p.supplier?.name ?? ""}</option>)}</select></div>}
          <Button type="button" size="sm" variant="outline" className="h-11 text-sm sm:h-8 sm:text-xs" aria-expanded={manual} aria-controls="import-file-manual" onClick={() => setManual((m) => !m)}>{manual ? "Masquer le dossier sans commande" : "Dossier sans commande"}</Button>
          {manual && <div id="import-file-manual" className="basis-full grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-supplier">Fournisseur *</Label>
            <select id="imp-supplier" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.supplier_id} onChange={(e) => pickSupplier(e.target.value)}>
              <option value="">— Sélectionner —</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-forwarder">Transitaire</Label>
            <select id="imp-forwarder" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.forwarder_id} onChange={(e) => setForm((f) => ({ ...f, forwarder_id: e.target.value }))}>
              <option value="">—</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-incoterm">Incoterm</Label>
            <Input id="imp-incoterm" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-20 uppercase" value={form.incoterm} onChange={(e) => setForm((f) => ({ ...f, incoterm: e.target.value.toUpperCase() }))} /></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-transport">Transport</Label>
            <select id="imp-transport" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.transport_mode} onChange={(e) => setForm((f) => ({ ...f, transport_mode: e.target.value }))}>
              <option value="">—</option>{Object.entries(TRANSPORT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-bl">Connaissement / LTA</Label>
            <Input id="imp-bl" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-36" value={form.bill_of_lading} onChange={(e) => setForm((f) => ({ ...f, bill_of_lading: e.target.value }))} /></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-country">Pays de dédouanement</Label>
            <select id="imp-country" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.destination_country} onChange={(e) => setForm((f) => ({ ...f, destination_country: e.target.value }))}>
              <option value="">{homeCountry ? `Pays de la société (${homeCountry})` : "—"}</option><option value="BF">Burkina Faso</option><option value="CI">Côte d'Ivoire</option></select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-tec">Catégorie TEC</Label>
            <select id="imp-tec" className="min-w-0 max-w-full h-11 px-2 rounded-md border border-input bg-background text-base w-full sm:h-8 sm:text-xs sm:w-auto sm:max-w-[16rem]" value={form.tec_category} onChange={(e) => setForm((f) => ({ ...f, tec_category: e.target.value }))}>
              <option value="">— À préciser —</option>{TEC.map((t) => <option key={t} value={t}>{t} %</option>)}</select></div>
          <div className="min-w-0 max-w-full space-y-1"><Label className="text-xs" htmlFor="imp-eta">Arrivée prévue (ETA)</Label>
            <Input id="imp-eta" type="date" className="h-11 text-base sm:h-8 sm:text-xs w-full sm:w-36" value={form.eta} onChange={(e) => setForm((f) => ({ ...f, eta: e.target.value }))} /></div>
          <Button size="sm" className="h-11 text-sm sm:h-8 sm:text-xs" disabled={!form.supplier_id || create.isPending} onClick={() => create.mutate(undefined)} data-testid="import-file-create">Ouvrir le dossier</Button>
          </div>}
        </div>
      )}
      {!files.isLoading && (
        <ul aria-label="Dossiers d'importation (cartes)" className="space-y-2 sm:hidden">
          {list.length === 0 && <li className="rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground">Aucun dossier d'importation.</li>}
          {list.map((f) => (
            <li key={f.id} data-testid="import-file-card">
              <button type="button" aria-expanded={selected === f.id} aria-controls={selected === f.id ? `import-detail-${f.id}` : undefined} onClick={() => setSelected(f.id)}
                className={cn("w-full min-h-11 rounded-lg border border-border bg-card p-3 text-left text-sm", selected === f.id && "border-primary bg-primary/5")}>
                <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-mono font-medium">{f.file_number}</span>
                  <span className="text-xs">{STATUS[f.status] ?? f.status}</span></span>
                <span className="mt-1 block break-words text-xs text-muted-foreground">{f.supplier_name}{f.incoterm ? ` · ${f.incoterm}` : ""}{f.transport_mode ? ` · ${TRANSPORT[f.transport_mode] ?? f.transport_mode}` : ""}</span>
                <span className="mt-1 flex flex-wrap items-center gap-2 text-xs">ETA {f.eta ?? "—"} · {f.po_ids.length} commande(s)
                  <TrackingBadge state={trackingById.get(f.id)?.tracking_state} delay={trackingById.get(f.id)?.delay_days} /></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="hidden sm:block bg-card border border-border rounded-lg overflow-x-auto">
        {files.isLoading ? <div className="p-3"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
          <Table aria-label="Dossiers d'importation" className="w-full text-xs">
            <thead className="bg-muted/30 text-muted-foreground"><tr><th className="text-left p-2">Dossier</th><th className="text-left">Fournisseur</th><th className="text-left">Incoterm</th>
              <th className="text-left">Transport</th><th className="text-left">ETA</th><th className="text-left">Suivi</th><th className="text-left">Commandes</th><th className="text-left pr-2">Statut</th></tr></thead>
            <tbody>
              {list.length === 0 && <tr><td colSpan={8} className="p-3 text-muted-foreground">Aucun dossier d'importation.</td></tr>}
              {list.map((f) => (
                <tr key={f.id} data-testid="import-file-row" className={cn("border-t border-border/50 cursor-pointer hover:bg-muted/30", selected === f.id && "bg-primary/5")} onClick={() => setSelected(f.id)}>
                  <td className="p-2 font-mono"><Button variant="link" size="sm" className="h-auto whitespace-normal px-0 text-left" aria-expanded={selected === f.id} aria-controls={selected === f.id ? `import-detail-${f.id}` : undefined} onClick={() => setSelected(f.id)}>{f.file_number}</Button></td><td>{f.supplier_name}</td><td>{f.incoterm ?? "—"}</td><td>{TRANSPORT[f.transport_mode] ?? "—"}</td>
                  <td>{f.eta ?? "—"}</td><td><TrackingBadge state={trackingById.get(f.id)?.tracking_state} delay={trackingById.get(f.id)?.delay_days} /></td>
                  <td>{f.po_ids.length}</td><td className="pr-2">{STATUS[f.status] ?? f.status}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      {current && <ImportFileDetail file={current} canEdit={canEdit} purchaseOrders={purchaseOrders} linked={linked} />}
    </div>
  );
}

function ImportStepper({ status }: { status: string }) {
  const steps = importSteps(status);
  const next = nextImportAction(status);
  return (
    <div className="space-y-2" data-testid="import-steps">
      <ol aria-label="Étapes du dossier" className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-0">
        {steps.map((s, i) => (
          <li key={s.status} aria-current={s.state === "current" ? "step" : undefined}
            className="flex min-h-11 items-center gap-2 text-xs sm:min-h-0 sm:after:mx-2 sm:after:text-muted-foreground sm:after:content-['›'] sm:last:after:content-none">
            <span aria-hidden className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px]",
              s.state === "done" && "border-success bg-success text-success-foreground",
              s.state === "current" && "border-primary bg-primary text-primary-foreground",
              s.state === "todo" && "border-border text-muted-foreground")}>{s.state === "done" ? "✓" : i + 1}</span>
            <span className={cn(s.state === "current" ? "font-semibold" : s.state === "todo" && "text-muted-foreground")}>{s.label}
              <span className="sr-only">{s.state === "done" ? " (fait)" : s.state === "current" ? " (en cours)" : " (à venir)"}</span></span>
          </li>
        ))}
      </ol>
      {next && <p className="text-xs text-muted-foreground" data-testid="import-next-step"><span className="font-medium text-foreground">Étape suivante : </span>{next}</p>}
    </div>
  );
}

function ImportFileDetail({ file, canEdit, purchaseOrders, linked }: { file: any; canEdit: boolean; purchaseOrders: any[]; linked: Set<string> }) {
  const base = useBaseCurrency();
  const { data: printSettings } = useProcurementSettings();
  const frozen = ["allocated", "closed"].includes(file.status);
  const editable = canEdit && !frozen;
  const id = file.id as string;
  const lines = useImportData<any[]>(["import-file-lines", id], `${P}/import-files/${id}/received-lines`, () => db.rpc("import_file_received_lines", { _file: id }));
  const costs = useImportData<any[]>(["import-file-costs", id], `${P}/import-files/${id}/costs`,
    () => db.from("import_file_costs").select("*, type:landed_cost_types(code, label, capitalize, allocation_basis), ap:ap_invoices(invoice_number)").eq("import_file_id", id).order("created_at"));
  const types = useImportData<any[]>(["landed-cost-types"], `${P}/landed-cost-types`, () => db.from("landed_cost_types").select("*").order("code"));
  const allocations = useImportData<any[]>(["import-file-allocations", id], `${P}/import-files/${id}/allocations`,
    () => db.from("import_file_allocations").select("*, item:items(name)").eq("import_file_id", id), frozen);
  const costRows = (costs.data ?? []).map((c: any) => ({ ...c, type_code: c.type_code ?? c.type?.code, type_label: c.type_label ?? c.type?.label,
    capitalize: c.capitalize ?? c.type?.capitalize, basis: c.allocation_basis ?? c.type_basis ?? c.type?.allocation_basis, ap_invoice_number: c.ap_invoice_number ?? c.ap?.invoice_number }));
  const received = lines.data ?? [];
  const goodsValue = received.reduce((t, l) => t + Number(l.value), 0);
  const freightInsurance = costRows.filter((c) => ["FRET", "ASSUR"].includes(c.type_code)).reduce((t, c) => t + Number(c.amount), 0);
  const cif = Math.round(goodsValue + freightInsurance);
  // Sans pays ou sans catégorie, pas d'estimation : supposer 0 % annoncerait des droits trop bas.
  const classified = file.destination_country != null && file.tec_category != null;

  const setStatus = useImportMutation(async (status: string) => isApiEnabled() ? apiPatch(`${P}/import-files/${id}`, { status })
    : check(db.from("import_files").update({ status }).eq("id", id).select("id")), "Statut du dossier mis à jour");
  const addOrder = useImportMutation(async (po_id: string) => isApiEnabled() ? apiPost(`${P}/import-files/${id}/orders`, { po_id })
    : check(db.from("import_file_orders").insert({ import_file_id: id, po_id, tenant_id: file.tenant_id }).select("po_id")), "Commande rattachée au dossier");
  const removeOrder = useImportMutation(async (po_id: string) => isApiEnabled() ? apiDelete(`${P}/import-files/${id}/orders/${po_id}`)
    : check(db.from("import_file_orders").delete().eq("import_file_id", id).eq("po_id", po_id).select("po_id")), "Commande détachée");
  const addCost = useImportMutation(async (c: { cost_type_id: string; amount: number; description: string | null; allocation_basis: string | null }) =>
    isApiEnabled() ? apiPost(`${P}/import-files/${id}/costs`, c)
      : check(db.from("import_file_costs").insert({ ...c, import_file_id: id, tenant_id: file.tenant_id }).select("id")), "Frais ajouté au dossier");
  const removeCost = useImportMutation(async (costId: string) => isApiEnabled() ? apiDelete(`${P}/import-files/${id}/costs/${costId}`)
    : check(db.from("import_file_costs").delete().eq("id", costId).select("id")), "Frais retiré");
  const allocate = useImportMutation(async (date: string) => isApiEnabled() ? apiPost(`${P}/import-files/${id}/allocate`, { date })
    : check(db.rpc("allocate_import_costs", { _file: id, _date: date })), "Frais répartis dans le coût du stock");

  const [cost, setCost] = useState({ type: "", amount: "", description: "", basis: "" });
  const [allocDate, setAllocDate] = useState(today());
  const estimate = useImportData<any[]>(["customs-estimate", id, cif, file.destination_country, file.tec_category],
    `${P}/customs-estimate?country=${file.destination_country}&category=${file.tec_category}&cif=${cif}`,
    () => db.rpc("customs_estimate", { _country: file.destination_country, _tec_category: file.tec_category, _cif: cif }), cif > 0 && classified);
  const shares = useImportData<TecShare[]>(["import-tec-suggestion", id], `${P}/import-files/${id}/tec-suggestion`, () => db.rpc("import_file_tec_suggestion", { _file: id }));
  const tec = suggestTec(shares.data ?? []);
  const setCustoms = useImportMutation(async (v: { tec_category?: number | null; destination_country?: string | null }) => isApiEnabled() ? apiPatch(`${P}/import-files/${id}`, v)
    : check(db.from("import_files").update(v).eq("id", id).select("id")), "Classement douanier du dossier enregistré");
  // Une commande n'appartient qu'à un dossier : celles déjà rattachées ailleurs ne sont pas proposées.
  const linkable = purchaseOrders.filter((p) => p.supplier_id === file.supplier_id && !linked.has(p.id) && p.status !== "draft");
  const typeByCode = useMemo(() => new Map((types.data ?? []).map((t: any) => [t.code, t])), [types.data]);
  const addDuties = async () => {
    for (const e of (estimate.data ?? []).filter((x) => x.capitalize && Number(x.amount) > 0)) {
      const t = typeByCode.get(e.code);
      if (t) await addCost.mutateAsync({ cost_type_id: t.id, amount: Number(e.amount), description: `${e.label} (estimation, taux ${e.rate} %)`, allocation_basis: null });
    }
  };

  // Pièce du dossier : en-tête (dossier, fournisseur, connaissement, pays, commandes), lignes de frais, pied calculé.
  const fileDocument = () => {
    const title = `Dossier d'import ${file.file_number}`;
    const capitalised = costRows.filter((c) => c.capitalize).reduce((t, c) => t + Number(c.amount), 0);
    const allCosts = costRows.reduce((t, c) => t + Number(c.amount), 0);
    const orders = file.po_ids.map((poId: string) => purchaseOrders.find((p) => p.id === poId)?.po_number ?? poId.slice(0, 8)).join(", ");
    return {
      title, fileName: documentFileName(title),
      header: [["Fournisseur", file.supplier_name ?? "—"], ["Statut", STATUS[file.status] ?? file.status],
        ["Incoterm", file.incoterm || "—"], ["Transport", TRANSPORT[file.transport_mode] ?? file.transport_mode ?? "—"],
        ["Connaissement", file.bill_of_lading || "—"], ["Pays de destination", file.destination_country || "—"],
        ["Catégorie TEC", file.tec_category != null ? `${file.tec_category} %` : "—"], ["Commandes", orders || "—"]] as [string, string][],
      columns: [{ label: "Nature du frais" }, { label: "Libellé" }, { label: "Facture" }, { label: "État" }, { label: "Coût du stock" },
        { label: `Montant (${base})`, align: "right" as const }],
      rows: costRows.map((c) => [c.type_label ?? c.type_code ?? "—", c.description ?? "", c.ap_invoice_number ?? "—",
        c.is_estimate ? "Estimation" : "Réel", c.capitalize ? "Oui" : "Non (charge)", fmt(Number(c.amount))]),
      footer: [["Valeur des marchandises reçues", `${fmt(goodsValue)} ${base}`], ["Valeur CAF", `${fmt(cif)} ${base}`],
        ["Frais du dossier", `${fmt(allCosts)} ${base}`], ["dont incorporés au coût du stock", `${fmt(capitalised)} ${base}`],
        ["Coût de revient des marchandises", `${fmt(goodsValue + capitalised)} ${base}`, true]] as [string, string, boolean?][],
      currency: base, amountInWords: false, bankDetails: false, draft: false,
      notes: "Les frais estimés ne sont jamais répartis : seuls les frais réels entrent dans le coût du stock.",
      signatures: printSignatures(printSettings, "import_file"),
    };
  };

  return (
    <div id={`import-detail-${file.id}`} className="min-w-0 bg-card border border-border rounded-lg p-4 space-y-4" data-testid="import-file-detail">
      <div className="flex flex-wrap items-center gap-3">
        <DocumentPrintButtons build={fileDocument} disabled={!costs.isSuccess || !lines.isSuccess} testId="import-file-print" />
        <h3 className="text-sm font-semibold flex-1">Dossier {file.file_number} — {file.supplier_name}{file.bill_of_lading ? <span className="font-normal text-muted-foreground"> · connaissement {file.bill_of_lading}</span> : null}</h3>
        {canEdit && file.status !== "closed" && (
          <select aria-label="Statut du dossier" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={file.status}
            onChange={(e) => setStatus.mutate(e.target.value)} disabled={file.status === "closed"}>
            {Object.entries(STATUS).filter(([v]) => v !== "allocated" || file.status === "allocated").filter(([v]) => !frozen || v === "allocated" || v === "closed")
              .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        )}
      </div>

      <ImportStepper status={file.status} />

      <section className="space-y-2">
        <p className="text-xs font-medium">Commandes du dossier</p>
        <div className="flex flex-wrap gap-2 text-xs">
          {file.po_ids.length === 0 && <span className="text-muted-foreground">Aucune commande rattachée.</span>}
          {file.po_ids.map((poId: string) => {
            const po = purchaseOrders.find((p) => p.id === poId);
            return <span key={poId} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5">{po?.po_number ?? poId.slice(0, 8)}
              {editable && <Button variant="ghost" type="button" aria-label={`Détacher ${po?.po_number ?? ""}`} onClick={() => removeOrder.mutate(poId)}><Trash2 className="w-3 h-3" /></Button>}</span>;
          })}
          {editable && linkable.length > 0 && (
            <select aria-label="Rattacher une commande" className="min-w-0 max-w-full h-7 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value="" onChange={(e) => e.target.value && addOrder.mutate(e.target.value)}>
              <option value="">+ Rattacher une commande</option>{linkable.map((p) => <option key={p.id} value={p.id}>{p.po_number}</option>)}</select>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <p className="text-xs font-medium">Marchandises reçues (valeur au coût de la commande)</p>
        <Table aria-label="Lignes du dossier d’importation" className="w-full text-xs" data-testid="import-file-lines">
          <thead className="text-muted-foreground"><tr><th className="text-left">Réception</th><th className="text-left">Article</th><th className="text-right">Quantité</th>
            <th className="text-right">Valeur</th><th className="text-right">Poids (kg)</th><th className="text-right">Volume (m³)</th></tr></thead>
          <tbody>
            {received.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">Aucune réception validée sur les commandes du dossier.</td></tr>}
            {received.map((l) => <tr key={l.gr_line_id} className="border-t border-border/50"><td>{l.gr_number}</td><td>{l.item_name}</td>
              <td className="text-right tabular-nums">{fmt(l.quantity)}</td><td className="text-right tabular-nums">{fmt(l.value)}</td>
              <td className="text-right tabular-nums">{fmt(l.weight)}</td><td className="text-right tabular-nums">{fmt(l.volume)}</td></tr>)}
          </tbody>
        </Table>
      </section>

      <section className="space-y-2">
        <p className="text-xs font-medium">Frais d'approche</p>
        <Table aria-label="Frais du dossier d’importation" className="w-full text-xs" data-testid="import-file-costs">
          <thead className="text-muted-foreground"><tr><th className="text-left">Type</th><th className="text-left">Libellé</th><th className="text-left">Base</th>
            <th className="text-left">Coût du stock</th><th className="text-right">Montant HT</th><th /></tr></thead>
          <tbody>
            {costRows.length === 0 && <tr><td colSpan={6} className="py-2 text-muted-foreground">Aucun frais.</td></tr>}
            {costRows.map((c) => <tr key={c.id} className="border-t border-border/50" data-testid="import-cost-row"><td>{c.type_label}</td><td>{c.description ?? ""}{c.ap_invoice_number ? ` · ${c.ap_invoice_number}` : ""}</td>
              <td>{BASIS[c.basis] ?? c.basis}</td><td>{c.is_estimate ? "Estimation" : c.capitalize ? "Incorporé" : "En charges"}</td><td className="text-right tabular-nums">{fmt(c.amount)}</td>
              <td className="text-right">{editable && <Button variant="ghost" type="button" aria-label={`Retirer ${c.type_label}`} onClick={() => removeCost.mutate(c.id)}><Trash2 className="w-3 h-3" /></Button>}</td></tr>)}
          </tbody>
        </Table>
        {editable && (
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2" data-testid="import-cost-form">
            <div className="space-y-1"><Label className="text-xs" htmlFor="imp-cost-type">Type de frais</Label>
              <select id="imp-cost-type" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={cost.type} onChange={(e) => setCost((c) => ({ ...c, type: e.target.value }))}>
                <option value="">— Sélectionner —</option>{(types.data ?? []).filter((t: any) => t.is_active).map((t: any) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="imp-cost-amount">Montant HT ({base})</Label>
              <Input id="imp-cost-amount" inputMode="decimal" className="h-8 text-xs w-full sm:w-32 text-right" value={cost.amount} onChange={(e) => setCost((c) => ({ ...c, amount: e.target.value }))} /></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="imp-cost-basis">Base de répartition</Label>
              <select id="imp-cost-basis" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={cost.basis} onChange={(e) => setCost((c) => ({ ...c, basis: e.target.value }))}>
                <option value="">Celle du type</option>{Object.entries(BASIS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
            <div className="space-y-1 flex-1 min-w-[160px]"><Label className="text-xs" htmlFor="imp-cost-desc">Libellé / facture</Label>
              <Input id="imp-cost-desc" className="h-8 text-xs" value={cost.description} onChange={(e) => setCost((c) => ({ ...c, description: e.target.value }))} /></div>
            <Button size="sm" className="h-8 text-xs" data-testid="import-cost-add" disabled={!cost.type || !(Number(cost.amount.replace(",", ".")) > 0) || addCost.isPending}
              onClick={() => addCost.mutate({ cost_type_id: cost.type, amount: Number(cost.amount.replace(",", ".")), description: cost.description || null, allocation_basis: cost.basis || null },
                { onSuccess: () => setCost({ type: "", amount: "", description: "", basis: "" }) })}>Ajouter le frais</Button>
          </div>
        )}
      </section>

      <section className="space-y-2 text-xs" data-testid="import-customs">
        <p className="font-medium">Classement douanier</p>
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
          <div className="space-y-1"><Label className="text-xs" htmlFor="imp-file-dest">Pays de dédouanement</Label>
            <Input key={file.destination_country ?? ""} id="imp-file-dest" maxLength={2} className="h-11 sm:h-8 text-base sm:text-xs w-full sm:w-24 uppercase" disabled={!editable} defaultValue={file.destination_country ?? ""}
              onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v !== (file.destination_country ?? "") && (v === "" || /^[A-Z]{2}$/.test(v))) setCustoms.mutate({ destination_country: v || null }); }} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="imp-file-tec">Catégorie TEC du dossier</Label>
            <select id="imp-file-tec" className="h-11 sm:h-8 w-full sm:w-auto px-2 rounded-md border border-input bg-background text-base sm:text-xs" disabled={!editable || setCustoms.isPending}
              value={file.tec_category == null ? "" : String(Number(file.tec_category))} onChange={(e) => setCustoms.mutate({ tec_category: e.target.value === "" ? null : Number(e.target.value) })}>
              <option value="">À choisir</option>{[...new Set([...TEC, ...(file.tec_category == null ? [] : [Number(file.tec_category)])])].map((t) => <option key={t} value={t}>{t} %</option>)}
            </select></div>
          {editable && tec.proposed != null && (file.tec_category == null || Number(file.tec_category) !== tec.proposed) && (
            <Button size="sm" variant="outline" className="h-11 sm:h-8 text-xs" data-testid="import-tec-apply" disabled={setCustoms.isPending}
              onClick={() => setCustoms.mutate({ tec_category: tec.proposed })}>Appliquer {tec.proposed} % (articles)</Button>)}
        </div>
        {shares.isError && <p role="alert" className="text-destructive">Catégories des articles illisibles : {(shares.error as Error).message}</p>}
        {(tec.mixed || tec.unclassifiedLines > 0) && <p className="text-muted-foreground" data-testid="import-tec-shares">
          Articles du dossier : {(shares.data ?? []).map((r) => `${r.tec_category == null ? "non classés" : `${Number(r.tec_category)} %`} pour ${fmt(Number(r.goods_value))} ${base}`).join(" ; ")}.
          {tec.mixed && " Le dossier n'a qu'une catégorie : l'estimation des droits est approchée."}</p>}
        {cif > 0 && !classified && <p className="text-muted-foreground">Choisissez le pays et la catégorie TEC pour estimer les droits et taxes.</p>}
      </section>

      {cif > 0 && classified && (
        <section className="space-y-2" data-testid="customs-estimate">
          <p className="text-xs font-medium">Droits et taxes estimés ({file.destination_country}, catégorie TEC {Number(file.tec_category)} %) sur une valeur CAF de {fmt(cif)} {base}</p>
          <Table aria-label="Répartition des frais" className="w-full text-xs">
            <tbody>{(estimate.data ?? []).map((e) => <tr key={e.code} className="border-t border-border/50"><td>{e.label}</td><td className="text-right tabular-nums">{e.rate} %</td>
              <td className="text-right tabular-nums">{fmt(e.amount)}</td><td className="pl-2 text-muted-foreground">{e.capitalize ? "coût du stock" : "TVA récupérable (4452)"}{e.is_validated ? "" : " · taux à confirmer"}</td></tr>)}</tbody>
          </Table>
          {editable && <Button size="sm" variant="outline" className="h-7 text-xs" onClick={addDuties} disabled={addCost.isPending}>Ajouter les droits estimés au dossier</Button>}
          <p className="text-[11px] text-muted-foreground">Estimation : la déclaration en douane (et la facture du transitaire) fait foi. La TVA à l'importation ne se répartit pas : elle se récupère.</p>
        </section>
      )}

      {editable && (
        <section className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3 border-t border-border pt-3">
          <div className="space-y-1"><Label className="text-xs" htmlFor="imp-alloc-date">Date de la répartition</Label>
            <Input id="imp-alloc-date" type="date" className="h-8 text-xs w-full sm:w-40" value={allocDate} onChange={(e) => setAllocDate(e.target.value)} /></div>
          <Button size="sm" className="h-8 text-xs" data-testid="import-allocate" disabled={allocate.isPending || received.length === 0 || costRows.length === 0}
            onClick={async () => { if ((await appConfirm(`Répartir les frais du dossier ${file.file_number} ? Le dossier sera ensuite figé.`))) allocate.mutate(allocDate); }}>
            {allocate.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}Répartir les frais dans le coût du stock</Button>
        </section>
      )}

      <ImportFileProcess file={file} editable={canEdit && file.status !== "closed"} />
      <Attachments docType="import_file" docId={file.id} />
      <ShipmentTracking file={file} canEdit={canEdit && file.status !== "closed"} />

      {frozen && (
        <section className="space-y-2" data-testid="import-file-allocations">
          <p className="text-xs font-medium">Répartition ({file.allocation_date})</p>
          <Table aria-label="Historique du dossier d’importation" className="w-full text-xs">
            <thead className="text-muted-foreground"><tr><th className="text-left">Article</th><th className="text-left">Base</th><th className="text-right">Réparti</th>
              <th className="text-right">Au stock</th><th className="text-right">En charges</th></tr></thead>
            <tbody>{(allocations.data ?? []).map((a: any) => <tr key={a.id} className="border-t border-border/50"><td>{a.item_name ?? a.item?.name ?? "—"}</td><td>{BASIS[a.basis] ?? a.basis}</td>
              <td className="text-right tabular-nums">{fmt(a.allocated)}</td><td className="text-right tabular-nums">{fmt(a.to_stock)}</td><td className="text-right tabular-nums">{fmt(a.to_expense)}</td></tr>)}</tbody>
          </Table>
        </section>
      )}
    </div>
  );
}
