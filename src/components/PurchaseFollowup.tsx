import { readAll } from "@/lib/all-pages";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { amount, day, LedgerList, text as textColumn } from "@/components/ledger-grid";
import { ListSearch } from "@/components/ListSearch";
import { matchesText } from "@/lib/search-text";
import { dateFr } from "@/lib/document-pdf";
import { StatusBadge } from "@/components/StatusBadge";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

/*
 * Suivi des livraisons fournisseurs (V56 ; SAP confirmations de commande et relances, Sage suivi des
 * retards) : commandes ouvertes avec leur reste à recevoir, date promise et retard ; accusé de
 * réception (référence et date confirmées par le fournisseur) et replanification motivée, journalisés.
 */
const fmt = (n: number) => formatNumber(Number(n ?? 0));
const field = "h-11 min-w-0 w-full text-base sm:h-9 sm:text-sm";
const today = () => localIsoDate();
const STATES: Record<string, [string, string]> = lazyValue(() => ({
  late: ["error", tr("procurement:followup.late")], unconfirmed: ["warning", tr("procurement:followup.to_be_confirmed")], on_time: ["success", tr("procurement:followup.on_time")], complete: ["neutral", tr("procurement:followup.completed")],
}));

function useFollowup() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["purchase-followup", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>("/api/v1/procurement/followup");
      const { data, error } = await readAll((supabase as any).from("purchase_order_followup_view").select("*")
        .eq("tenant_id", tenantId).order("promised_date", { ascending: true }), "po_id");
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
}

function useFollowupAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { kind: "ack" | "reschedule"; poId: string; date: string; text: string }) => {
      if (isApiEnabled()) {
        await (a.kind === "ack" ? apiPost(`/api/v1/procurement/purchase-orders/${a.poId}/acknowledge`, { supplier_reference: a.text || null, confirmed_date: a.date })
          : apiPost(`/api/v1/procurement/purchase-orders/${a.poId}/reschedule`, { new_date: a.date, reason: a.text }));
        return;
      }
      const { error } = a.kind === "ack"
        ? await (supabase as any).rpc("acknowledge_purchase_order", { _po_id: a.poId, _supplier_reference: a.text || null, _confirmed_date: a.date })
        : await (supabase as any).rpc("reschedule_purchase_order", { _po_id: a.poId, _new_date: a.date, _reason: a.text });
      if (error) throw error;
    },
    onSuccess: (_d, a) => {
      for (const k of ["purchase-followup", "purchase-orders"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(a.kind === "ack" ? tr("procurement:followup.order_acknowledgement_saved") : tr("procurement:followup.order_rescheduled"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function PurchaseFollowupPanel({ renderActions }: { renderActions?: (poId: string) => ReactNode }) {
  const { t } = useTranslation("procurement");
  const query = useFollowup();
  const { data: rows = [], isLoading } = query;
  const { data: access } = useMyAccess();
  const canAct = (access?.permissions ?? []).includes("procurement.followup");
  const action = useFollowupAction();
  const returnFocus = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [dlg, setDlg] = useState<{ kind: "ack" | "reschedule"; row: any } | null>(null);
  const [date, setDate] = useState(today());
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [filtre, setFiltre] = useState<string>("");
  const [refreshingAfterSave, setRefreshingAfterSave] = useState(false);
  const [closingAfterRefresh, setClosingAfterRefresh] = useState(false);
  const shown = rows.filter((r) => (!filtre || r.followup_state === filtre) && matchesText(search, [r.po_number, r.supplier_name, r.supplier_reference]));
  const count = (s: string) => rows.filter((r) => r.followup_state === s).length;
  const open = (kind: "ack" | "reschedule", row: any, trigger: HTMLElement) => { returnFocus.current = trigger; setDlg({ kind, row }); setText(""); setDate(row.promised_date ?? today()); };
  useLayoutEffect(() => {
    if (!closingAfterRefresh) return;
    // Le nouveau filtre est déjà rendu : revenir à l'action uniquement si elle existe encore.
    if (!returnFocus.current?.isConnected) returnFocus.current = heading.current;
    setDlg(null);
    setClosingAfterRefresh(false);
    setRefreshingAfterSave(false);
  }, [closingAfterRefresh]);

  return (
    <section aria-label={t("shared.delivery_follow_up")} className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{t("shared.delivery_follow_up")}</h3>
      {query.isError && <Alert variant="destructive"><AlertDescription className="flex flex-col gap-2 break-words flex-wrap"><p>{query.error.message}</p><Button size="sm" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={() => void query.refetch()}>{t("followup.retry_loading_follow_up")}</Button></AlertDescription></Alert>}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-1 flex-wrap" role="group" aria-label={t("followup.filter_by_status")}>
          {[["", t("followup.all", { count: rows.length })], ["late", t("followup.late_2", { total: count("late") })], ["unconfirmed", t("followup.to_be_confirmed_2", { total: count("unconfirmed") })],
            ["on_time", t("followup.on_time_2", { total: count("on_time") })]].map(([v, l]) => (
            <Button key={v} size="sm" variant={filtre === v ? "default" : "outline"} aria-pressed={filtre === v} onClick={() => setFiltre(v)}>{l}</Button>
          ))}
        </div>
        <ExportMenu size="sm" variant="outline" className="px-2 text-xs" aria-label={t("followup.export_delivery_follow_up")} disabled={query.isPending || query.isError || !shown.length} onPick={(f) => exportTable(f, shown.map((r) => ({
          commande: r.po_number, fournisseur: r.supplier_name, date: r.order_date, promise: r.promised_date, retard: r.days_late,
          reste: Number(r.value_remaining), etat: STATES[r.followup_state]?.[1] ?? r.followup_state, ref: r.supplier_reference ?? "",
        })), [{ key: "commande", header: t("shared.order") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.order_date") },
          { key: "promise", header: t("followup.promised_delivery") }, { key: "retard", header: t("followup.delay_d") }, { key: "reste", header: t("followup.still_to_receive") },
          { key: "etat", header: t("shared.status_2") }, { key: "ref", header: t("followup.supplier_ref") }], "suivi-livraisons-fournisseurs")}>{t("shared.export")}</ExportMenu>
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <ListSearch value={search} onChange={setSearch} label={t("lists.search_followup")} />
        <LedgerList<any> id="purchase-followup" rows={shown} scope={`${filtre}|${search}`} rowKey={(r) => r.po_id} rowTestId="po-followup-row" label={t("shared.delivery_follow_up")}
          empty={isLoading ? t("shared.loading") : query.isError ? t("shared.loading_unavailable") : rows.length ? t("lists.no_match") : t("followup.no_open_orders")}
          columns={[
            textColumn("order", t("shared.order"), (r) => r.po_number, { kind: "primary", cellClassName: "font-mono break-words" }),
            textColumn("supplier", t("shared.supplier"), (r) => r.supplier_name, { wide: true, cellClassName: "break-words" }),
            textColumn("incoterm", t("shared.incoterm"), (r) => r.incoterm),
            day("ordered", t("followup.ordered_on"), (r) => r.order_date),
            { ...day<any>("promised", t("followup.promised_delivery"), (r) => r.promised_date), cell: (r) => (r.promised_date ? `${dateFr(r.promised_date)}${r.supplier_confirmed_date ? t("followup.confirmed") : ""}` : "—") },
            { key: "delay", label: t("followup.delay"), headClassName: "text-right", cellClassName: "tabular-nums md:text-right", text: (r) => String(Math.max(0, r.days_late ?? 0)), sort: (r) => r.days_late,
              cell: (r) => (r.days_late > 0 ? t("followup.d", { days_late: r.days_late, tolerance: r.grace_days ? t("followup.tolerance_d", { grace_days: r.grace_days }) : "" }) : "—") },
            amount("remaining", t("followup.still_to_receive"), (r) => r.value_remaining),
            textColumn("reference", t("followup.supplier_ref"), (r) => r.supplier_reference, { cellClassName: "break-words" }),
            { key: "state", label: t("shared.status_2"), filter: "values", text: (r) => STATES[r.followup_state]?.[1] ?? r.followup_state, cell: (r) => { const [tone, label] = STATES[r.followup_state] ?? ["neutral", r.followup_state]; return <StatusBadge status={tone} label={label} />; } },
            ...(canAct ? [{ key: "actions", label: t("shared.actions"), kind: "actions" as const, pin: "end" as const, cell: (r: any) => <div className="flex flex-wrap items-center gap-1">
              <Button size="sm" variant="ghost" onClick={(event) => open("ack", r, event.currentTarget)}>{t("followup.order_acknowledgement")}</Button>
              <Button size="sm" variant="ghost" onClick={(event) => open("reschedule", r, event.currentTarget)}>{t("followup.reschedule")}</Button>
              {renderActions?.(r.po_id)}
            </div> }] : []),
          ]} />
      </div>
      {dlg && (
        <Dialog open onOpenChange={(o) => { if (!o) setDlg(null); }}>
          <DialogContent className="max-w-md" returnFocusRef={returnFocus}>
            <DialogHeader>
              <DialogTitle>{dlg.kind === "ack" ? t("followup.order_acknowledgement") : t("followup.reschedule")} {t("followup.order", { po_number: dlg.row.po_number })}</DialogTitle>
              <DialogDescription className="text-xs">
                {dlg.kind === "ack" ? t("followup.reference_delivery_date_confirmed_supplier")
                  : t("followup.new_delivery_date_reason_kept")}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="fu-date">{dlg.kind === "ack" ? t("followup.confirmed_date") : t("followup.new_date")}</Label>
                <Input id="fu-date" type="date" className={field} min={dlg.row.order_date} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs" htmlFor="fu-text">{dlg.kind === "ack" ? t("followup.suppliers_reference") : t("shared.reason_required")}</Label>
                <Input id="fu-text" className={field} value={text} onChange={(e) => setText(e.target.value)} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setDlg(null)}>{t("common:actions.cancel")}</Button>
              <Button size="sm" disabled={!date || (dlg.kind === "reschedule" && !text.trim()) || action.isPending || refreshingAfterSave}
                onClick={() => action.mutate({ kind: dlg.kind, poId: dlg.row.po_id, date, text: text.trim() }, { onSuccess: async () => {
                  setRefreshingAfterSave(true);
                  await query.refetch();
                  setClosingAfterRefresh(true);
                } })}>
                {t("common:actions.save")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
