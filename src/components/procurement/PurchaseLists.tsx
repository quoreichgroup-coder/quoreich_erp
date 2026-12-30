import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, check, useBulkRun, useSelection, type Selection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { ListSearch } from "@/components/ListSearch";
import type { GridColumn } from "@/components/maintenance/common/grid";
import { PurchaseRemainder } from "@/components/PurchaseRemainder";
import { ProcurementLifecycleActions } from "@/components/ProcurementLifecycleActions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { apiDelete, apiPost, isApiEnabled } from "@/api/client";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMyAccess } from "@/hooks/use-my-access";
import { supabase } from "@/integrations/supabase/client";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { isReceivable, linesToReceive } from "@/lib/goods-receipt";
import { formatNumber } from "@/lib/locale-format";
import { IMPORT_FILE_STATUS, purchaseStatus, purchaseStatusTone } from "@/lib/purchase-status";
import { matchesText } from "@/lib/search-text";
import { exportTable } from "@/lib/table-export";

/*
 * Listes des demandes, commandes et réceptions d'achat au standard commun : recherche, tri, filtres et colonnes de `useGrid`,
 * 15 lignes par page, export des lignes affichées. La pièce s'ouvre dans le panneau de la page.
 */
const fmt = (n: number) => formatNumber(Number(n ?? 0), { maximumFractionDigits: 3 });
const rowId = (r: any) => r.id as string;
const LINK = "h-auto min-h-11 max-w-full justify-start whitespace-normal break-words p-0 text-left font-mono md:min-h-0 md:whitespace-nowrap";
type Open = (doc: any, trigger?: HTMLButtonElement) => void;
type Edit = (doc: any, trigger: HTMLButtonElement) => void;

export const statusColumn = (label: string): GridColumn<any> => ({ key: "status", label, filter: "values", text: (d) => purchaseStatus(d.status),
  cell: (d) => <Badge className={`text-xs ${purchaseStatusTone(d.status)}`} variant="outline">{purchaseStatus(d.status)}</Badge> });
export const numberColumn = (label: string, of: (d: any) => string, onOpen: Open): GridColumn<any> => ({ key: "number", label, kind: "primary", text: of,
  cell: (d) => <Button type="button" variant="link" className={LINK} onClick={(event) => { event.stopPropagation(); onOpen(d, event.currentTarget); }}>{of(d)}</Button> });
/** Les boutons d'une ligne n'ouvrent pas la pièce. */
export const actionsColumn = (label: string, cell: (d: any) => ReactNode): GridColumn<any> => ({ key: "actions", label, kind: "actions", pin: "end",
  cell: (d) => <div className="flex flex-wrap items-center gap-1" onClick={(event) => event.stopPropagation()}>{cell(d)}</div> });

/** Une pièce masquée par la recherche, la vue ou un filtre ne reste pas dans une action groupée. */
function useListSelection(rows: any[], view: string) {
  const sel = useSelection<any>(rows, rowId);
  const { clear } = sel;
  useEffect(() => { clear(); }, [view, clear]);
  return sel;
}

function ProcurementBulkBar({ docType, sel, approvals }: { docType: "PR" | "PO"; sel: Selection<any>; approvals: any[] }) {
  const { t } = useTranslation("procurement");
  const bulk = useBulkRun();
  const db = supabase as any;
  const docs = sel.chosen;
  const pendingOf = (id: string) => approvals.filter((a) => a.doc_id === id && a.status === "pending").sort((a, b) => a.level_order - b.level_order)[0];
  const { data: access } = useMyAccess();
  const peutSaisir = (access?.permissions ?? []).includes(docType === "PR" ? "procurement.requisition" : "procurement.order");
  const editables = peutSaisir ? docs.filter((d) => d.status === "draft" || d.status === "rejected").map((d) => d.id) : [];
  const enApprobation = docs.filter((d) => d.status === "pending_approval" && pendingOf(d.id)).map((d) => d.id);
  const annulables = docs.filter((d) => !["cancelled", "converted", "received", "closed"].includes(d.status)).map((d) => d.id);
  const invalidate = ["purchase-requisitions", "purchase-orders", "procurement-approvals", "budget-status"];
  const nom = docType === "PR" ? t("transactions.requisition_s") : t("transactions.order_s");
  const go = async (ids: string[], question: string, done: string, run: (id: string) => Promise<void>) => {
    if (ids.length && (await appConfirm(question))) bulk.mutate({ ids, run, done, invalidate }, { onSuccess: sel.clear });
  };
  const cols = docType === "PR"
    ? [{ key: "numero", header: t("transactions.requisition_no") }, { key: "objet", header: t("shared.subject") }, { key: "total", header: t("transactions.estimated_total") }, { key: "statut", header: t("shared.status") }, { key: "date", header: t("shared.date") }]
    : [{ key: "numero", header: t("shared.order_no") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "total", header: t("shared.total") }, { key: "statut", header: t("shared.status") }, { key: "date", header: t("shared.date") }];
  const rows = docs.map((d) => docType === "PR"
    ? { numero: d.pr_number, objet: d.description ?? "", total: Number(d.estimated_total ?? 0), statut: purchaseStatus(d.status), date: d.request_date }
    : { numero: d.po_number, fournisseur: d.supplier?.name ?? "", total: Number(d.total ?? 0), statut: purchaseStatus(d.status), date: d.order_date });
  return (
    <BulkBar count={docs.length} onClear={sel.clear} testId={`bulk-bar-${docType.toLowerCase()}`}>
      <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, rows as any[], cols as any, docType === "PR" ? "demandes-achat-selection" : "commandes-selection", docType === "PR" ? t("shared.purchase_requisitions") : t("transactions.purchase_orders"))}>{t("shared.export")}</ExportMenu>
      <BulkButton count={editables.length} label={t("shared.submit")} disabled={bulk.isPending}
        onClick={() => go(editables, t("transactions.submit_for_approval", { count: editables.length, noun: nom }), t("transactions.submitted", { noun: nom }),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/documents/${docType}/${id}/submit`, {}); return; } check(await db.rpc("procurement_submit", { _doc_type: docType, _doc_id: id })); })} />
      <BulkButton count={enApprobation.length} label={t("transactions.approve_current_level")} disabled={bulk.isPending}
        onClick={() => go(enApprobation, t("transactions.approve_current_level_refused_your", { count: enApprobation.length, noun: nom }), t("transactions.step_s_approved"),
          async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/approvals/${pendingOf(id).id}/approve`, { comment: "Approbation groupée" }); return; }
            check(await db.rpc("approve_procurement_step", { _approval_id: pendingOf(id).id, _comment: "Approbation groupée" })); })} />
      <BulkButton count={annulables.length} label={t("common:actions.cancel")} disabled={bulk.isPending}
        onClick={async () => {
          const r = (await appPrompt(t("transactions.reason_for_cancelling", { count: annulables.length, noun: nom })));
          if (r && r.trim()) bulk.mutate({ ids: annulables, done: t("transactions.cancelled", { noun: nom }), invalidate,
            run: async (id) => { if (isApiEnabled()) { await apiPost(`/api/v1/procurement/documents/${docType}/${id}/cancel`, { reason: r.trim() }); return; }
              check(await db.rpc("procurement_cancel", { _doc_type: docType, _doc_id: id, _reason: r.trim() })); } }, { onSuccess: sel.clear });
        }} />
      <BulkButton count={editables.length} label={t("shared.delete")} danger disabled={bulk.isPending}
        onClick={() => go(editables, t("transactions.delete_draft_or_rejected", { count: editables.length, noun: nom }), t("transactions.deleted", { noun: nom }), async (id) => {
          if (isApiEnabled()) { await apiDelete(`/api/v1/procurement/documents/${docType}/${id}`); return; }
          const { data, error } = await db.from(docType === "PR" ? "purchase_requisitions" : "purchase_orders").delete().eq("id", id).select("id");
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error(t("shared.document_not_found_cannot_deleted"));
        })} />
    </BulkBar>
  );
}

export function RequisitionList({ rows, loading, approvals, canConvert, onOpen, onEdit, onConvert }: {
  rows: any[]; loading: boolean; approvals: any[]; canConvert: boolean; onOpen: Open; onEdit: Edit; onConvert: Edit;
}) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const base = useBaseCurrency();
  const [search, setSearch] = useState("");
  const shown = useMemo(() => rows.filter((r) => matchesText(search, [r.pr_number, r.description])), [rows, search]);
  const sel = useListSelection(shown, search);
  return <Card className="border-border"><CardContent className="p-0">
    <ListSearch value={search} onChange={setSearch} label={t("lists.search_requisition")} />
    <ProcurementBulkBar docType="PR" sel={sel} approvals={approvals} />
    <LedgerList<any> id="purchase-requisitions" rows={shown} scope={search} onFilter={sel.clear} rowKey={rowId} rowTestId="purchase-requisition-row" label={t("shared.purchase_requisitions")}
      onRow={(r) => onOpen(r)} empty={loading ? t("shared.loading") : rows.length ? t("lists.no_match") : t("shared.no_purchase_requisitions")}
      heads={(all) => ({ select: <SelectAllHead sel={sel} pageIds={all.map(rowId)} label={t("transactions.select_all_requisitions")} /> })}
      columns={[
        { key: "select", label: t("transactions.selection"), kind: "selection", pin: "start", render: (r) => <SelectCell sel={sel} id={r.id} label={t("transactions.select", { pr_number: r.pr_number })} /> },
        numberColumn(t("transactions.requisition_no"), (r) => r.pr_number, onOpen),
        text("subject", t("shared.subject"), (r) => r.description, { wide: true, cellClassName: "font-medium break-words" }),
        amount("total", t("transactions.estimated_total"), (r) => r.estimated_total),
        statusColumn(t("shared.status")),
        text("order", t("shared.order"), (r) => (r.po_id ? t("transactions.to_order") : null)),
        day("date", t("shared.date"), (r) => r.request_date),
        actionsColumn(t("shared.actions"), (r) => <>
          <Button size="sm" variant="ghost" className="text-xs" onClick={(event) => onOpen(r, event.currentTarget)}>{t("transactions.view")}</Button>
          <ProcurementLifecycleActions docType="PR" doc={r} approvals={approvals} onEdit={(trigger) => onEdit(r, trigger)} />
          {r.status === "approved" && !r.po_id && (canConvert
            ? <Button size="sm" variant="ghost" className="text-xs text-primary" onClick={(event) => onConvert(r, event.currentTarget)}>{t("transactions.create_purchase_order")}</Button>
            : <span className="text-xs text-muted-foreground" title={t("transactions.controller_l2_role_required")}>{t("transactions.creation_restricted_authorised_users")}</span>)}
        </>),
      ]}
      tools={(all) => <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
        all.map((r) => ({ numero: r.pr_number, objet: r.description, total: r.estimated_total, statut: purchaseStatus(r.status), date: r.request_date, commande: r.po_id ? t("transactions.yes") : "" })),
        [{ key: "numero", header: t("transactions.requisition_no") }, { key: "objet", header: t("shared.subject") }, { key: "total", header: t("transactions.estimated_total") }, { key: "statut", header: t("shared.status") },
          { key: "date", header: t("shared.date") }, { key: "commande", header: t("shared.converted") }], "demandes-achat")}>{t("shared.export")}</ExportMenu>}
      total={(all) => <TotalBar testId="purchase-requisitions-total" label={t("shared.total")} values={[[t("transactions.estimated_total"), `${fmt(all.reduce((s, r) => s + Number(r.estimated_total ?? 0), 0))} ${base}`]]} />} />
  </CardContent></Card>;
}

type PoScope = "all" | "local" | "import";
const PO_SCOPE_KEY = "qerp.procurement.po-scope";
function readPoScope(): PoScope {
  try { const v = localStorage.getItem(PO_SCOPE_KEY); return v === "local" || v === "import" ? v : "all"; } catch { return "all"; }
}

/** Vue des commandes : toutes, locales ou import (V188) ; la vue choisie est mémorisée sur le poste. */
function PoScopeSwitch({ value, counts, onChange }: { value: PoScope; counts: Record<PoScope, number>; onChange: (v: PoScope) => void }) {
  const { t } = useTranslation("procurement");
  const options: Array<[PoScope, string]> = [["all", t("transactions.all")], ["local", t("transactions.local")], ["import", t("transactions.import")]];
  return <div role="radiogroup" aria-label={t("transactions.order_type")} className="flex flex-wrap gap-1" data-testid="po-scope">
    {options.map(([key, label]) => <Button key={key} type="button" size="sm" role="radio" aria-checked={value === key} variant={value === key ? "default" : "outline"}
      className="min-h-11 text-xs md:min-h-0" onClick={() => onChange(key)}>{label} ({counts[key]})</Button>)}
  </div>;
}

export function PurchaseOrderList({ rows, loading, approvals, receipts, returnLines, canReceive, onOpen, onEdit, onReceive }: {
  rows: any[]; loading: boolean; approvals: any[]; receipts: any[]; returnLines: any[]; canReceive: boolean; onOpen: Open; onEdit: Edit; onReceive: Edit;
}) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const base = useBaseCurrency();
  const [search, setSearch] = useState("");
  const [scope, setScopeState] = useState<PoScope>(() => readPoScope());
  const setScope = (next: PoScope) => { setScopeState(next); try { localStorage.setItem(PO_SCOPE_KEY, next); } catch { /* stockage indisponible */ } };
  const isImport = (p: any) => p.supply_type === "import";
  const scoped = useMemo(() => (scope === "all" ? rows : rows.filter((p) => isImport(p) === (scope === "import"))), [rows, scope]);
  const fileOf = (p: any) => p.import_file_orders?.[0]?.import_file;
  const shown = useMemo(() => scoped.filter((p) => matchesText(search, [p.po_number, p.supplier?.name, fileOf(p)?.file_number])), [scoped, search]);
  const sel = useListSelection(shown, `${scope}|${search}`);
  const counts = { all: rows.length, local: rows.filter((p) => !isImport(p)).length, import: rows.filter(isImport).length };
  const importColumns: GridColumn<any>[] = scope !== "import" ? [] : [
    text("currency", t("transactions.currency_and_incoterm"), (p) => [p.currency ?? base, p.incoterm].filter(Boolean).join(" · ")),
    { key: "file", label: t("shared.import_file"), text: (p) => fileOf(p)?.file_number, cell: (p) => { const file = fileOf(p); return file
      ? <span onClick={(event) => event.stopPropagation()}><Link className="font-mono text-primary underline-offset-4 hover:underline" to={`/procurement/transactions?tab=imports&file=${file.id}`}>{file.file_number}</Link> · {IMPORT_FILE_STATUS[file.status] ?? file.status}</span>
      : <span className="text-muted-foreground">{t("transactions.created_on_approval")}</span>; } },
    day("arrival", t("transactions.expected_arrival"), (p) => fileOf(p)?.eta ?? p.expected_date ?? null),
  ];
  return <Card className="border-border"><CardContent className="p-0">
    <ListSearch value={search} onChange={setSearch} label={t("lists.search_order")}><PoScopeSwitch value={scope} counts={counts} onChange={setScope} /></ListSearch>
    <ProcurementBulkBar docType="PO" sel={sel} approvals={approvals} />
    {/* Les colonnes de l'import ont leurs propres préférences : la vue courante ne les hérite pas. */}
    <LedgerList<any> key={scope === "import" ? "import" : "current"} id={scope === "import" ? "purchase-orders-import" : "purchase-orders"} rows={shown} scope={`${scope}|${search}`} onFilter={sel.clear}
      rowKey={rowId} rowTestId="purchase-order-row" label={t("transactions.purchase_orders")} onRow={(p) => onOpen(p)}
      empty={loading ? t("shared.loading") : scoped.length ? t("lists.no_match") : scope === "import" ? t("transactions.no_import_orders") : scope === "local" ? t("transactions.no_local_orders") : t("transactions.no_purchase_orders")}
      heads={(all) => ({ select: <SelectAllHead sel={sel} pageIds={all.map(rowId)} label={t("transactions.select_all_orders")} /> })}
      columns={[
        { key: "select", label: t("transactions.selection"), kind: "selection", pin: "start", render: (p) => <SelectCell sel={sel} id={p.id} label={t("transactions.select_2", { po_number: p.po_number })} /> },
        numberColumn(t("shared.order_no"), (p) => p.po_number, onOpen),
        text("supplier", t("shared.supplier"), (p) => p.supplier?.name, { wide: true, cellClassName: "font-medium break-words", cell: (p) => <>{p.supplier?.name || "—"}
          {isImport(p) && scope !== "import" && <Badge variant="outline" className="ml-1.5 border-info/40 text-xs text-info">{t("transactions.import")}</Badge>}</> }),
        amount("total", t("shared.total"), (p) => p.total),
        statusColumn(t("shared.status")),
        { key: "lines", label: t("shared.lines"), text: (p) => String(p.lines?.length ?? 0), sort: (p) => p.lines?.length ?? 0, cell: (p) => t("transactions.line", { count: p.lines?.length ?? 0 }) },
        day("date", t("shared.date"), (p) => p.order_date),
        ...importColumns,
        actionsColumn(t("shared.actions"), (p) => { const left = linesToReceive(p.id, p.lines ?? [], receipts, returnLines); return <>
          <Button size="sm" variant="ghost" className="text-xs" onClick={(event) => onOpen(p, event.currentTarget)}>{t("transactions.view")}</Button>
          <ProcurementLifecycleActions docType="PO" doc={p} approvals={approvals} onEdit={(trigger) => onEdit(p, trigger)} />
          {canReceive && isReceivable(p.status) && left.some((l) => l.remaining > 0)
            && <Button size="sm" variant="outline" className="text-xs" onClick={(event) => onReceive(p, event.currentTarget)}>{t("transactions.receive")}</Button>}
          <PurchaseRemainder po={p} lines={left} />
        </>; }),
      ]}
      tools={(all) => <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
        all.map((p) => ({ numero: p.po_number, fournisseur: p.supplier?.name ?? "", date: p.order_date, total: p.total, statut: purchaseStatus(p.status), lignes: p.lines?.length ?? 0 })),
        [{ key: "numero", header: t("shared.order_no") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.date") }, { key: "total", header: t("shared.total") },
          { key: "statut", header: t("shared.status") }, { key: "lignes", header: t("shared.lines") }], "commandes")}>{t("shared.export")}</ExportMenu>}
      total={(all) => <TotalBar testId="purchase-orders-total" label={t("shared.total")} values={[[t("transactions.total_excl_vat_2"), `${fmt(all.reduce((s, p) => s + Number(p.total ?? 0), 0))} ${base}`]]} />} />
  </CardContent></Card>;
}

export function ReceiptList({ rows, loading, canReceive, canReturn, validating, onOpen, onReturn, onValidate }: {
  rows: any[]; loading: boolean; canReceive: boolean; canReturn: boolean; validating: boolean; onOpen: Open; onReturn: Edit; onValidate: (id: string) => void;
}) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const [search, setSearch] = useState("");
  const shown = useMemo(() => rows.filter((g) => matchesText(search, [g.gr_number, g.po?.po_number, g.po?.supplier?.name])), [rows, search]);
  return <Card className="border-border"><CardContent className="p-0">
    <ListSearch value={search} onChange={setSearch} label={t("lists.search_receipt")} />
    <LedgerList<any> id="purchase-receipts" rows={shown} scope={search} rowKey={rowId} rowTestId="purchase-receipt-row" label={t("transactions.purchase_receipts")} onRow={(g) => onOpen(g)}
      empty={loading ? t("shared.loading") : rows.length ? t("lists.no_match") : t("transactions.no_receipts")}
      columns={[
        numberColumn(t("transactions.receipt_no"), (g) => g.gr_number, onOpen),
        text("order", t("shared.order"), (g) => g.po?.po_number, { cellClassName: "font-mono" }),
        text("supplier", t("shared.supplier"), (g) => g.po?.supplier?.name, { wide: true, cellClassName: "font-medium break-words" }),
        day("date", t("shared.date"), (g) => g.receipt_date),
        { key: "lines", label: t("shared.lines"), text: (g) => String(g.lines?.length ?? 0), sort: (g) => g.lines?.length ?? 0, cell: (g) => t("transactions.line", { count: g.lines?.length ?? 0 }) },
        statusColumn(t("shared.status")),
        actionsColumn(t("shared.actions"), (g) => <>
          <Button size="sm" variant="ghost" className="text-xs" onClick={(event) => onOpen(g, event.currentTarget)}>{t("transactions.view")}</Button>
          {g.status === "completed" && canReturn && <Button size="sm" variant="ghost" className="text-xs" onClick={(event) => onReturn(g, event.currentTarget)}>{t("shared.return")}</Button>}
          {g.status === "pending" && canReceive && <Button size="sm" variant="ghost" className="text-xs text-success" disabled={validating} onClick={() => onValidate(g.id)}>{t("transactions.validate_receipt")}</Button>}
        </>),
      ]}
      tools={(all) => <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="btn-export-csv" onPick={(f) => exportTable(f,
        all.map((g) => ({ numero: g.gr_number, commande: g.po?.po_number ?? "", fournisseur: g.po?.supplier?.name ?? "", date: g.receipt_date, statut: purchaseStatus(g.status), lignes: g.lines?.length ?? 0 })),
        [{ key: "numero", header: t("transactions.receipt_no") }, { key: "commande", header: t("shared.order") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "date", header: t("shared.date") },
          { key: "statut", header: t("shared.status") }, { key: "lignes", header: t("shared.lines") }], "receptions")}>{t("shared.export")}</ExportMenu>} />
  </CardContent></Card>;
}
