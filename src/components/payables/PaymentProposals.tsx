import { useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { FileDown, Plus, Printer, RefreshCw } from "lucide-react";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { StatusBadge } from "@/components/StatusBadge";
import { amount, day, LedgerList, text, TotalBar } from "@/components/ledger-grid";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SidePanelContent } from "@/components/ui/side-panel";
import { Switch } from "@/components/ui/switch";
import { exportDocument } from "@/components/DocumentDetail";
import { useAuth } from "@/contexts/AuthContext";
import { useAPGeneralSettings } from "@/hooks/use-ap-data";
import {
  useCreateProposal, usePaymentProposals, useProposalAction, useProposalLines, useProposalTransfers, useRecordTransferResults, useSetProposalLine,
  useTransferFile, useTransferFormats, useTransferOrder, type ProposalAction,
} from "@/hooks/use-ap-payments";
import { rowButton, useAddress } from "@/hooks/use-address";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMemberName } from "@/hooks/use-member-name";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTreasuryAccountChoices } from "@/hooks/use-treasury-accounts";
import { mayApproveProposal, PROPOSAL_STATUS, readBankAnswers, type PaymentProposal, type PaymentTransfer, type ProposalLine, type ProposalStatus, type TransferAnswer } from "@/lib/ap-payments";
import { formatDate, formatNumber, localIsoDate } from "@/lib/locale-format";
import { matchesText } from "@/lib/search-text";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";

const FIELD = "h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm";
const LINK = "h-auto min-h-11 justify-start whitespace-normal p-0 text-left md:min-h-0";
const TONE: Record<ProposalStatus, string> = { draft: "Draft", submitted: "warning", approved: "warning", sent: "warning", closed: "success", cancelled: "error" };
const money = (n: number, currency: string) => `${formatNumber(Number(n), { maximumFractionDigits: 2 })} ${currency}`;

function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  const { t } = useTranslation("payables");
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 p-3 text-sm text-destructive">
    <span className="min-w-0 flex-1">{(error as Error).message}</span><Button size="sm" variant="outline" className="max-md:min-h-11" onClick={retry}>{t("proposals.retry")}</Button></div>;
}

/** Onglet « Paiements groupés » : la base propose, une autre personne approuve, la banque répond (V627, V628). */
export function PaymentProposals() {
  const { t } = useTranslation("payables");
  const [address, setAddress] = useAddress();
  const { data: access } = useMyAccess();
  const canPay = (access?.permissions ?? []).includes("ap.pay");
  const query = usePaymentProposals();
  const rows = query.data ?? [];
  const accounts = useTreasuryAccountChoices();
  const bankName = (id: string) => accounts.data?.find((a) => a.id === id)?.name ?? "—";
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = rows.find((p) => p.id === address.get("proposal"));
  const show = (p: PaymentProposal, button: HTMLButtonElement | null) => { trigger.current = button ?? rowButton(p.proposal_number); setAddress({ proposal: p.id }); };
  const shown = rows.filter((p) => matchesText(search, [p.proposal_number, bankName(p.bank_account_id), PROPOSAL_STATUS[p.status]]));
  return <div className="space-y-3">
    <MissingDocument requested={address.get("proposal")} found={!!open} reading={query.isPending || query.isFetching} />
    <div className="card-elevated min-w-0">
      <ListSearch value={search} onChange={setSearch} label={t("proposals.search")}>
        {canPay && <Button ref={createTrigger} className="max-md:min-h-11" size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 size-4" aria-hidden />{t("proposals.new")}</Button>}
      </ListSearch>
      {query.isError ? <ReadError error={query.error} retry={() => void query.refetch()} /> : query.isPending ? <p role="status" className="p-4 text-sm text-muted-foreground">{t("proposals.loading")}</p>
        : <LedgerList<PaymentProposal> id="ap-payment-proposals" rows={shown} rowKey={(p) => p.id} rowTestId="ap-proposal-row" label={t("proposals.tab")} scope={search}
          empty={rows.length ? t("proposals.no_match") : t("proposals.empty")} onRow={(p) => show(p, null)}
          columns={[
            { key: "number", label: t("proposals.number"), kind: "primary", text: (p) => p.proposal_number,
              cell: (p) => <Button variant="link" className={LINK} onClick={(e) => { e.stopPropagation(); show(p, e.currentTarget); }}>{p.proposal_number}</Button> },
            { key: "status", label: t("proposals.status"), filter: "values", text: (p) => PROPOSAL_STATUS[p.status], cell: (p) => <StatusBadge status={TONE[p.status]} label={PROPOSAL_STATUS[p.status]} /> },
            day("execution", t("proposals.execution_date"), (p) => p.execution_date),
            day("until", t("proposals.due_until"), (p) => p.due_until),
            text("bank", t("proposals.bank_account"), (p) => bankName(p.bank_account_id), { wide: true, filter: "values" }),
            amount("total", t("proposals.total"), (p) => Number(p.total_amount)),
            text("currency", t("proposals.currency"), (p) => p.currency, { filter: "values" }),
          ]} />}
    </div>
    {creating && <CreatePanel returnFocusRef={createTrigger} onClose={(id) => { setCreating(false); if (id) setAddress({ proposal: id }); }} />}
    {open && <ProposalPanel key={open.id} proposal={open} bankName={bankName(open.bank_account_id)} canPay={canPay} returnFocusRef={trigger} onClose={() => setAddress({ proposal: null })} />}
  </div>;
}

function CreatePanel({ returnFocusRef, onClose }: { returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: (id?: string) => void }) {
  const { t } = useTranslation("payables");
  const base = useBaseCurrency();
  const create = useCreateProposal();
  const accounts = useTreasuryAccountChoices();
  const { data: settings } = useAPGeneralSettings();
  const banks = (accounts.data ?? []).filter((a) => a.is_active && a.account_type === "bank");
  const today = localIsoDate();
  const [until, setUntil] = useState(today);
  const [execution, setExecution] = useState(today);
  const [chosen, setChosen] = useState("");
  const [currency, setCurrency] = useState("");
  const [discounts, setDiscounts] = useState(true);
  const [request] = useState(() => crypto.randomUUID());
  const bank = banks.find((a) => a.id === chosen) ?? banks.find((a) => a.is_default) ?? banks[0];
  const save = () => create.mutate({ due_until: until, execution_date: execution, bank_account_id: bank!.id, currency: currency.trim().toUpperCase() || null,
    include_discounts: discounts, request_id: request }, { onSuccess: (id) => onClose(id) });
  return <Dialog open onOpenChange={() => onClose()}><SidePanelContent size="form" returnFocusRef={returnFocusRef}>
    <DialogHeader><DialogTitle>{t("proposals.new")}</DialogTitle></DialogHeader>
    <p className="text-sm text-muted-foreground">{t("proposals.new_help")}</p>
    {accounts.isError && <ReadError error={accounts.error} retry={() => void accounts.refetch()} />}
    {accounts.isSuccess && !banks.length && <p role="alert" className="text-sm text-destructive">{t("proposals.no_bank")}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-1.5"><Label htmlFor="pp-until">{t("proposals.due_until")}</Label><Input id="pp-until" type="date" className={FIELD} value={until} onChange={(e) => setUntil(e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="pp-execution">{t("proposals.execution_date")}</Label><Input id="pp-execution" type="date" className={FIELD} value={execution} onChange={(e) => setExecution(e.target.value)} /></div>
      <div className="space-y-1.5"><Label htmlFor="pp-bank">{t("proposals.bank_account")}</Label>
        <select id="pp-bank" className={FIELD} value={bank?.id ?? ""} onChange={(e) => { setChosen(e.target.value); setCurrency(""); }}>
          {banks.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></div>
      <div className="space-y-1.5"><Label htmlFor="pp-currency">{t("proposals.invoice_currency")}</Label>
        <Input id="pp-currency" className={FIELD} maxLength={3} value={currency || (bank?.currency ?? base)} onChange={(e) => setCurrency(e.target.value)} /></div>
    </div>
    {settings?.discount_enabled && <div className="flex items-center justify-between gap-3 rounded border border-border p-3">
      <Label htmlFor="pp-discounts">{t("proposals.include_discounts")}</Label><Switch id="pp-discounts" checked={discounts} onCheckedChange={setDiscounts} /></div>}
    <DialogFooter><Button variant="outline" className="max-md:min-h-11" onClick={() => onClose()}>{t("proposals.close")}</Button>
      <Button className="max-md:min-h-11" disabled={!until || !execution || !bank || create.isPending} onClick={save}>{t("proposals.compute")}</Button></DialogFooter>
  </SidePanelContent></Dialog>;
}

type Ask = { title: string; danger?: boolean; confirm: (reason: string) => void };

function ProposalPanel({ proposal: p, bankName, canPay, returnFocusRef, onClose }: {
  proposal: PaymentProposal; bankName: string; canPay: boolean; returnFocusRef: RefObject<HTMLButtonElement | null>; onClose: () => void;
}) {
  const { t } = useTranslation("payables");
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canSeeBank = perms.includes("suppliers.view_bank");
  const canApprove = perms.includes("ap.pay_approve");
  const { data: settings } = useAPGeneralSettings();
  const member = useMemberName();
  const linesQuery = useProposalLines(p.id);
  const lines = linesQuery.data ?? [];
  const hasTransfers = ["approved", "sent", "closed"].includes(p.status);
  const act = useProposalAction();
  const setLine = useSetProposalLine();
  const file = useTransferFile();
  const order = useTransferOrder();
  const formats = useTransferFormats();
  const format = formats.data?.find((f) => f.is_active && f.accounts?.some((a) => a.bank_account_id === p.bank_account_id));
  const [ask, setAsk] = useState<Ask | null>(null);
  const [editing, setEditing] = useState<ProposalLine | null>(null);
  const busy = act.isPending || setLine.isPending || file.isPending || order.isPending;
  const run = (action: ProposalAction, reason?: string) => act.mutate({ id: p.id, action, reason, version: p.version });
  const because = (action: ProposalAction, title: string, danger = false) => setAsk({ title, danger, confirm: (reason) => run(action, reason) });
  const kept = lines.filter((l) => l.included), out = lines.filter((l) => !l.included);
  const mine = !mayApproveProposal(p, user?.id, settings?.payment_separation);
  const draft = p.status === "draft" && canPay;
  const sum = (of: (l: ProposalLine) => number) => kept.reduce((s, l) => s + Number(of(l)), 0);
  const print = () => order.mutate(p.id, { onSuccess: (rows) => void exportDocument("pdf", {
    title: t("proposals.order_title", { number: p.proposal_number }), fileName: `ordre-virement-${p.proposal_number}`,
    header: [[t("proposals.bank_account"), bankName], [t("proposals.execution_date"), formatDate(p.execution_date)], [t("proposals.approved_by"), member(p.approved_by)]],
    columns: [{ label: t("proposals.reference") }, { label: t("proposals.beneficiary") }, { label: t("proposals.bank") }, { label: t("proposals.account") }, { label: t("proposals.amount"), align: "right" }],
    rows: rows.map((r) => [r.reference, r.beneficiary_name, [r.bank_name, r.bank_swift].filter(Boolean).join(" · ") || "—", r.account, formatNumber(Number(r.amount), { maximumFractionDigits: 2 })]),
    footer: [[t("proposals.total"), money(p.total_amount, p.currency), true]], currency: p.currency, amountInWords: true, bankDetails: false,
    signatures: [t("proposals.sign_prepared"), t("proposals.sign_approved")],
  }) });
  const facts: [string, string][] = [[t("proposals.bank_account"), bankName], [t("proposals.execution_date"), formatDate(p.execution_date)], [t("proposals.due_until"), formatDate(p.due_until)],
    [t("proposals.prepared_by"), member(p.created_by)], ...(p.approved_by ? [[t("proposals.approved_by"), member(p.approved_by)] as [string, string]] : []),
    ...(p.decision_reason ? [[t("proposals.reason"), p.decision_reason] as [string, string]] : [])];
  const columns = [
    text<ProposalLine>("invoice", t("proposals.invoice"), (l) => l.invoice?.invoice_number, { kind: "primary" as const }),
    text<ProposalLine>("supplier", t("proposals.supplier"), (l) => l.supplier?.name, { wide: true, filter: "values" as const }),
    day<ProposalLine>("due", t("proposals.due"), (l) => l.due_date),
    amount<ProposalLine>("outstanding", t("proposals.outstanding"), (l) => Number(l.outstanding)),
  ];
  return <Dialog open onOpenChange={onClose}><SidePanelContent size="document" readOnly={!draft && p.status !== "sent"} returnFocusRef={returnFocusRef} data-testid="ap-proposal">
    <DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{t("proposals.title", { number: p.proposal_number })}<StatusBadge status={TONE[p.status]} label={PROPOSAL_STATUS[p.status]} /></DialogTitle></DialogHeader>
    <p className="text-sm" data-testid="ap-proposal-next">{t(p.status === "submitted" && canApprove && mine ? "proposals.next_other" : `proposals.next_${p.status}`)}</p>
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">{facts.map(([label, value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="[overflow-wrap:anywhere]">{value}</dd></div>)}</dl>

    {hasTransfers && <Transfers proposal={p} canPay={canPay} />}

    {linesQuery.isError ? <ReadError error={linesQuery.error} retry={() => void linesQuery.refetch()} /> : linesQuery.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("proposals.loading")}</p> : <>
      <section className="min-w-0 space-y-2" aria-label={t("proposals.kept", { count: kept.length })}>
        <h3 className="text-sm font-semibold">{t("proposals.kept", { count: kept.length })}</h3>
        <LedgerList<ProposalLine> id="ap-proposal-kept" rows={kept} rowKey={(l) => l.id} rowTestId="ap-proposal-kept-row" label={t("proposals.kept", { count: kept.length })} empty={t("proposals.none_kept")}
          columns={[...columns, amount("amount", t("proposals.paid_part"), (l) => Number(l.amount)),
            ...(kept.some((l) => Number(l.discount_amount)) ? [amount<ProposalLine>("discount", t("proposals.discount"), (l) => Number(l.discount_amount), true)] : []),
            ...(kept.some((l) => Number(l.withholding_amount)) ? [amount<ProposalLine>("withholding", t("proposals.withholding"), (l) => Number(l.withholding_amount), true)] : []),
            amount("cash", t("proposals.to_transfer"), (l) => Number(l.cash_amount)),
            ...(draft ? [{ key: "actions", label: t("proposals.actions"), kind: "actions" as const, pin: "end" as const, cell: (l: ProposalLine) => <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={busy} aria-label={t("proposals.change_amount_of", { number: l.invoice?.invoice_number })} onClick={() => setEditing(l)}>{t("proposals.change_amount")}</Button>
              <Button size="sm" variant="ghost" className="max-md:min-h-11" disabled={busy} aria-label={t("proposals.exclude_of", { number: l.invoice?.invoice_number })}
                onClick={() => setAsk({ title: t("proposals.exclude_of", { number: l.invoice?.invoice_number }), confirm: (note) => setLine.mutate({ id: l.id, included: false, amount: null, note, version: p.version }) })}>{t("proposals.exclude")}</Button></div> }] : [])]}
          total={() => <TotalBar testId="ap-proposal-total" label={t("proposals.total")} values={[[t("proposals.paid_part"), money(sum((l) => l.amount), p.currency)], [t("proposals.to_transfer"), money(p.total_amount, p.currency)]]} />} />
      </section>
      {out.length > 0 && <section className="min-w-0 space-y-2" aria-label={t("proposals.excluded", { count: out.length })}>
        <h3 className="text-sm font-semibold">{t("proposals.excluded", { count: out.length })}</h3>
        <LedgerList<ProposalLine> id="ap-proposal-excluded" rows={out} rowKey={(l) => l.id} rowTestId="ap-proposal-excluded-row" label={t("proposals.excluded", { count: out.length })} empty={t("proposals.empty")}
          columns={[...columns, text("why", t("proposals.why"), (l) => t(`proposals.why_${l.exclusion_code}`, { note: l.exclusion_note ?? "" }), { wide: true }),
            ...(draft && out.some((l) => l.exclusion_code === "manual") ? [{ key: "actions", label: t("proposals.actions"), kind: "actions" as const, pin: "end" as const, cell: (l: ProposalLine) => l.exclusion_code === "manual" &&
              <Button size="sm" variant="outline" className="max-md:min-h-11" disabled={busy} aria-label={t("proposals.include_of", { number: l.invoice?.invoice_number })}
                onClick={() => setLine.mutate({ id: l.id, included: true, amount: null, note: null, version: p.version })}>{t("proposals.include")}</Button> }] : [])]} />
      </section>}
    </>}

    <DialogFooter className="flex-wrap gap-2">
      {draft && <><Button variant="ghost" className="text-destructive max-md:min-h-11" disabled={busy} onClick={() => because("cancel", t("proposals.cancel"), true)}>{t("proposals.cancel")}</Button>
        <Button variant="outline" className="max-md:min-h-11" disabled={busy} onClick={() => run("refresh")}><RefreshCw className="mr-1 size-4" aria-hidden />{t("proposals.refresh")}</Button>
        <Button className="max-md:min-h-11" disabled={busy || !kept.length} onClick={() => run("submit")}>{t("proposals.submit")}</Button></>}
      {p.status === "submitted" && <>{canPay && <Button variant="outline" className="max-md:min-h-11" disabled={busy} onClick={() => run("recall")}>{t("proposals.recall")}</Button>}
        {canApprove && <Button variant="outline" className="max-md:min-h-11" disabled={busy} onClick={() => because("return", t("proposals.return"))}>{t("proposals.return")}</Button>}
        {canApprove && !mine && <Button className="max-md:min-h-11" disabled={busy} onClick={() => run("approve")}>{t("proposals.approve")}</Button>}</>}
      {p.status === "approved" && (canPay || canApprove) && <Button variant="outline" className="max-md:min-h-11" disabled={busy} onClick={() => because("return", t("proposals.return"))}>{t("proposals.return")}</Button>}
      {p.status === "approved" && canPay && canSeeBank && (format
        ? <Button className="max-md:min-h-11" disabled={busy} onClick={() => file.mutate({ id: p.id, version: p.version })}><FileDown className="mr-1 size-4" aria-hidden />{t("proposals.create_file")}</Button>
        : <Button variant="outline" className="max-md:min-h-11" disabled={busy} onClick={print}><Printer className="mr-1 size-4" aria-hidden />{t("proposals.print_order")}</Button>)}
      {p.status === "approved" && canPay && canSeeBank && !format && <Button className="max-md:min-h-11" disabled={busy} onClick={() => run("mark_sent")}>{t("proposals.mark_sent")}</Button>}
      {["sent", "closed"].includes(p.status) && canPay && canSeeBank && <Button variant="outline" className="max-md:min-h-11" disabled={busy}
        onClick={() => (format ? file.mutate({ id: p.id, version: p.version }) : print())}>{t(format ? "proposals.download_again" : "proposals.print_order")}</Button>}
    </DialogFooter>
    {p.status === "approved" && canPay && !canSeeBank && <p role="status" className="text-sm text-muted-foreground">{t("proposals.needs_bank_right")}</p>}
    {ask && <ReasonDialog ask={ask} onClose={() => setAsk(null)} />}
    {editing && <AmountDialog line={editing} currency={p.currency} onClose={() => setEditing(null)}
      onSave={(value) => { setLine.mutate({ id: editing.id, included: true, amount: value, note: null, version: p.version }); setEditing(null); }} />}
  </SidePanelContent></Dialog>;
}

function ReasonDialog({ ask, onClose }: { ask: Ask; onClose: () => void }) {
  const { t } = useTranslation("payables");
  const [reason, setReason] = useState("");
  return <Dialog open onOpenChange={onClose}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{ask.title}</DialogTitle></DialogHeader>
    <div className="space-y-1.5"><Label htmlFor="pp-reason">{t("proposals.reason_required")}</Label><Input id="pp-reason" className={FIELD} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
    <DialogFooter><Button variant="outline" className="max-md:min-h-11" onClick={onClose}>{t("proposals.back")}</Button>
      <Button className="max-md:min-h-11" variant={ask.danger ? "destructive" : "default"} disabled={!reason.trim()} onClick={() => { ask.confirm(reason.trim()); onClose(); }}>{t("proposals.confirm")}</Button></DialogFooter></DialogContent></Dialog>;
}

function AmountDialog({ line, currency, onClose, onSave }: { line: ProposalLine; currency: string; onClose: () => void; onSave: (value: number) => void }) {
  const { t } = useTranslation("payables");
  const [value, setValue] = useState(String(line.amount));
  const n = Number(value.replace(/\s/g, "").replace(",", "."));
  const ok = n > 0 && n <= Number(line.outstanding);
  return <Dialog open onOpenChange={onClose}><DialogContent className="max-w-md"><DialogHeader><DialogTitle>{t("proposals.change_amount_of", { number: line.invoice?.invoice_number })}</DialogTitle></DialogHeader>
    <div className="space-y-1.5"><Label htmlFor="pp-amount">{t("proposals.paid_part")} ({currency})</Label>
      <Input id="pp-amount" inputMode="decimal" className={FIELD} aria-describedby="pp-amount-help" value={value} onChange={(e) => setValue(e.target.value)} />
      <p id="pp-amount-help" className={ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{t("proposals.amount_help", { amount: money(line.outstanding, currency) })}</p></div>
    <DialogFooter><Button variant="outline" className="max-md:min-h-11" onClick={onClose}>{t("proposals.back")}</Button><Button className="max-md:min-h-11" disabled={!ok} onClick={() => onSave(n)}>{t("proposals.confirm")}</Button></DialogFooter></DialogContent></Dialog>;
}

const BLANK: TransferAnswer = { status: "", reason: "" };

/** Virements de la proposition et réponse de la banque : saisie, ou lue dans son fichier. */
function Transfers({ proposal: p, canPay }: { proposal: PaymentProposal; canPay: boolean }) {
  const { t } = useTranslation("payables");
  const base = useBaseCurrency();
  const query = useProposalTransfers(p.id);
  const record = useRecordTransferResults();
  const [answers, setAnswers] = useState<Record<string, TransferAnswer>>({});
  const [date, setDate] = useState(localIsoDate());
  const [rate, setRate] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const pending = rows.filter((r) => r.status === "pending");
  const answering = p.status === "sent" && canPay && pending.length > 0;
  const of = (r: PaymentTransfer) => answers[r.reference] ?? BLANK;
  const set = (r: PaymentTransfer, patch: Partial<TransferAnswer>) => setAnswers((old) => ({ ...old, [r.reference]: { ...(old[r.reference] ?? BLANK), ...patch } }));
  const ready = pending.filter((r) => of(r).status);
  const missing = ready.some((r) => of(r).status === "rejected" && !of(r).reason.trim());
  const rateValue = rate.trim() ? Number(rate.replace(",", ".")) : null;
  const read = async (picked: File) => {
    try {
      const found = readBankAnswers(await readTableFile(picked), pending.map((r) => r.reference));
      setAnswers((old) => ({ ...old, ...found.answers }));
      setNote(t("proposals.file_read", { count: Object.keys(found.answers).length, unknown: found.unknown }));
    } catch (e) { setNote((e as Error).message); }
  };
  const save = () => record.mutate({ id: p.id, version: p.version, date, rate: rateValue, results: ready.map((r) => ({ transfer_id: r.id, status: of(r).status, reason: of(r).reason.trim() || undefined })) },
    { onSuccess: () => { setAnswers({}); setNote(null); } });
  if (query.isError) return <ReadError error={query.error} retry={() => void query.refetch()} />;
  if (query.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("proposals.loading")}</p>;
  return <section className="min-w-0 space-y-3" aria-label={t("proposals.transfers", { count: rows.length })}>
    <h3 className="text-sm font-semibold">{t("proposals.transfers", { count: rows.length })}</h3>
    <LedgerList<PaymentTransfer> id="ap-proposal-transfers" rows={rows} rowKey={(r) => r.id} rowTestId="ap-transfer-row" label={t("proposals.transfers", { count: rows.length })} empty={t("proposals.empty")}
      columns={[
        text("reference", t("proposals.reference"), (r) => r.reference, { kind: "primary" }),
        text("beneficiary", t("proposals.beneficiary"), (r) => r.beneficiary_name, { wide: true }),
        text("account", t("proposals.account"), (r) => [r.bank_name, r.account_mask].filter(Boolean).join(" · ")),
        amount("amount", t("proposals.to_transfer"), (r) => Number(r.amount)),
        { key: "status", label: t("proposals.answer"), wide: true, text: (r) => t(`proposals.transfer_${r.status}`), cell: (r) => answering && r.status === "pending"
          ? <div className="flex min-w-0 flex-wrap gap-2">
            <select aria-label={t("proposals.answer_of", { reference: r.reference })} className={`${FIELD} sm:w-32`} value={of(r).status} onChange={(e) => set(r, { status: e.target.value as TransferAnswer["status"] })}>
              <option value="">{t("proposals.transfer_pending")}</option><option value="paid">{t("proposals.transfer_paid")}</option><option value="rejected">{t("proposals.transfer_rejected")}</option></select>
            {of(r).status === "rejected" && <Input aria-label={t("proposals.rejection_of", { reference: r.reference })} placeholder={t("proposals.reason_required")} className={`${FIELD} sm:w-48`} value={of(r).reason} onChange={(e) => set(r, { reason: e.target.value })} />}
          </div>
          : <span className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status === "paid" ? "success" : r.status === "rejected" ? "error" : "warning"} label={t(`proposals.transfer_${r.status}`)} />
            {r.result_date && <span className="text-xs text-muted-foreground">{formatDate(r.result_date)}{r.rejection_reason ? ` · ${r.rejection_reason}` : ""}</span>}</span> },
      ]} />
    {answering && <div className="space-y-3 rounded-md border border-border p-3" data-testid="ap-bank-answers">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5"><Label htmlFor="pp-result-date">{t("proposals.result_date")}</Label><Input id="pp-result-date" type="date" className={FIELD} max={localIsoDate()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        {p.currency !== base && <div className="space-y-1.5"><Label htmlFor="pp-rate">{t("proposals.bank_rate", { currency: p.currency })}</Label><Input id="pp-rate" inputMode="decimal" className={FIELD} placeholder={t("proposals.rate_hint")} value={rate} onChange={(e) => setRate(e.target.value)} /></div>}
        <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => setAnswers(Object.fromEntries(pending.map((r) => [r.reference, { status: "paid", reason: "" }])))}>{t("proposals.all_paid")}</Button>
        <Button variant="outline" size="sm" className="max-md:min-h-11" onClick={() => input.current?.click()}>{t("proposals.read_file")}</Button>
        <input ref={input} type="file" accept={TABLE_FILE_ACCEPT} className="hidden" tabIndex={-1} aria-label={t("proposals.read_file")} onChange={(e) => { const picked = e.target.files?.[0]; if (picked) void read(picked); e.target.value = ""; }} />
      </div>
      {note && <p role="status" className="text-xs text-muted-foreground">{note}</p>}
      <Button className="max-md:min-h-11" disabled={!ready.length || missing || !date || record.isPending || (rateValue !== null && !(rateValue > 0))} onClick={save}>{t("proposals.save_answers", { count: ready.length })}</Button>
    </div>}
  </section>;
}
