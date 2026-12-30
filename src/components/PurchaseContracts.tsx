import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Plus, Trash2 } from "lucide-react";
import { DocumentDetail, documentFileName } from "@/components/DocumentDetail";
import { ExportMenu } from "@/components/ExportMenu";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { StatusBadge } from "@/components/StatusBadge";
import { amount, day, LedgerList, quantity, text } from "@/components/ledger-grid";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { rowButton, useAddress } from "@/hooks/use-address";
import { useDocumentItems } from "@/hooks/use-document-item-price";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { useContractAction, usePurchaseContractDetail, usePurchaseContractLines, usePurchaseContracts } from "@/hooks/use-purchase-contracts";
import { appConfirm } from "@/lib/app-dialogs";
import { dateFr } from "@/lib/document-pdf";
import { factorLabel } from "@/lib/item-units";
import { formatDateTime, formatNumber, localIsoDate } from "@/lib/locale-format";
import {
  CONTRACT_STATE, contractChanges, contractInput, contractIssue, decidesOwnContract, draftFromContract, emptyContractLine, newContract,
  type ContractChange, type ContractInputLine, type DraftContract, type DraftContractLine, type PurchaseContract, type PurchaseContractEvent, type PurchaseContractLine, type PurchaseContractOrder,
} from "@/lib/purchase-contracts";
import { purchaseStatus } from "@/lib/purchase-status";
import { matchesText } from "@/lib/search-text";
import { exportTable } from "@/lib/table-export";

/*
 * Contrats-cadres fournisseurs (V653, V654 ; SAP contrat à quantité ou à valeur). Le prix convenu passe dans les
 * commandes tout seul ; un contrat en cours ne se modifie que par un avenant approuvé.
 */
type Supplier = { id: string; name: string; status?: string | null; currency?: string | null };
const fmt = (n: unknown) => formatNumber(Number(n ?? 0), { maximumFractionDigits: 6 });
const FIELD = "h-11 min-w-0 w-full text-base sm:h-9 sm:text-sm";
const SELECT = `${FIELD} rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;

function Failure({ error, retry }: { error: Error | null; retry: () => void }) {
  const { t } = useTranslation("procurement");
  return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">
    <span className="min-w-0 break-words">{error?.message || t("shared.loading_unavailable")}</span>
    <Button size="sm" variant="outline" className="max-md:min-h-11" onClick={retry}>{t("common:actions.retry")}</Button></AlertDescription></Alert>;
}

function Field({ id, label, help, children }: { id: string; label: string; help?: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5"><Label htmlFor={id} className="text-xs">{label}</Label>{children}{help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}</div>;
}

function StateBadge({ contract }: { contract: PurchaseContract }) {
  const { t } = useTranslation("procurement");
  return <span className="flex flex-wrap gap-1"><StatusBadge status={CONTRACT_STATE[contract.state].tone} label={CONTRACT_STATE[contract.state].label} />
    {contract.pending_change && <StatusBadge status="warning" label={t("contracts.amendment_pending")} />}</span>;
}

export function PurchaseContractsPanel({ suppliers, start, onStarted }: { suppliers: Supplier[]; start?: Partial<DraftContract> | null; onStarted?: () => void }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const contracts = usePurchaseContracts();
  const permissions = useMyAccess().data?.permissions ?? [];
  const canWrite = permissions.includes("procurement.contract");
  const [address, setAddress] = useAddress();
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState<Partial<DraftContract> | null>(start ?? null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => { if (start) { setCreating(start); onStarted?.(); } }, [start, onStarted]);
  const rows = contracts.data ?? [];
  const current = rows.find((c) => c.id === address.get("contract"));
  const open = (id: string, from: HTMLElement | null) => { trigger.current = from; setAddress({ contract: id }); };
  const shown = rows.filter((c) => matchesText(search, [c.contract_number, c.title, c.supplier_name]));

  return <div className="min-w-0 space-y-4" data-testid="contracts-panel">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">{t("contracts.intro")}</p>
      {canWrite && <Button ref={createTrigger} size="sm" className="min-h-11 gap-2" onClick={() => setCreating({})}><Plus className="size-4" aria-hidden />{t("contracts.new")}</Button>}
    </div>
    <MissingDocument requested={address.get("contract")} found={!!current} reading={contracts.isPending || contracts.isFetching || contracts.isError} />
    {contracts.isError ? <Failure error={contracts.error} retry={() => void contracts.refetch()} /> : <div className="rounded-lg border bg-card">
      <ListSearch value={search} onChange={setSearch} label={t("contracts.search")} />
      <LedgerList<PurchaseContract> id="purchase-contracts" rows={shown} scope={search} rowKey={(c) => c.id} rowTestId="contract-row" label={t("contracts.title")} onRow={(c) => open(c.id, rowButton(c.contract_number))}
        empty={contracts.isPending ? t("shared.loading") : rows.length ? t("lists.no_match") : t("contracts.empty")} columns={[
          { key: "number", label: t("contracts.number"), kind: "primary", text: (c) => c.contract_number,
            cell: (c) => <Button variant="link" size="sm" className="h-auto min-h-11 px-0 font-mono md:min-h-0" onClick={(e) => { e.stopPropagation(); open(c.id, e.currentTarget); }}>{c.contract_number}</Button> },
          text("title", t("contracts.title_field"), (c) => c.title, { cellClassName: "break-words" }),
          text("supplier", t("shared.supplier"), (c) => c.supplier_name, { filter: "values", cellClassName: "break-words" }),
          day("from", t("contracts.valid_from"), (c) => c.valid_from),
          day("to", t("contracts.valid_to"), (c) => c.valid_to),
          { key: "limit", label: t("contracts.amount_limit"), headClassName: "text-right", cellClassName: "text-right tabular-nums", text: (c) => (c.amount_limit == null ? "" : `${fmt(c.amount_limit)} ${c.currency}`), sort: (c) => c.amount_limit, cell: (c) => (c.amount_limit == null ? "—" : `${fmt(c.amount_limit)} ${c.currency}`) },
          { key: "used", label: t("contracts.used_pct"), headClassName: "text-right", cellClassName: "text-right tabular-nums", text: (c) => (c.used_pct == null ? "" : `${fmt(c.used_pct)} %`), sort: (c) => c.used_pct, cell: (c) => (c.used_pct == null ? "—" : `${fmt(c.used_pct)} %`) },
          { key: "state", label: t("shared.status"), filter: "values", text: (c) => CONTRACT_STATE[c.state].label, cell: (c) => <StateBadge contract={c} /> },
        ]}
        tools={(all) => <ExportMenu size="sm" variant="outline" className="px-2 text-xs" disabled={!all.length} onPick={(format) => exportTable(format,
          all.map((c) => ({ ...c, state_label: CONTRACT_STATE[c.state].label })), [{ key: "contract_number", header: t("contracts.number") }, { key: "title", header: t("contracts.title_field") },
            { key: "supplier_name", header: t("shared.supplier") }, { key: "valid_from", header: t("contracts.valid_from") }, { key: "valid_to", header: t("contracts.valid_to") }, { key: "currency", header: t("transactions.currency") },
            { key: "amount_limit", header: t("contracts.amount_limit") }, { key: "ordered_amount", header: t("contracts.ordered_amount") }, { key: "remaining_amount", header: t("contracts.remaining_amount") },
            { key: "used_pct", header: t("contracts.used_pct") }, { key: "state_label", header: t("shared.status") }], "contrats-fournisseurs", t("contracts.title"))}>{t("shared.export")}</ExportMenu>} />
    </div>}
    {current && <Dialog open onOpenChange={(o) => { if (!o) setAddress({ contract: null }); }}><SidePanelContent size="wide" readOnly returnFocusRef={trigger} data-testid="contract-detail">
      <ContractDetail key={current.id} contract={current} suppliers={suppliers} permissions={permissions} onDeleted={() => setAddress({ contract: null })} /></SidePanelContent></Dialog>}
    {creating && <ContractEditor suppliers={suppliers} start={creating} returnFocusRef={createTrigger} onClose={(id) => { setCreating(null); if (id) open(id, createTrigger.current); }} />}
  </div>;
}

/** Motif demandé avant une décision : fenêtre courte. */
function ReasonDialog({ title, help, action, pending, onSubmit, onClose, returnFocusRef }: { title: string; help: string; action: string; pending: boolean; onSubmit: (reason: string) => void; onClose: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
  const { t } = useTranslation("procurement");
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}><DialogContent className="max-w-md" returnFocusRef={returnFocusRef}>
    <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle><DialogDescription className="text-xs">{help}</DialogDescription></DialogHeader>
    <Field id="contract-reason" label={t("shared.reason_required")}><Textarea id="contract-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    <DialogFooter><Button size="sm" variant="outline" onClick={onClose}>{t("lifecycle.back")}</Button><Button size="sm" disabled={!reason.trim() || pending} onClick={() => onSubmit(reason.trim())}>{action}</Button></DialogFooter>
  </DialogContent></Dialog>;
}

function Changes({ rows }: { rows: ContractChange[] }) {
  const { t } = useTranslation("procurement");
  if (!rows.length) return <p className="text-xs text-muted-foreground">{t("contracts.no_change")}</p>;
  return <Table aria-label={t("contracts.changes")} className="text-xs" mobileColumns={[{ label: t("contracts.change"), kind: "primary" }, { label: t("contracts.before") }, { label: t("contracts.after") }]}>
    <TableHeader><TableRow><TableHead>{t("contracts.change")}</TableHead><TableHead>{t("contracts.before")}</TableHead><TableHead>{t("contracts.after")}</TableHead></TableRow></TableHeader>
    <TableBody>{rows.map((c, i) => <TableRow key={i} data-testid="contract-change"><TableCell className="break-words">{c.label}</TableCell><TableCell className="tabular-nums">{c.before}</TableCell><TableCell className="font-medium tabular-nums">{c.after}</TableCell></TableRow>)}</TableBody>
  </Table>;
}

function ContractDetail({ contract: c, suppliers, permissions, onDeleted }: { contract: PurchaseContract; suppliers: Supplier[]; permissions: string[]; onDeleted: () => void }) {
  const { t } = useTranslation("procurement");
  const { user } = useAuth();
  const { data: settings } = useProcurementSettings();
  const { lines, orders, events } = usePurchaseContractDetail(c.id);
  const submit = useContractAction("submit", t("contracts.submitted"));
  const decide = useContractAction("decide", t("contracts.decided"));
  const close = useContractAction("close", t("contracts.closed_ok"));
  const remove = useContractAction("delete", t("contracts.deleted"));
  const [mode, setMode] = useState<null | "edit" | "reject" | "close">(null);
  const trigger = useRef<HTMLElement | null>(null);
  const start = (next: "edit" | "reject" | "close", el: HTMLElement) => { trigger.current = el; setMode(next); };
  const canWrite = permissions.includes("procurement.contract");
  const waits = c.status === "submitted" || !!c.pending_change;
  const own = decidesOwnContract(c, user?.id, settings?.approval_separation);
  const canDecide = waits && permissions.includes("procurement.contract_approve");
  const rows = lines.data ?? [];
  const input = draftFromContract(c, rows);
  const items = useDocumentItems("procurement").query.data;
  const unitOf = (l: ContractInputLine) => { const item = items?.find((i) => i.id === l.item_id); return l.unit_code ?? (l.unit_id ? item?.units?.find((u) => u.id === l.unit_id)?.code : item?.unit) ?? ""; };
  const changes = c.pending_change ? contractChanges({ ...contractInput(input), lines: rows }, c.pending_change, fmt, dateFr, unitOf) : [];
  const title = t("contracts.document_title", { number: c.contract_number });
  const btn = "max-md:min-h-11";

  return <>
    <DialogHeader>
      <div className="flex flex-wrap items-center gap-2 pr-10"><DialogTitle className="min-w-0 break-words">{c.contract_number} · {c.title}</DialogTitle><StateBadge contract={c} /></div>
      <DialogDescription className="text-xs">{t("contracts.version_of", { version: c.version, supplier: c.supplier_name ?? "—" })}</DialogDescription>
    </DialogHeader>
    <div className="flex flex-wrap items-center gap-2" data-testid="contract-actions">
      {canWrite && c.status === "draft" && <>
        <Button size="sm" className={btn} disabled={submit.isPending} onClick={() => submit.mutate({ _id: c.id })}>{t("lifecycle.submit_for_approval")}</Button>
        <Button size="sm" variant="outline" className={btn} disabled={!lines.isSuccess} onClick={(e) => start("edit", e.currentTarget)}>{t("lifecycle.edit")}</Button>
        <Button size="sm" variant="ghost" className={btn} disabled={remove.isPending} onClick={() => void appConfirm(t("contracts.delete_question")).then((yes) => { if (yes) remove.mutate({ _id: c.id }, { onSuccess: onDeleted }); })}>{t("shared.delete")}</Button></>}
      {canDecide && !own && <><Button size="sm" className={btn} disabled={decide.isPending} onClick={() => decide.mutate({ _id: c.id, _approve: true, _comment: null })}>{t("shared.approve")}</Button>
        <Button size="sm" variant="outline" className={btn} onClick={(e) => start("reject", e.currentTarget)}>{t("shared.reject")}</Button></>}
      {canWrite && c.status === "active" && <>
        {!c.pending_change && <Button size="sm" variant="outline" className={btn} disabled={!lines.isSuccess} onClick={(e) => start("edit", e.currentTarget)}>{t("contracts.amend")}</Button>}
        <Button size="sm" variant="ghost" className={btn} onClick={(e) => start("close", e.currentTarget)}>{t("contracts.close")}</Button></>}
      {waits && (own || !canDecide) && <p className="text-xs text-muted-foreground">{t(own && canDecide ? "contracts.other_person" : "contracts.awaiting")}</p>}
    </div>
    {c.pending_change && <section className="space-y-2 rounded-md border border-warning/50 p-3" data-testid="contract-pending">
      <h3 className="text-sm font-semibold">{t("contracts.pending_title")}</h3>
      <p className="text-xs text-muted-foreground">{t("contracts.pending_help", { reason: c.pending_reason ?? "—" })}</p><Changes rows={changes} /></section>}
    {lines.isError ? <Failure error={lines.error} retry={() => void lines.refetch()} /> : <DocumentDetail title={title} fileName={documentFileName(title)} emptyLines={lines.isPending ? t("shared.loading") : undefined}
      attachments={{ docType: "purchase_contract", docId: c.id }}
      header={[[t("shared.supplier"), c.supplier_name], [t("contracts.title_field"), c.title], [t("contracts.validity"), t("contracts.period", { from: dateFr(c.valid_from), to: dateFr(c.valid_to) })],
        [t("contracts.amount_limit"), c.amount_limit == null ? t("contracts.no_limit") : `${fmt(c.amount_limit)} ${c.currency}`], [t("contracts.version"), String(c.version)], [t("contracts.conditions"), c.conditions || "—"]]}
      columns={[{ label: t("shared.description") }, { label: t("contracts.unit") }, { label: t("contracts.price_in", { currency: c.currency }), align: "right" }, { label: t("contracts.target"), align: "right" }]}
      rows={rows.map((l) => [l.description, l.unit_code ?? "—", fmt(l.unit_price), l.target_quantity == null ? t("contracts.free_quantity") : fmt(l.target_quantity)])}
      footer={[[t("shared.lines"), String(rows.length)]]}
      print={{ currency: c.currency, amountInWords: false, bankDetails: false, draft: ["draft", "submitted"].includes(c.status),
        signatures: settings?.print_signatures === false ? undefined : [t("contracts.sign_company"), t("contracts.sign_supplier")] }} />}
    {c.status !== "draft" && <section className="space-y-2" data-testid="contract-usage">
      <h3 className="text-sm font-semibold">{t("contracts.usage")}</h3>
      <p className="text-xs text-muted-foreground">{t("contracts.usage_help")}</p>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {([[t("contracts.ordered_amount"), `${fmt(c.ordered_amount)} ${c.currency}`], [t("contracts.pending_amount"), `${fmt(c.pending_amount)} ${c.currency}`],
          [t("contracts.remaining_amount"), c.remaining_amount == null ? t("contracts.no_limit") : `${fmt(c.remaining_amount)} ${c.currency}`], [t("contracts.used_pct"), c.used_pct == null ? "—" : `${fmt(c.used_pct)} %`]] as const)
          .map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}</dl>
      <LedgerList<PurchaseContractLine> id="contract-lines" rows={rows} rowKey={(l) => l.id} rowTestId="contract-usage-row" label={t("contracts.usage")} empty={t("shared.loading")} columns={[
        text("item", t("shared.description"), (l) => l.description, { kind: "primary" }), text("unit", t("contracts.unit"), (l) => l.unit_code),
        quantity("ordered", t("contracts.ordered"), (l) => l.ordered_quantity), quantity("pending", t("contracts.pending"), (l) => l.pending_quantity),
        quantity("remaining", t("contracts.remaining"), (l) => l.remaining_quantity ?? 0, { cell: (l) => (l.remaining_quantity == null ? t("contracts.free_quantity") : fmt(l.remaining_quantity)) }),
        quantity("used", t("contracts.used_pct"), (l) => l.used_pct ?? 0, { cell: (l) => (l.used_pct == null ? "—" : `${fmt(l.used_pct)} %`) })]} />
    </section>}
    {c.status !== "draft" && <section className="space-y-2"><h3 className="text-sm font-semibold">{t("contracts.orders")}</h3>
      {orders.isError ? <Failure error={orders.error} retry={() => void orders.refetch()} /> : <LedgerList<PurchaseContractOrder> id="contract-orders" rows={orders.data ?? []} rowKey={(o) => o.po_line_id} rowTestId="contract-order-row" label={t("contracts.orders")}
        empty={orders.isPending ? t("shared.loading") : t("contracts.no_orders")} columns={[
          { key: "number", label: t("shared.order_no"), kind: "primary", text: (o) => o.po_number, cell: (o) => <Link className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline md:min-h-0" to={`/procurement/transactions?tab=po&po=${o.po_id}`}>{o.po_number}</Link> },
          day("date", t("shared.date"), (o) => o.order_date), text("item", t("shared.description"), (o) => o.description), quantity("quantity", t("shared.quantity"), (o) => o.quantity),
          amount("amount", t("shared.amount_2", { base: c.currency }), (o) => Number(o.amount)), text("status", t("shared.status"), (o) => purchaseStatus(o.status), { filter: "values" })]} />}</section>}
    <section className="space-y-2"><h3 className="text-sm font-semibold">{t("contracts.history")}</h3>
      {events.isError ? <Failure error={events.error} retry={() => void events.refetch()} /> : <ol className="space-y-2 text-xs" data-testid="contract-history">{(events.data ?? []).map((e) => <HistoryItem key={e.id} event={e} currency={c.currency} />)}</ol>}</section>
    {mode === "edit" && <ContractEditor suppliers={suppliers} contract={c} start={input} returnFocusRef={trigger} onClose={() => setMode(null)} />}
    {mode === "reject" && <ReasonDialog title={t("contracts.reject_title", { number: c.contract_number })} help={t("contracts.reject_help")} action={t("shared.reject")} pending={decide.isPending} returnFocusRef={trigger}
      onClose={() => setMode(null)} onSubmit={(reason) => decide.mutate({ _id: c.id, _approve: false, _comment: reason }, { onSuccess: () => setMode(null) })} />}
    {mode === "close" && <ReasonDialog title={t("contracts.close_title", { number: c.contract_number })} help={t("contracts.close_help")} action={t("contracts.close")} pending={close.isPending} returnFocusRef={trigger}
      onClose={() => setMode(null)} onSubmit={(reason) => close.mutate({ _id: c.id, _reason: reason }, { onSuccess: () => setMode(null) })} />}
  </>;
}

/** Une décision du journal ; un avenant garde la version qu'il a remplacée, prix compris. */
function HistoryItem({ event: e, currency }: { event: PurchaseContractEvent; currency: string }) {
  const { t } = useTranslation("procurement");
  return <li className="rounded-md border border-border p-2">
    <p><span className="font-medium">{t(`contracts.event_${e.event}`)}</span> · {t("contracts.version_n", { version: e.version })} · {formatDateTime(e.created_at)}{e.author_name ? ` · ${e.author_name}` : ""}</p>
    {e.reason && <p className="break-words text-muted-foreground">{e.reason}</p>}
    {e.previous && <details className="mt-1"><summary className="min-h-11 cursor-pointer py-3 text-primary md:min-h-0 md:py-0">{t("contracts.previous_version")}</summary>
      <ul className="mt-1 space-y-0.5 text-muted-foreground"><li>{t("contracts.period", { from: dateFr(e.previous.valid_from), to: dateFr(e.previous.valid_to) })}{e.previous.amount_limit != null ? ` · ${fmt(e.previous.amount_limit)} ${currency}` : ""}</li>
        {(e.previous.lines ?? []).map((l, i) => <li key={i}>{l.description} : {fmt(l.unit_price)} {currency}{l.unit_code ? ` / ${l.unit_code}` : ""}{l.target_quantity != null ? ` · ${fmt(l.target_quantity)}` : ""}</li>)}</ul></details>}
  </li>;
}

function ContractEditor({ suppliers, contract, start, returnFocusRef, onClose }: { suppliers: Supplier[]; contract?: PurchaseContract; start: Partial<DraftContract>; returnFocusRef: RefObject<HTMLElement | null>; onClose: (id?: string) => void }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  const items = useDocumentItems("procurement").query;
  const amending = contract?.status === "active";
  const save = useContractAction("save", t(amending ? "contracts.amendment_sent" : "contracts.saved"));
  const [draft, setDraft] = useState<DraftContract>(() => newContract(localIsoDate(), start));
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<DraftContract>) => setDraft((d) => ({ ...d, ...patch }));
  const setLine = (i: number, patch: Partial<DraftContractLine>) => setDraft((d) => ({ ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const currency = draft.currency || base;
  const submit = () => {
    const issue = contractIssue(draft, amending);
    setError(issue);
    if (!issue) save.mutate({ _id: contract?.id ?? null, _data: contractInput({ ...draft, currency }, contract?.version) }, { onSuccess: (id) => onClose(id ?? contract?.id) });
  };
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}><SidePanelContent size="document" returnFocusRef={returnFocusRef} data-testid="contract-editor">
    <DialogHeader><DialogTitle className="break-words">{contract ? t(amending ? "contracts.amend_title" : "contracts.edit_title", { number: contract.contract_number }) : t("contracts.new")}</DialogTitle>
      <DialogDescription className="text-xs">{t(amending ? "contracts.amend_help" : "contracts.editor_help")}</DialogDescription></DialogHeader>
    <div className="min-w-0 space-y-4">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field id="contract-supplier" label={t("shared.supplier")}><select id="contract-supplier" className={SELECT} disabled={amending} value={draft.supplier_id}
          onChange={(e) => set({ supplier_id: e.target.value, ...(contract ? {} : { currency: suppliers.find((s) => s.id === e.target.value)?.currency ?? "" }) })}>
          <option value="">{t("shared.select")}</option>{suppliers.filter((s) => s.status !== "inactive" || s.id === draft.supplier_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field id="contract-title" label={t("contracts.title_field")}><Input id="contract-title" className={FIELD} value={draft.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field id="contract-from" label={t("contracts.valid_from")}><Input id="contract-from" type="date" className={FIELD} value={draft.valid_from} onChange={(e) => set({ valid_from: e.target.value })} /></Field>
        <Field id="contract-to" label={t("contracts.valid_to")}><Input id="contract-to" type="date" min={draft.valid_from} className={FIELD} value={draft.valid_to} onChange={(e) => set({ valid_to: e.target.value })} /></Field>
        <Field id="contract-currency" label={t("transactions.currency")}><select id="contract-currency" className={SELECT} disabled={amending} value={currency} onChange={(e) => set({ currency: e.target.value })}>
          {currencyChoices(base, rates, currency).map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
        <Field id="contract-limit" label={t("contracts.amount_limit_optional", { currency })} help={t("contracts.amount_limit_help")}><Input id="contract-limit" inputMode="decimal" aria-describedby="contract-limit-help" className={`${FIELD} text-right`} value={draft.amount_limit} onChange={(e) => set({ amount_limit: e.target.value })} /></Field>
      </div>
      <fieldset className="min-w-0 space-y-3"><legend className="text-sm font-semibold">{t("shared.lines")}</legend>
        {items.isError && <Failure error={items.error as Error} retry={() => void items.refetch()} />}
        {draft.lines.map((l, i) => {
          const item = items.data?.find((x) => x.id === l.item_id);
          const n = i + 1;
          return <div key={i} className="grid min-w-0 gap-3 rounded-md border border-border p-3 sm:grid-cols-12" data-testid="contract-line">
            <div className="sm:col-span-5"><Field id={`contract-item-${i}`} label={t("contracts.item_line", { line: n })}><select id={`contract-item-${i}`} className={SELECT} value={l.item_id ?? ""} onChange={(e) => {
              const next = items.data?.find((x) => x.id === e.target.value);
              setLine(i, { item_id: next?.id ?? null, unit_id: next?.units?.find((u) => u.purchase_default)?.id ?? null, description: next?.name ?? l.description });
            }}><option value="">{t("lines.free_line_no_item")}</option>{l.item_id && !item && <option value={l.item_id}>{l.description || t("lines.linked_item")}</option>}
              {items.data?.map((x) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></Field></div>
            <div className="sm:col-span-7"><Field id={`contract-label-${i}`} label={t("lines.description_line", { line: n })}><Input id={`contract-label-${i}`} className={FIELD} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></Field></div>
            <div className="sm:col-span-4"><Field id={`contract-unit-${i}`} label={t("contracts.unit_line", { line: n })}><select id={`contract-unit-${i}`} className={SELECT} disabled={!item} value={l.unit_id ?? ""} onChange={(e) => setLine(i, { unit_id: e.target.value || null })}>
              <option value="">{item?.unit ?? "—"}</option>{l.unit_id && !item?.units?.some((u) => u.id === l.unit_id) && <option value={l.unit_id}>{t("contracts.unit")}</option>}
              {item?.units?.map((u) => <option key={u.id} value={u.id}>{factorLabel({ ...u, unit: { code: u.code } }, item.unit ?? "")}</option>)}</select></Field></div>
            <div className="sm:col-span-4"><Field id={`contract-price-${i}`} label={t("contracts.price_line", { line: n, currency })}><Input id={`contract-price-${i}`} inputMode="decimal" className={`${FIELD} text-right`} value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} /></Field></div>
            <div className="sm:col-span-3"><Field id={`contract-target-${i}`} label={t("contracts.target_line", { line: n })}><Input id={`contract-target-${i}`} inputMode="decimal" className={`${FIELD} text-right`} value={l.target_quantity} onChange={(e) => setLine(i, { target_quantity: e.target.value })} /></Field></div>
            <div className="flex items-end justify-end sm:col-span-1"><Button type="button" size="sm" variant="ghost" className="min-h-11 min-w-11 sm:min-h-9 sm:min-w-9" disabled={draft.lines.length === 1} aria-label={t("lines.remove_line", { line: n })}
              onClick={() => set({ lines: draft.lines.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button></div>
          </div>;
        })}
        <p className="text-xs text-muted-foreground">{t("contracts.target_help")}</p>
        <Button type="button" size="sm" variant="outline" className="max-md:min-h-11 gap-1" onClick={() => set({ lines: [...draft.lines, emptyContractLine()] })}><Plus className="size-3.5" aria-hidden />{t("lines.add_a_line")}</Button>
      </fieldset>
      <Field id="contract-conditions" label={t("contracts.conditions")}><Textarea id="contract-conditions" rows={3} value={draft.conditions} onChange={(e) => set({ conditions: e.target.value })} /></Field>
      {amending && <Field id="contract-amend-reason" label={t("contracts.amend_reason")}><Textarea id="contract-amend-reason" rows={2} value={draft.reason} onChange={(e) => set({ reason: e.target.value })} /></Field>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
    <DialogFooter><Button size="sm" variant="outline" onClick={() => onClose()}>{t("common:actions.cancel")}</Button>
      <Button size="sm" disabled={save.isPending} onClick={submit}>{t(amending ? "contracts.send_amendment" : "common:actions.save")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}

/** Dans une commande : ce que les contrats du fournisseur laissent encore commander, à reprendre d'un clic. */
export function SupplierContractLines({ supplierId, date, currency, onAdd }: { supplierId: string; date: string; currency: string; onAdd: (line: PurchaseContractLine, contract: PurchaseContract) => void }) {
  const { t } = useTranslation("procurement");
  const contracts = usePurchaseContracts(Boolean(supplierId));
  const valid = (contracts.data ?? []).filter((c) => c.status === "active" && c.supplier_id === supplierId && c.valid_from <= date && c.valid_to >= date && c.currency === currency);
  if (!supplierId || !valid.length) return null;
  return <details className="rounded-md border border-border p-3" data-testid="po-contracts"><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium md:min-h-0 md:py-0">{t("contracts.in_order", { count: valid.length })}</summary>
    <div className="mt-3 space-y-4">{valid.map((c) => <ContractLinesToOrder key={c.id} contract={c} onAdd={(line) => onAdd(line, c)} />)}</div></details>;
}

function ContractLinesToOrder({ contract: c, onAdd }: { contract: PurchaseContract; onAdd: (line: PurchaseContractLine) => void }) {
  const { t } = useTranslation("procurement");
  const lines = usePurchaseContractLines(c.id);
  if (lines.isError) return <Failure error={lines.error} retry={() => void lines.refetch()} />;
  return <section className="space-y-2"><p className="text-xs font-medium">{c.contract_number} · {c.title} · {t("contracts.until", { date: dateFr(c.valid_to) })}{c.remaining_amount != null ? ` · ${t("contracts.amount_left", { amount: `${fmt(c.remaining_amount)} ${c.currency}` })}` : ""}</p>
    <ul className="space-y-1">{(lines.data ?? []).map((l) => <li key={l.id} className="flex flex-wrap items-center gap-2 text-xs">
      <span className="min-w-0 flex-1 basis-48 break-words">{l.description} : <span className="tabular-nums">{fmt(l.unit_price)} {c.currency}{l.unit_code ? ` / ${l.unit_code}` : ""}</span>
        {l.remaining_quantity != null && <span className="text-muted-foreground"> · {t("contracts.quantity_left", { quantity: fmt(l.remaining_quantity), unit: l.unit_code ?? "" })}</span>}</span>
      <Button type="button" size="sm" variant="outline" className="max-md:min-h-11" aria-label={t("contracts.add_line", { name: l.description })} onClick={() => onAdd(l)}>{t("shared.add")}</Button></li>)}</ul></section>;
}
