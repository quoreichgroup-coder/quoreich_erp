import { InviteToQuote } from "@/components/SupplierPortalAccess";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatNumber } from "@/lib/locale-format";
import { useMemo, useRef, useState, type RefObject } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { day, LedgerList, quantity, text } from "@/components/ledger-grid";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { rowButton, useAddress } from "@/hooks/use-address";
import { matchesText } from "@/lib/search-text";
import { ExportMenu } from "@/components/ExportMenu";
import { CurrencySelect, IncotermSelect } from "@/components/ReferenceSelects";
import { StatusBadge } from "@/components/StatusBadge";
import { useDocumentItems } from "@/hooks/use-document-item-price";
import { useMyAccess } from "@/hooks/use-my-access";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useProcurementSettings } from "@/hooks/use-procurement-data";
import { printNotes, printSignatures } from "@/lib/purchase-print";
import { useRfqAction, useRfqDetail, useRfqs, useRfqSettings } from "@/hooks/use-rfq";
import { exportTable } from "@/lib/table-export";
import { DocumentPrintButtons, documentFileName, exportDocument } from "@/components/DocumentDetail";
import { dateFr } from "@/lib/document-pdf";
import { measureLabel } from "@/lib/document-item-price";
import { ScoreBadge } from "@/components/SupplierScores";
import { useSupplierScores } from "@/hooks/use-purchase-contracts";
import { contractFromOffers, type DraftContract } from "@/lib/purchase-contracts";
import { awardIssues, defaultChoices, needsReason, RFQ_STATUS, type RfqChoice, type RfqOffer } from "@/lib/rfq";

const fmt = (n: unknown) => formatNumber(Number(n ?? 0));
const isoIn = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fieldClass = "h-11 min-w-0 w-full text-base sm:h-9 sm:text-sm";
const selectClass = `${fieldClass} rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;
// Lettre de consultation adressée à UN fournisseur : ni prix ni nom des autres fournisseurs consultés.
function rfqLetter(rfq: any, supplierName: string, lines: any[], settings: Record<string, unknown> | null = null) {
  const title = tr("procurement:rfq.request_for_quotation", { rfq_number: rfq.rfq_number });
  return {
    title, fileName: documentFileName(`${title} ${supplierName}`),
    header: [[tr("procurement:rfq.recipient"), supplierName], [tr("procurement:shared.subject"), rfq.title || "—"], [tr("procurement:rfq.date_sent"), rfq.sent_at ? dateFr(String(rfq.sent_at).slice(0, 10)) : "—"],
      [tr("procurement:rfq.reply_before"), rfq.response_due ? dateFr(rfq.response_due) : "—"]] as [string, string][],
    columns: [{ label: tr("procurement:shared.line") }, { label: tr("procurement:rfq.description") }, { label: tr("procurement:shared.quantity"), align: "right" as const }, { label: tr("procurement:rfq.proposed_unit_price_excl_vat"), align: "right" as const }, { label: tr("procurement:rfq.lead_time_days"), align: "right" as const }],
    rows: lines.map((l) => [String(l.line_no), String(l.description ?? ""), measureLabel(l, fmt), "", ""]),
    footer: [[tr("procurement:rfq.lines_requested"), String(lines.length)]] as [string, string][],
    amountInWords: false, bankDetails: false, draft: rfq.status === "draft" || rfq.status === "cancelled",
    notes: printNotes(settings, "rfq", rfq.notes,
      tr("procurement:rfq.please_send_us_your_quotation")),
    signatures: printSignatures(settings, "rfq"),
  };
}

/**
 * Tableau comparatif et attribution (pièce interne, jamais envoyée aux fournisseurs) : en-tête de la consultation,
 * une ligne par offre avec le rang et la décision (attribuée, ou proposée tant que la demande n'est pas attribuée),
 * pied = montant des offres retenues. Filigrane tant que l'attribution n'est pas faite.
 */
function rfqComparisonDocument(rfq: any, base: string, lines: any[], consulted: any[], offers: RfqOffer[], awards: any[], choices: Record<string, RfqChoice>, settings: Record<string, unknown> | null = null) {
  const title = tr("procurement:rfq.quotation_comparison", { rfq_number: rfq.rfq_number });
  const awarded = rfq.status === "awarded";
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const awardByLine = new Map(awards.map((a) => [a.rfq_line_id, a]));
  const retained = (o: RfqOffer) => awarded ? awardByLine.get(o.rfq_line_id)?.supplier_id === o.supplier_id : choices[o.rfq_line_id]?.supplier_id === o.supplier_id;
  const reason = (o: RfqOffer) => (awarded ? awardByLine.get(o.rfq_line_id)?.reason : choices[o.rfq_line_id]?.reason) || "";
  const kept = offers.filter(retained);
  const orders = [...new Set(awards.map((a) => a.po_number).filter(Boolean))].join(", ");
  return {
    title, fileName: documentFileName(title), orientation: "landscape" as const,
    header: [[tr("procurement:shared.subject"), rfq.title || "—"], [tr("procurement:shared.status"), RFQ_STATUS[rfq.status] ?? rfq.status],
      [tr("procurement:rfq.reply_due_on"), rfq.response_due ? dateFr(rfq.response_due) : "—"],
      [tr("procurement:rfq.suppliers_consulted"), String(consulted.length)], [tr("procurement:rfq.quotations_received"), String(consulted.filter((s) => s.status === "responded").length)],
      ...(orders ? [[tr("procurement:rfq.orders_created"), orders] as [string, string]] : [])] as [string, string][],
    columns: [{ label: tr("procurement:shared.line") }, { label: tr("procurement:rfq.description") }, { label: tr("procurement:shared.supplier") }, { label: tr("procurement:rfq.quoted_price"), align: "right" as const },
      { label: tr("procurement:rfq.price", { base }), align: "right" as const }, { label: tr("procurement:shared.amount_2", { base }), align: "right" as const }, { label: tr("procurement:rfq.lead_time") },
      { label: awarded ? tr("procurement:rfq.award") : tr("procurement:rfq.proposal") }, { label: tr("procurement:shared.reason") }],
    rows: offers.map((o) => [String(o.line_no), String(lineById.get(o.rfq_line_id)?.description ?? ""),
      `${o.supplier_name}${o.expired ? tr("procurement:rfq.quotation_expired") : ""}`, `${fmt(o.unit_price)} ${o.currency ?? base}`, fmt(o.unit_price_base),
      fmt(o.amount_base), o.lead_time_days != null ? tr("procurement:rfq.d", { lead_time_days: o.lead_time_days }) : "—", retained(o) ? (awarded ? tr("procurement:rfq.awarded") : tr("procurement:rfq.proposed")) : "", reason(o)]),
    footer: [[tr("procurement:rfq.lines_requested"), String(lines.length)], [tr("procurement:rfq.lines_covered"), String(new Set(kept.map((o) => o.rfq_line_id)).size)],
      [tr("procurement:rfq.amount_selected_quotations"), `${fmt(kept.reduce((t, o) => t + Number(o.amount_base), 0))} ${base}`, true]] as [string, string, boolean?][],
    currency: base, amountInWords: false, bankDetails: false, draft: !awarded,
    notes: tr("procurement:rfq.internal_document_comparison_todays_rate"),
    signatures: printSignatures(settings, "rfq_comparison"),
  };
}

const lineColumns: MobileTableColumn[] = lazyValue(() => [{ label: tr("procurement:shared.line") }, { label: tr("procurement:rfq.description"), kind: "primary" }, { label: tr("procurement:shared.quantity") }]);
const supplierColumns: MobileTableColumn[] = lazyValue(() => [{ label: tr("procurement:shared.supplier"), kind: "primary" }, { label: tr("procurement:rfq.quotation"), wide: true }, { label: tr("procurement:shared.actions"), kind: "actions" }]);
const offerColumns = (base: string): MobileTableColumn[] => [{ label: tr("procurement:shared.line") }, { label: tr("procurement:shared.supplier"), kind: "primary" }, { label: tr("procurement:rfq.quoted_price") }, { label: tr("procurement:rfq.price_2", { base }) }, { label: tr("procurement:rfq.amount", { base }) }, { label: tr("procurement:rfq.lead_time") }, { label: tr("procurement:rfq.selected"), wide: true }];

function ReadFailure({ error, label, retry }: { error: unknown; label: string; retry: () => void }) {
  const { t } = useTranslation("procurement");
  return <Alert variant="destructive"><AlertDescription className="space-y-2 break-words">
    <p>{error instanceof Error ? error.message : String((error as { message?: string })?.message ?? t("shared.loading_unavailable"))}</p>
    <Button variant="outline" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={retry}>{label}</Button>
  </AlertDescription></Alert>;
}

export function RfqPanel({ suppliers, requisitions, onContract }: { suppliers: any[]; requisitions: any[]; onContract?: (draft: Partial<DraftContract>) => void }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const rfqs = useRfqs();
  const perms = useMyAccess().data?.permissions ?? [];
  const canRfq = perms.includes("procurement.rfq");
  const [address, setAddress] = useAddress();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const createTrigger = useRef<HTMLButtonElement>(null);
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const list = rfqs.data ?? [];
  const current = list.find(r => r.id === address.get("rfq")) ?? null;
  const open = (id: string, trigger: HTMLButtonElement | null = null) => { detailTrigger.current = trigger; setAddress({ rfq: id }); };
  const shown = list.filter(r => matchesText(search, [r.rfq_number, r.title, r.pr_number]));
  return <div className="min-w-0 space-y-4" data-testid="rfq-panel">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">{t("rfq.consult_several_suppliers_compare_their")}</p>
      {canRfq && <Button ref={createTrigger} size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-2" onClick={() => setCreating(true)} data-testid="rfq-new"><Plus className="size-4 shrink-0" />{t("rfq.new_request_for_quotation")}</Button>}
    </div>
    <MissingDocument requested={address.get("rfq")} found={!!current} reading={rfqs.isPending || rfqs.isFetching || rfqs.isError} />
    {rfqs.isError ? <ReadFailure error={rfqs.error} label={t("rfq.retry_loading_requests_quotation")} retry={() => void rfqs.refetch()} /> : <div className="rounded-lg border bg-card">
      <ListSearch value={search} onChange={setSearch} label={t("lists.search_rfq")} />
      <LedgerList<any> id="rfqs" rows={shown} scope={search} rowKey={r => r.id} rowTestId="rfq-row" label={t("shared.requests_for_quotation")} onRow={r => open(r.id, rowButton(r.rfq_number))}
        empty={rfqs.isPending ? t("rfq.loading_requests_for_quotation") : list.length ? t("lists.no_match") : t("rfq.no_requests_for_quotation")}
        columns={[
          { key: "number", label: t("rfq.no"), kind: "primary", text: r => r.rfq_number, cell: r => <Button variant="link" size="sm" className="h-auto min-h-11 max-w-full justify-start whitespace-normal px-0 text-left font-mono md:min-h-0 md:whitespace-nowrap"
            onClick={event => { event.stopPropagation(); open(r.id, event.currentTarget); }}><span className="min-w-0 break-words">{r.rfq_number}</span></Button> },
          text("subject", t("shared.subject"), r => r.title, { wide: true, cellClassName: "break-words" }),
          text("requisition", t("shared.purchase_requisition"), r => r.pr_number, { cellClassName: "break-words" }),
          day("due", t("rfq.reply_due"), r => r.response_due),
          quantity("lines", t("shared.lines"), r => r.line_count),
          { key: "offers", label: t("rfq.quotations"), headClassName: "text-right", cellClassName: "tabular-nums md:text-right", text: r => `${r.response_count} / ${r.supplier_count}`, sort: r => r.response_count },
          { key: "status", label: t("shared.status"), filter: "values", text: r => RFQ_STATUS[r.status] ?? r.status, cell: r => <StatusBadge status={r.status} label={RFQ_STATUS[r.status] ?? r.status} /> },
        ]}
        tools={all => <ExportMenu size="sm" variant="outline" className="px-2 text-xs" aria-label={t("rfq.export_requests_for_quotation")} data-testid="rfq-export-csv" disabled={rfqs.isPending || !all.length}
          onPick={format => exportTable(format, all.map(r => ({ numero: r.rfq_number, objet: r.title, demande_achat: r.pr_number ?? "", reponse_attendue: r.response_due ?? "", lignes: r.line_count, offres: r.response_count, consultes: r.supplier_count, statut: RFQ_STATUS[r.status] ?? r.status })), [
            { key: "numero", header: t("rfq.no") }, { key: "objet", header: t("shared.subject") }, { key: "demande_achat", header: t("shared.purchase_requisition") }, { key: "reponse_attendue", header: t("rfq.reply_due") },
            { key: "lignes", header: t("shared.lines") }, { key: "offres", header: t("rfq.quotations") }, { key: "consultes", header: t("rfq.consulted") }, { key: "statut", header: t("shared.status") },
          ], "demandes-de-prix", t("shared.requests_for_quotation"))}>{t("shared.export")}</ExportMenu>} />
    </div>}
    {current && <Dialog open onOpenChange={o => { if (!o) setAddress({ rfq: null }); }}><SidePanelContent size="wide" readOnly returnFocusRef={detailTrigger}>
      <RfqDetail key={current.id} rfq={current} suppliers={suppliers} perms={perms} onContract={onContract} /></SidePanelContent></Dialog>}
    {creating && <CreateRfqDialog suppliers={suppliers} requisitions={requisitions} returnFocusRef={createTrigger} onClose={id => { setCreating(false); if (id) open(id, createTrigger.current); }} />}
  </div>;
}

function CreateRfqDialog({ suppliers, requisitions, returnFocusRef, onClose }: { suppliers: any[]; requisitions: any[]; returnFocusRef: RefObject<HTMLElement | null>; onClose: (id?: string) => void }) {
  const { t } = useTranslation("procurement");
  const create = useRfqAction("create_rfq", () => t("rfq.request_for_quotation_created"));
  const [title, setTitle] = useState("");
  const [pr, setPr] = useState("");
  const [due, setDue] = useState("");
  const [lines, setLines] = useState([{ item_id: "", description: "", quantity: "1" }]);
  const items = useDocumentItems("procurement").query.data ?? [];
  const [chosen, setChosen] = useState<string[]>([]);
  const approved = requisitions.filter(r => r.status === "approved" && !r.po_id);
  const active = suppliers.filter(s => s.status !== "inactive");
  const free = lines.filter(l => l.description.trim() && Number(l.quantity.replace(",", ".")) > 0);
  const submit = () => create.mutate({
    _title: title.trim() || null, _requisition: pr || null, _response_due: due || null,
    _lines: pr ? null : free.map(l => ({ item_id: l.item_id || null, description: l.description.trim(), quantity: Number(l.quantity.replace(",", ".")) })), _suppliers: chosen.length ? chosen : null,
  }, { onSuccess: (id: any) => onClose(String(id)) });
  return <Dialog open onOpenChange={o => { if (!o) onClose(); }}><SidePanelContent size="document" returnFocusRef={returnFocusRef}>
    <DialogHeader><DialogTitle>{t("rfq.new_request_for_quotation")}</DialogTitle><DialogDescription>{t("rfq.define_requirements_suppliers_consult")}</DialogDescription></DialogHeader>
    <div className="min-w-0 space-y-4 text-sm">
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5"><Label htmlFor="rfq-title">{t("shared.subject")}</Label><Input id="rfq-title" className={fieldClass} value={title} onChange={e => setTitle(e.target.value)} /></div>
        <div className="min-w-0 space-y-1.5"><Label htmlFor="rfq-due">{t("rfq.reply_due_on")}</Label><Input id="rfq-due" type="date" className={fieldClass} value={due} onChange={e => setDue(e.target.value)} /></div>
      </div>
      <div className="space-y-1.5"><Label htmlFor="rfq-pr">{t("rfq.approved_purchase_requisition_copies_lines")}</Label><select id="rfq-pr" className={selectClass} value={pr} onChange={e => setPr(e.target.value)}><option value="">{t("rfq.none_lines_entered_below")}</option>{approved.map(r => <option key={r.id} value={r.id}>{r.pr_number} · {r.description ?? ""}</option>)}</select></div>
      {!pr && <div className="space-y-3">{lines.map((l, i) => <div key={i} className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
        {items.length > 0 && <div className="min-w-0 space-y-1.5"><Label htmlFor={`rfq-item-${i}`}>{t("rfq.item_line", { line: i + 1 })}</Label><select id={`rfq-item-${i}`} className={selectClass} value={l.item_id}
          onChange={e => { const item = items.find(x => x.id === e.target.value); setLines(lines.map((x, j) => j === i ? { ...x, item_id: e.target.value, description: item?.name ?? x.description } : x)); }}>
          <option value="">{t("rfq.free_line")}</option>{items.map(x => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}</select></div>}
        <div className="min-w-0 space-y-1.5"><Label htmlFor={`rfq-description-${i}`}>{t("rfq.description_line", { line: i + 1 })}</Label><Input id={`rfq-description-${i}`} aria-label={t("rfq.description_line", { line: i + 1 })} className={fieldClass} placeholder={t("rfq.description")} value={l.description} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, description: e.target.value } : x))} /></div>
        <div className="min-w-0 space-y-1.5"><Label htmlFor={`rfq-quantity-${i}`}>{t("shared.quantity_line", { line: i + 1 })}</Label><Input id={`rfq-quantity-${i}`} aria-label={t("shared.quantity_line", { line: i + 1 })} className={fieldClass} inputMode="decimal" value={l.quantity} onChange={e => setLines(lines.map((x, j) => j === i ? { ...x, quantity: e.target.value } : x))} /></div>
      </div>)}<Button size="sm" variant="outline" onClick={() => setLines([...lines, { item_id: "", description: "", quantity: "1" }])}>{t("rfq.add_a_line")}</Button></div>}
      <fieldset className="min-w-0 space-y-2"><legend className="font-medium">{t("rfq.suppliers_consulted")}</legend><p className="text-muted-foreground">{t("rfq.if_none_selected_suppliers_catalogue")}</p>
        <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">{active.map(s => <label key={s.id} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
          <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={chosen.includes(s.id)} onChange={e => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter(x => x !== s.id))} /><span className="min-w-0 break-words">{s.name}</span>
        </label>)}</div>
      </fieldset>
    </div>
    <DialogFooter><Button variant="outline" size="sm" onClick={() => onClose()}>{t("common:actions.cancel")}</Button><Button size="sm" disabled={create.isPending || (!pr && free.length === 0)} onClick={submit} data-testid="rfq-create">{t("shared.create_requisition")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}

function RfqDetail({ rfq, suppliers, perms, onContract }: { rfq: any; suppliers: any[]; perms: string[]; onContract?: (draft: Partial<DraftContract>) => void }) {
  const { t } = useTranslation("procurement");
  const { lines, suppliers: consulted, comparison, awards } = useRfqDetail(rfq.id);
  const base = useBaseCurrency();
  const columns = offerColumns(base);
  const { data: printSettings } = useProcurementSettings();
  const canRfq = perms.includes("procurement.rfq");
  const canAward = perms.includes("procurement.rfq_award");
  const send = useRfqAction("rfq_send", () => t("rfq.request_quotation_sent_enter_quotations"));
  const cancel = useRfqAction("rfq_cancel", () => t("rfq.request_for_quotation_cancelled"));
  const setSuppliers = useRfqAction("rfq_set_suppliers", n => t("rfq.supplier_consulted", { count: n }));
  const award = useRfqAction("award_rfq", r => t("rfq.awarded_draft_order_created", { count: (r?.purchase_orders ?? []).length }));
  const scores = useSupplierScores().data ?? [];
  const rfqSettings = useRfqSettings();
  const canContract = perms.includes("procurement.contract") && !!onContract;
  const heading = useRef<HTMLHeadingElement>(null);
  const quoteTrigger = useRef<HTMLElement | null>(null);
  const cancelReturn = useRef<HTMLElement | null>(null);
  const [quoting, setQuoting] = useState<any | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [adding, setAdding] = useState("");
  const offers = (comparison.data ?? []) as RfqOffer[];
  const lineIds = (lines.data ?? []).map((l: any) => l.id as string);
  const proposed = useMemo(() => defaultChoices(offers, lineIds), [offers, lineIds.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [choices, setChoices] = useState<Record<string, RfqChoice>>({});
  const effective = { ...proposed, ...choices };
  const issues = awardIssues(offers, lineIds, effective);
  const supplierIds = (consulted.data ?? []).map((s: any) => s.supplier_id);
  const editable = rfq.status === "draft" || rfq.status === "sent";
  const offerDataReady = lines.isSuccess && comparison.isSuccess;
  const focusHeading = () => heading.current?.focus();
  const closeCancel = () => { setCancelling(false); setCancelReason(""); };
  return <div className="min-w-0 space-y-6 pt-4 text-sm" data-testid="rfq-detail">
    <div className="flex flex-wrap items-center gap-3 pr-10">
      <DialogTitle asChild><h3 ref={heading} tabIndex={-1} className="min-w-0 basis-full break-words text-base font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{rfq.rfq_number} — {rfq.title} <span className="font-normal text-muted-foreground">· {RFQ_STATUS[rfq.status]}</span></h3></DialogTitle>
      {canRfq && rfq.status === "draft" && <Button size="sm" disabled={send.isPending} onClick={() => send.mutate({ _rfq: rfq.id }, { onSuccess: focusHeading })} data-testid="rfq-send">{t("rfq.send_request")}</Button>}
      {canRfq && editable && <Button size="sm" variant="outline" disabled={cancel.isPending} onClick={e => { cancelReturn.current = e.currentTarget; setCancelling(true); }}>{t("common:actions.cancel")}</Button>}
    </div>
    <section className="space-y-3"><h4 className="font-semibold">{t("rfq.lines_requested")}</h4>
      {lines.isError ? <ReadFailure error={lines.error} label={t("rfq.retry_loading_the_lines")} retry={() => void lines.refetch()} /> : <Table aria-label={t("rfq.lines_requested")} mobileColumns={lineColumns}>
        <TableHeader><TableRow>{lineColumns.map(c => <TableHead key={c.label}>{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{lines.isPending ? <TableRow><TableCell colSpan={3}>{t("rfq.loading_lines")}</TableCell></TableRow> : !(lines.data ?? []).length ? <TableRow><TableCell colSpan={3}>{t("rfq.no_lines_requested")}</TableCell></TableRow> : (lines.data ?? []).map((l: any) => <TableRow key={l.id}><TableCell>{l.line_no}</TableCell><TableCell className="break-words">{l.description}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(l.quantity)}</TableCell></TableRow>)}</TableBody>
      </Table>}
    </section>
    <section className="space-y-3"><h4 className="font-semibold">{t("rfq.suppliers_consulted")}</h4>
      {consulted.isError ? <ReadFailure error={consulted.error} label={t("rfq.retry_loading_the_suppliers")} retry={() => void consulted.refetch()} /> : <Table aria-label={t("rfq.suppliers_consulted")} mobileColumns={supplierColumns}>
        <TableHeader><TableRow>{supplierColumns.map(c => <TableHead key={c.label}>{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{consulted.isPending ? <TableRow><TableCell colSpan={3}>{t("rfq.loading_suppliers")}</TableCell></TableRow> : !(consulted.data ?? []).length ? <TableRow><TableCell colSpan={3}>{t("rfq.no_suppliers_consulted")}</TableCell></TableRow> : (consulted.data ?? []).map((s: any) => <TableRow key={s.id} data-testid="rfq-supplier-row">
          <TableCell className="break-words">{s.supplier_name}</TableCell><TableCell>{s.status === "responded" ? t("rfq.quotation_received") : s.status === "declined" ? t("rfq.declined") : t("rfq.consulted_2")}{s.from_portal ? ` · ${t("portal.on_portal")}` : ""}{s.currency ? ` · ${s.currency}` : ""}{s.valid_until ? t("rfq.valid_until", { valid_until: dateFr(s.valid_until) }) : ""}</TableCell>
          <TableCell className="md:text-right"><div className="flex flex-wrap gap-2 md:justify-end">
            <Button size="sm" variant="outline" disabled={!lines.isSuccess} aria-label={t("rfq.print_request_quotation", { supplier_name: s.supplier_name })} onClick={() => void exportDocument("pdf", rfqLetter(rfq, s.supplier_name, lines.data ?? [], printSettings))} data-testid="rfq-print-letter">{t("rfq.print")}</Button>
            {canRfq && rfq.status === "sent" && <InviteToQuote supplierId={s.supplier_id} supplierName={s.supplier_name} rfqId={rfq.id} />}
            {canRfq && rfq.status === "sent" && <Button size="sm" variant="outline" disabled={!offerDataReady} onClick={e => { quoteTrigger.current = e.currentTarget; setQuoting(s); }} data-testid="rfq-enter-quote">{t("rfq.enter_quotation")}</Button>}
            {canContract && offerDataReady && s.status === "responded" && ["sent", "awarded"].includes(rfq.status) && <Button size="sm" variant="outline" aria-label={t("contracts.from_offer_of", { name: s.supplier_name })}
              onClick={() => onContract!(contractFromOffers(rfq, s.supplier_id, s.currency ?? base, lines.data ?? [], offers))}>{t("contracts.from_offer")}</Button>}
          </div></TableCell>
        </TableRow>)}</TableBody>
      </Table>}
      {canRfq && editable && <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end flex-wrap"><div className="min-w-0 flex-1 space-y-1.5"><Label htmlFor={`rfq-add-${rfq.id}`}>{t("rfq.add_supplier_consult")}</Label><select id={`rfq-add-${rfq.id}`} className={selectClass} value={adding} onChange={e => setAdding(e.target.value)}><option value="">{t("rfq.consult_another_supplier")}</option>{suppliers.filter(s => s.status !== "inactive" && !supplierIds.includes(s.id)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <Button size="sm" variant="outline" disabled={!adding || !consulted.isSuccess || setSuppliers.isPending} onClick={() => setSuppliers.mutate({ _rfq: rfq.id, _suppliers: [...supplierIds, adding] }, { onSuccess: () => setAdding("") })}>{t("shared.add")}</Button>
      </div>}
    </section>
    <section className="space-y-3" data-testid="rfq-comparison"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{t("shared.quotation_comparison")}</h4>
        <DocumentPrintButtons testId="rfq-comparison-print" disabled={!offerDataReady || !consulted.isSuccess || !awards.isSuccess}
          build={() => rfqComparisonDocument(rfq, base, lines.data ?? [], consulted.data ?? [], offers, awards.data ?? [], effective, printSettings)} /></div>
      <p className="text-muted-foreground">{t("rfq.prices_converted_todays_rate", { base })}</p>
      {comparison.isError ? <ReadFailure error={comparison.error} label={t("rfq.retry_loading_the_comparison")} retry={() => void comparison.refetch()} /> : <Table aria-label={t("shared.quotation_comparison")} mobileColumns={columns}>
        <TableHeader><TableRow>{columns.map(c => <TableHead key={c.label}>{c.label}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{comparison.isPending ? <TableRow><TableCell colSpan={7}>{t("rfq.loading_quotations")}</TableCell></TableRow> : !offers.length ? <TableRow><TableCell colSpan={7}>{t("rfq.no_quotations_received")}</TableCell></TableRow> : offers.map(o => {
          const c = effective[o.rfq_line_id]; const picked = c?.supplier_id === o.supplier_id;
          return <TableRow key={o.rfq_line_id + o.supplier_id} className={o.expired ? "text-muted-foreground" : undefined} data-testid="rfq-offer-row">
            <TableCell>{o.line_no}</TableCell><TableCell className="break-words">{o.supplier_name}{Number((o as any).price_rank) === 1 && !o.expired ? t("rfq.lowest_price") : ""}{o.expired && <span className="block text-xs">{t("rfq.quotation_expired_2")}</span>}<ScoreBadge score={scores.find((x) => x.supplier_id === o.supplier_id)} /></TableCell>
            <TableCell className="tabular-nums md:text-right">{fmt(o.unit_price)} {o.currency ?? base}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(o.unit_price_base)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(o.amount_base)}</TableCell><TableCell className="md:text-right">{o.lead_time_days != null ? t("rfq.d", { lead_time_days: o.lead_time_days }) : "—"}</TableCell>
            <TableCell>{rfq.status === "sent" && canAward ? <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-2"><input type="radio" className="size-5 shrink-0 accent-primary" name={`award-${o.rfq_line_id}`} aria-label={t("rfq.select_for_line", { supplier_name: o.supplier_name, line_no: o.line_no })} checked={picked} disabled={o.expired || !offerDataReady} onChange={() => setChoices({ ...choices, [o.rfq_line_id]: { line_id: o.rfq_line_id, supplier_id: o.supplier_id, reason: c?.reason ?? "" } })} /><span className="text-xs md:sr-only">{o.expired ? t("rfq.expired") : picked ? t("rfq.quotation_selected") : t("rfq.select")}</span></label> : awards.isPending ? <span role="status">{t("rfq.loading_award")}</span> : awards.isError ? t("rfq.award_unavailable") : (awards.data ?? []).some((a: any) => a.rfq_line_id === o.rfq_line_id && a.supplier_id === o.supplier_id) ? t("shared.yes") : "—"}</TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>}
      {offers.length > 0 && rfq.status === "sent" && canAward && <div className="space-y-3 border-t pt-4">{Object.values(effective).filter(c => needsReason(offers, c)).map(c => {
        const o = offers.find(x => x.rfq_line_id === c.line_id && x.supplier_id === c.supplier_id)!;
        return <div key={c.line_id} className="space-y-1.5"><Label htmlFor={`rfq-reason-${c.line_id}`}>{t("rfq.reason_line_awarded_not_lowest", { line_no: o.line_no, supplier_name: o.supplier_name })}</Label><Input id={`rfq-reason-${c.line_id}`} className={fieldClass} value={c.reason} onChange={e => setChoices({ ...choices, [c.line_id]: { ...c, reason: e.target.value } })} /></div>;
      })}{issues.length > 0 && <ul className="space-y-1 text-destructive">{issues.map(i => <li key={i}>{i}</li>)}</ul>}
        <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={!offerDataReady || !lineIds.length || issues.length > 0 || award.isPending} data-testid="rfq-award" onClick={() => award.mutate({ _rfq: rfq.id, _awards: lineIds.map(id => ({ line_id: id, supplier_id: effective[id].supplier_id, reason: effective[id].reason || null })) }, { onSuccess: focusHeading })}>{t("rfq.award_and_create_orders")}</Button>
      </div>}
    </section>
    {awards.isError && <ReadFailure error={awards.error} label={t("rfq.retry_loading_the_award")} retry={() => void awards.refetch()} />}
    {(awards.data ?? []).length > 0 && <section className="space-y-2" data-testid="rfq-awards"><h4 className="font-semibold">{t("rfq.award")}</h4><ul className="space-y-2 break-words">{(awards.data ?? []).map((a: any) => <li key={a.id}>{t("rfq.order", { supplier_name: a.supplier_name, po_number: a.po_number ?? "—", reason: a.cheapest ? "" : t("rfq.reason", { reason: a.reason }) })}</li>)}</ul></section>}
    {quoting && rfqSettings.isFetched && <QuoteDialog record0={suppliers.find(s => s.id === quoting.supplier_id)} validity={isoIn(Number(rfqSettings.data?.default_validity_days ?? 30))} rfq={rfq} supplier={quoting} lines={lines.data ?? []} offers={offers} ready={offerDataReady && !lines.isFetching && !comparison.isFetching}
      error={lines.error ?? comparison.error} retry={() => { void lines.refetch(); void comparison.refetch(); }} returnFocusRef={quoteTrigger} onClose={() => setQuoting(null)} />}
    {cancelling && <Dialog open onOpenChange={open => { if (!open) closeCancel(); }}><DialogContent returnFocusRef={cancelReturn}>
      <DialogHeader><DialogTitle>{t("rfq.cancel_request_quotation")}</DialogTitle><DialogDescription>{t("rfq.enter_reason_cancelling", { rfq_number: rfq.rfq_number })}</DialogDescription></DialogHeader>
      <div className="space-y-1.5"><Label htmlFor="rfq-cancel-reason">{t("shared.reason_required")}</Label><Input id="rfq-cancel-reason" className={fieldClass} value={cancelReason} onChange={e => setCancelReason(e.target.value)} /></div>
      <DialogFooter><Button size="sm" variant="outline" onClick={closeCancel}>{t("rfq.go_back")}</Button><Button size="sm" variant="destructive" className="h-auto min-h-11 whitespace-normal" disabled={!cancelReason.trim() || cancel.isPending} onClick={() => cancel.mutate({ _rfq: rfq.id, _reason: cancelReason.trim() }, { onSuccess: () => { cancelReturn.current = heading.current; closeCancel(); } })}>{t("rfq.confirm_cancellation")}</Button></DialogFooter>
    </DialogContent></Dialog>}
  </div>;
}

function QuoteDialog({ record0, validity, rfq, supplier, lines, offers, ready, error, retry, returnFocusRef, onClose }: { record0?: any; validity: string; rfq: any; supplier: any; lines: any[]; offers: RfqOffer[]; ready: boolean; error: unknown; retry: () => void; returnFocusRef: RefObject<HTMLElement | null>; onClose: () => void }) {
  const { t } = useTranslation("procurement");
  const record = useRfqAction("record_rfq_quote", n => Number(n) > 0 ? t("rfq.quotation_from_saved_line", { supplier_name: supplier.supplier_name, count: n }) : t("rfq.declined_2", { supplier_name: supplier.supplier_name }));
  const base = useBaseCurrency();
  const usualLead = supplier.status !== "responded" && Number(record0?.lead_time_days) > 0 ? String(record0.lead_time_days) : "";
  const mine = (id: string) => offers.find(o => o.rfq_line_id === id && o.supplier_id === supplier.supplier_id);
  const [prices, setPrices] = useState<Record<string, { price: string; lead: string }>>(Object.fromEntries(lines.map(l => [l.id, { price: mine(l.id) ? String(mine(l.id)!.unit_price) : "", lead: mine(l.id)?.lead_time_days != null ? String(mine(l.id)!.lead_time_days) : usualLead }])));
  // Première saisie : les conditions habituelles du fournisseur et la validité de la société sont proposées, l'utilisateur corrige.
  const first = supplier.status !== "responded" && supplier.status !== "declined";
  const usual = first ? record0 : undefined;
  const [currency, setCurrency] = useState(supplier.currency ?? usual?.currency ?? base); const [valid, setValid] = useState(supplier.valid_until ?? (first ? validity : ""));
  const [terms, setTerms] = useState(supplier.payment_terms != null ? String(supplier.payment_terms) : usual?.payment_terms != null ? String(usual.payment_terms) : ""); const [incoterm, setIncoterm] = useState(supplier.incoterm ?? usual?.default_incoterm ?? "");
  const n = (v: string) => Number(v.replace(/\s/g, "").replace(",", "."));
  // Une actualisation peut ajouter une ligne déjà chiffrée : préserver son offre
  // tant que l'utilisateur n'a pas créé de brouillon local pour cette ligne.
  const priceFor = (id: string) => {
    const offer = mine(id);
    return prices[id] ?? { price: offer ? String(offer.unit_price) : "", lead: offer?.lead_time_days != null ? String(offer.lead_time_days) : usualLead };
  };
  const quotes = lines.flatMap(l => {
    const p = priceFor(l.id);
    return p.price.trim() !== "" && n(p.price) >= 0 ? [{ line_id: l.id, unit_price: n(p.price), lead_time_days: p.lead.trim() ? Number(p.lead) : null }] : [];
  });
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><SidePanelContent size="document" returnFocusRef={returnFocusRef}>
    <DialogHeader><DialogTitle className="break-words">{t("rfq.quotation_from", { supplier_name: supplier.supplier_name, rfq_number: rfq.rfq_number })}</DialogTitle><DialogDescription>{t("rfq.enter_terms_prices_received_each")}</DialogDescription></DialogHeader>
    {error ? <ReadFailure error={error} label={t("rfq.retry_refreshing_the_quotation")} retry={retry} /> : !ready && <p role="status" className="text-sm text-muted-foreground">{t("rfq.refreshing_lines_and_quotations")}</p>}
    <fieldset disabled={!ready} className="min-w-0 space-y-4 text-sm"><div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-1.5"><Label htmlFor="q-cur">{t("rfq.currency_blank", { base })}</Label><CurrencySelect id="q-cur" className={selectClass} value={currency} onChange={setCurrency} /></div>
      <div className="min-w-0 space-y-1.5"><Label htmlFor="q-valid">{t("rfq.valid_until_2")}</Label><Input id="q-valid" type="date" className={fieldClass} value={valid} onChange={e => setValid(e.target.value)} /></div>
      <div className="min-w-0 space-y-1.5"><Label htmlFor="q-terms">{t("rfq.payment_days")}</Label><Input id="q-terms" className={fieldClass} inputMode="numeric" value={terms} onChange={e => setTerms(e.target.value)} /></div>
      <div className="min-w-0 space-y-1.5"><Label htmlFor="q-inco">{t("shared.incoterm")}</Label><IncotermSelect id="q-inco" className={selectClass} value={incoterm} onChange={setIncoterm} /></div>
    </div>
      <p id="rfq-quote-scroll-hint" className="text-xs text-muted-foreground sm:hidden">{t("rfq.scroll_table_horizontally_enter_prices")}</p>
      <div role="region" aria-label={t("rfq.quotation_prices_lead_times")} aria-describedby="rfq-quote-scroll-hint" tabIndex={0} className="relative max-w-full overflow-x-auto rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Table scrollContainer={false} aria-label={t("rfq.supplier_quotation_prices")} className="w-full min-w-[36rem] text-sm"><thead className="bg-muted/30 text-muted-foreground"><tr><th className="p-3 text-left">{t("shared.line")}</th><th className="p-3 text-right">{t("rfq.qty")}</th><th className="p-3 text-right">{t("shared.unit_price")}</th><th className="p-3 text-right">{t("rfq.lead_time_days")}</th></tr></thead><tbody>{lines.map(l => <tr key={l.id} className="border-t">
          <td className="p-3">{l.line_no}. {l.description}</td><td className="p-3 text-right tabular-nums">{measureLabel(l, fmt)}</td>
          <td className="p-3"><Input aria-label={t("rfq.unit_price_line", { line_no: l.line_no })} className={`${fieldClass} ml-auto w-28 text-right`} inputMode="decimal" value={priceFor(l.id).price} onChange={e => setPrices({ ...prices, [l.id]: { ...priceFor(l.id), price: e.target.value } })} /></td>
          <td className="p-3"><Input aria-label={t("rfq.lead_time_line", { line_no: l.line_no })} className={`${fieldClass} ml-auto w-24 text-right`} inputMode="numeric" value={priceFor(l.id).lead} onChange={e => setPrices({ ...prices, [l.id]: { ...priceFor(l.id), lead: e.target.value } })} /></td>
        </tr>)}</tbody></Table>
      </div><p className="text-muted-foreground">{t("rfq.without_any_price_supplier_recorded")}</p>
    </fieldset>
    <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{t("common:actions.cancel")}</Button><Button size="sm" disabled={!ready || record.isPending} data-testid="rfq-save-quote" onClick={() => record.mutate({ _rfq: rfq.id, _supplier: supplier.supplier_id, _quotes: quotes, _currency: currency.trim() || null, _valid_until: valid || null, _payment_terms: terms.trim() ? Number(terms) : null, _incoterm: incoterm.trim() || null }, { onSuccess: onClose })}>{t("rfq.save_quotation")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}
