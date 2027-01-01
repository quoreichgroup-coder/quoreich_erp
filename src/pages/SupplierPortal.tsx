import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Download, FileUp, Loader2, LogOut, Printer } from "lucide-react";
import { LanguageQuickSwitch } from "@/components/LanguageSwitcher";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { switchLanguage } from "@/i18n";
import { saveFileBlob } from "@/api/client";
import { formatDate, formatDateTime, formatMoney, formatNumber, localIsoDate, parseDecimalInput } from "@/lib/locale-format";
import { linkToken, needsConfirmation, portalCall, portalErrorKey, portalInvoice, portalOrderPdf, readSession, saveSession, toDo, type PortalHome, type PortalOrderDetail, type PortalRfqDetail, type PortalSubmission } from "@/lib/supplier-portal";

const field = "h-12 text-base sm:h-10 sm:text-sm";
const selectField = "h-12 w-full rounded-md border border-input bg-background px-2 text-base sm:h-10 sm:text-sm";
const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];
const MODES = ["sea", "air", "road", "rail", "multimodal"] as const;
const TONE = { pending: "warning", accepted: "success", rejected: "error" } as const;

/** Portail fournisseur (V660) : page publique, lien personnel puis code reçu par courriel. */
export default function SupplierPortal() {
  const { t } = useTranslation("portal");
  const { hash } = useLocation();
  const token = linkToken(hash);
  const [session, setSession] = useState(() => readSession(token)?.session ?? null);
  const [ended, setEnded] = useState(false);
  const qc = useQueryClient();
  const seen = useRef(token);
  useEffect(() => {
    // Un autre lien ouvert dans le même onglet ne reprend pas la session du précédent.
    if (seen.current === token) return;
    seen.current = token;
    setSession(readSession(token)?.session ?? null);
  }, [token]);
  useEffect(() => { document.title = t("title"); }, [t]);
  const close = (expired: boolean) => { saveSession(null); setSession(null); setEnded(expired); qc.removeQueries({ queryKey: ["supplier-portal"] }); };

  return session
    ? <Portal key={session} session={session} onEnd={close} />
    : <Shell title={t("title")}><Entry key={token} token={token} expired={ended} onOpen={(value) => { setEnded(false); setSession(value); }} /></Shell>;
}

function Shell({ title, sub, action, children }: { title: string; sub?: string; action?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation("portal");
  return <div className="flex min-h-dvh min-w-0 flex-col bg-background print:bg-transparent">
    <header className="border-b border-border bg-card print:border-0">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0"><h1 className="break-words text-lg font-semibold">{title}</h1>{sub && <p className="break-words text-sm text-muted-foreground">{sub}</p>}</div>
        <div className="flex items-center gap-2 print:hidden"><LanguageQuickSwitch />{action}</div>
      </div>
    </header>
    <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-4 py-6">{children}</main>
    <footer className="px-4 pb-6 text-center text-xs text-muted-foreground print:hidden">{t("bank_notice")}</footer>
  </div>;
}

function Problem({ error }: { error: unknown }) {
  const { t } = useTranslation("portal");
  return error ? <p role="alert" className="text-sm text-destructive">{t(`errors.${portalErrorKey(error)}`)}</p> : null;
}

/** Une action à la fois ; une session finie ramène à l'entrée. */
function useAction(onEnd?: (expired: boolean) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await work(); } catch (e) { if (portalErrorKey(e) === "session_expired" && onEnd) onEnd(true); else setError(e); } finally { setBusy(false); }
  };
  return { busy, error, run };
}

function Entry({ token, expired, onOpen }: { token: string | null; expired: boolean; onOpen: (session: string) => void }) {
  const { t } = useTranslation("portal");
  const [hint, setHint] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [state, setState] = useState<string | null>(null);
  const action = useAction();
  const ask = () => action.run(async () => {
    const answer = await portalCall<{ state: string; hint?: string }>("code", { token });
    setState(answer.state === "sent" ? null : answer.state);
    if (answer.state === "sent") { setHint(answer.hint ?? ""); setCode(""); }
    // Un code vient d'être demandé : il est peut-être déjà arrivé.
    if (answer.state === "wait") setHint((current) => current ?? "");
  });
  const open = (event: FormEvent) => {
    event.preventDefault();
    void action.run(async () => {
      const answer = await portalCall<{ state: string; session?: string; language?: string }>("open", { token, code });
      if (answer.state !== "open" || !answer.session) { setState(answer.state); setCode(""); return; }
      saveSession({ token: token!, session: answer.session });
      if (answer.language) await switchLanguage(answer.language);
      onOpen(answer.session);
    });
  };
  if (!token || state === "invalid_link") return <Card className="mx-auto max-w-md"><CardContent className="space-y-2 p-6"><p role="alert" className="font-medium">{t("errors.invalid_link")}</p><p className="text-sm text-muted-foreground">{t("entry.ask_new_link")}</p></CardContent></Card>;
  return <Card className="mx-auto max-w-md"><CardContent className="space-y-4 p-6">
    {expired && <p role="status" className="text-sm text-warning">{t("errors.session_expired")}</p>}
    {hint === null ? <>
      <p className="text-sm">{t("entry.intro")}</p>
      <Button className="min-h-12 w-full" disabled={action.busy} onClick={() => void ask()} data-testid="portal-ask-code">{action.busy && <Loader2 className="animate-spin" aria-hidden />}{t("entry.ask_code")}</Button>
    </> : <form className="space-y-4" onSubmit={open}>
      <p role="status" className="text-sm">{hint ? t("entry.sent_to", { address: hint }) : t("entry.already_sent")}</p>
      <div className="space-y-1"><Label htmlFor="portal-code">{t("entry.code")}</Label>
        <Input id="portal-code" autoFocus autoComplete="one-time-code" inputMode="numeric" maxLength={9} className="h-14 text-center text-2xl tracking-[0.4em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} /></div>
      <Button type="submit" className="min-h-12 w-full" disabled={action.busy || code.length !== 6}>{action.busy && <Loader2 className="animate-spin" aria-hidden />}{t("entry.open")}</Button>
      <Button type="button" variant="link" className="min-h-11 w-full" disabled={action.busy} onClick={() => void ask()}>{t("entry.send_again")}</Button>
    </form>}
    {state && <p role="alert" className="text-sm text-destructive">{t(`entry.${state}`)}</p>}
    <Problem error={action.error} />
  </CardContent></Card>;
}

function Portal({ session, onEnd }: { session: string; onEnd: (expired: boolean) => void }) {
  const { t } = useTranslation("portal");
  const { hash, search } = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const params = new URLSearchParams(search);
  const first = useRef<string | null>(null);
  const go = (next: Record<string, string>) => navigate({ search: new URLSearchParams(next).toString(), hash });
  const home = useQuery({ queryKey: ["supplier-portal", "home", session], retry: false, queryFn: () => portalCall<PortalHome>("home", {}, session) });
  const expired = home.isError && portalErrorKey(home.error) === "session_expired";
  useEffect(() => { if (expired) onEnd(true); }, [expired]); // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = () => qc.invalidateQueries({ queryKey: ["supplier-portal"] });
  const leave = <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => { void portalCall("logout", {}, session).catch(() => undefined); onEnd(false); }}><LogOut className="size-4" aria-hidden />{t("sign_out")}</Button>;

  if (home.isPending) return <Shell title={t("title")} action={leave}><p role="status" className="text-sm text-muted-foreground">{t("loading")}</p></Shell>;
  if (!home.data) return <Shell title={t("title")} action={leave}><div className="space-y-3"><Problem error={home.error} /><Button variant="outline" onClick={() => void home.refetch()}>{t("retry")}</Button></div></Shell>;
  const data = home.data;
  const todo = toDo(data);
  const po = params.get("order"), rfq = params.get("rfq");
  // Choisi une fois, à l'entrée : répondre à une pièce ne change pas l'onglet retrouvé au retour.
  first.current ??= todo.orders === 0 && todo.rfqs > 0 ? "rfqs" : "orders";
  const tab = params.get("tab") ?? first.current;
  const invoices = data.features.allow_invoices || data.features.show_payments;
  const last = (kind: PortalSubmission["kind"], id: string) => data.submissions.find((s) => s.kind === kind && (s.po_id === id || s.rfq_id === id));

  return <Shell title={data.company.name} sub={data.supplier.name} action={leave}>
    {po ? <OrderView key={po} id={po} session={session} home={data} answers={[last("confirmation", po), last("shipment", po)]} onBack={() => go({ tab: "orders" })} onInvoice={() => go({ tab: "invoices", for: po })} onEnd={onEnd} onChanged={refresh} />
    : rfq ? <RfqView key={rfq} id={rfq} session={session} home={data} onBack={() => go({ tab: "rfqs" })} onEnd={onEnd} onChanged={refresh} />
    : <Tabs value={tab} onValueChange={(next) => go({ tab: next })}>
      <TabsList className="mb-4">
        <TabsTrigger value="orders">{t("tabs.orders")}{todo.orders > 0 && ` (${todo.orders})`}</TabsTrigger>
        <TabsTrigger value="rfqs">{t("tabs.rfqs")}{todo.rfqs > 0 && ` (${todo.rfqs})`}</TabsTrigger>
        {invoices && <TabsTrigger value="invoices">{t("tabs.invoices")}</TabsTrigger>}
      </TabsList>
      <TabsContent value="orders"><Orders home={data} last={last} onOpen={(id) => go({ order: id })} /></TabsContent>
      <TabsContent value="rfqs"><List empty={t("rfq.none")} rows={data.rfqs} render={(r) => <Row key={r.id} testId="portal-rfq-row" title={r.number} onOpen={() => go({ rfq: r.id })} text={[r.title, r.due && t("rfq.before", { day: formatDate(r.due) })]}
        badge={<StatusBadge status={r.answer === "responded" ? "success" : r.open && r.answer === "invited" ? "warning" : "neutral"} label={t(`rfq.${r.answer !== "invited" ? r.answer : r.open ? "to_answer" : "closed"}`)} />} />} /></TabsContent>
      {invoices && <TabsContent value="invoices" className="space-y-6">
        {data.features.allow_invoices && <InvoiceForm session={session} home={data} orderId={params.get("for") ?? ""} onEnd={onEnd} onSent={refresh} />}
        <Invoices home={data} />
      </TabsContent>}
    </Tabs>}
  </Shell>;
}

function List<T>({ rows, empty, render }: { rows: T[]; empty: string; render: (row: T) => ReactNode }) {
  const { t } = useTranslation("portal");
  const [shown, setShown] = useState(20);
  if (!rows.length) return <p className="rounded-md border border-border p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return <><ul className="space-y-2">{rows.slice(0, shown).map(render)}</ul>
    {rows.length > shown && <Button variant="outline" className="mt-3 min-h-11 w-full" onClick={() => setShown(shown + 20)}>{t("show_more", { count: rows.length - shown })}</Button>}</>;
}

function Row({ title, text, amount, badge, onOpen, testId }: { title: string; text: (string | null | false | undefined)[]; amount?: string; badge?: ReactNode; onOpen?: () => void; testId: string }) {
  const body = <><span className="min-w-0 flex-1 basis-48"><span className="block break-words font-semibold">{title}</span><span className="block break-words text-sm text-muted-foreground">{text.filter(Boolean).join(" · ")}</span></span>
    {amount && <span className="whitespace-nowrap tabular-nums">{amount}</span>}{badge}</>;
  return <li data-testid={testId} className="rounded-md border border-border bg-card">{onOpen
    ? <button type="button" onClick={onOpen} className="flex w-full flex-wrap items-center gap-3 rounded-md p-4 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{body}</button>
    : <div className="flex flex-wrap items-center gap-3 p-4">{body}</div>}</li>;
}

function Orders({ home, last, onOpen }: { home: PortalHome; last: (kind: PortalSubmission["kind"], id: string) => PortalSubmission | undefined; onOpen: (id: string) => void }) {
  const { t } = useTranslation("portal");
  const label = (o: PortalHome["orders"][number]): [string, string] => {
    const answer = last("confirmation", o.id);
    if (answer?.status === "pending") return ["info", t("order.waiting")];
    if (home.features.allow_confirmations && needsConfirmation(o)) return ["warning", t("order.to_confirm")];
    return [o.status === "delivered" ? "success" : o.status === "cancelled" ? "error" : "neutral", t(`order.status.${o.status}`)];
  };
  // À confirmer d'abord, puis les plus récentes (ordre du serveur).
  const rows = [...home.orders].sort((a, b) => Number(label(b)[0] === "warning") - Number(label(a)[0] === "warning"));
  return <List empty={t("order.none")} rows={rows} render={(o) => { const [tone, text] = label(o); return <Row key={o.id} testId="portal-order-row" title={o.number} amount={formatMoney(o.total, o.currency)} onOpen={() => onOpen(o.id)}
    text={[t("order.placed", { day: formatDate(o.date) }), (o.confirmed_date ?? o.expected_date) && t("order.delivery", { day: formatDate(o.confirmed_date ?? o.expected_date) })]} badge={<StatusBadge status={tone} label={text} />} />; }} />;
}

const Back = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <Button variant="ghost" className="-ml-3 min-h-11 print:hidden" onClick={onClick}><ArrowLeft className="size-4" aria-hidden />{children}</Button>;

function Answer({ answer }: { answer?: PortalSubmission }) {
  const { t } = useTranslation("portal");
  if (!answer) return null;
  return <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3 text-sm" data-testid={`portal-answer-${answer.kind}`}>
    <StatusBadge status={TONE[answer.status]} label={t(`answer.${answer.status}`)} />
    <span>{t(`answer.${answer.kind}`, { when: formatDateTime(answer.created_at) })}{answer.date && ` · ${formatDate(answer.date)}`}</span>
    {answer.comment && <span className="w-full break-words text-destructive">{t("answer.reason", { reason: answer.comment })}</span>}
  </div>;
}

function useDetail<T>(action: "order" | "rfq", id: string, session: string, onEnd: (expired: boolean) => void) {
  const query = useQuery({ queryKey: ["supplier-portal", action, id, session], retry: false, queryFn: () => portalCall<T>(action, { [action === "order" ? "po_id" : "rfq_id"]: id }, session) });
  const expired = query.isError && portalErrorKey(query.error) === "session_expired";
  useEffect(() => { if (expired) onEnd(true); }, [expired]); // eslint-disable-line react-hooks/exhaustive-deps
  return query;
}

type ViewProps = { id: string; session: string; home: PortalHome; onBack: () => void; onEnd: (expired: boolean) => void; onChanged: () => Promise<unknown> };

function OrderView({ id, session, home, answers, onBack, onInvoice, onEnd, onChanged }: ViewProps & { answers: (PortalSubmission | undefined)[]; onInvoice: () => void }) {
  const { t } = useTranslation("portal");
  const order = useDetail<PortalOrderDetail>("order", id, session, onEnd);
  const pdf = useAction(onEnd);
  if (order.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (!order.data) return <div className="space-y-3"><Back onClick={onBack}>{t("tabs.orders")}</Back><Problem error={order.error} /></div>;
  const o = order.data;
  const active = o.status === "open" || o.status === "partial";
  return <article className="space-y-5" data-testid="portal-order">
    <Back onClick={onBack}>{t("tabs.orders")}</Back>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <h2 className="text-xl font-semibold">{t("order.title", { number: o.number })}</h2>
      <div className="flex flex-wrap gap-2 print:hidden">
        {o.has_pdf ? <Button variant="outline" className="min-h-11 sm:min-h-9" disabled={pdf.busy} onClick={() => void pdf.run(async () => saveFileBlob(await portalOrderPdf(session, id), `${o.number}.pdf`))}><Download className="size-4" aria-hidden />{t("order.download")}</Button>
          : <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => window.print()}><Printer className="size-4" aria-hidden />{t("order.print")}</Button>}
        {home.features.allow_invoices && o.status !== "cancelled" && <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={onInvoice}><FileUp className="size-4" aria-hidden />{t("order.invoice")}</Button>}
      </div>
    </div>
    <Problem error={pdf.error} />
    <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
      {([[t("order.date"), formatDate(o.date)], [t("order.wanted"), o.expected_date ? formatDate(o.expected_date) : "—"], [t("order.promised"), o.confirmed_date ? formatDate(o.confirmed_date) : "—"], [t("order.incoterm"), o.incoterm || "—"]] as const)
        .map(([label, value]) => <div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
    </dl>
    <Lines head={[t("line.description"), t("line.quantity"), t("line.remaining"), t("line.price"), t("line.total")]} rows={o.lines.map((l, i) => ({ key: String(i), cells: [[l.item, l.description].filter(Boolean).join(" · "),
      `${formatNumber(l.quantity, { maximumFractionDigits: 6 })} ${l.unit ?? ""}`, formatNumber(l.remaining, { maximumFractionDigits: 6 }), formatNumber(l.unit_price, { maximumFractionDigits: 4 }), formatMoney(l.total, o.currency)] }))}
      foot={t("order.total", { amount: formatMoney(o.total, o.currency) })} />
    {answers.map((a) => <Answer key={a?.id ?? "none"} answer={a} />)}
    {active && home.features.allow_confirmations && <ConfirmForm key={`${o.confirmed_date}`} order={o} session={session} onEnd={onEnd} onSent={onChanged} />}
    {active && home.features.allow_shipments && <ShipmentForm order={o} session={session} onEnd={onEnd} onSent={onChanged} />}
  </article>;
}

/** Tableau à l'ordinateur, blocs étiquetés au téléphone. */
function Lines({ head, rows, foot }: { head: string[]; rows: { key: string; cells: ReactNode[] }[]; foot?: string }) {
  return <div className="rounded-md border border-border">
    <table className="w-full text-sm">
      <thead className="max-sm:sr-only print:table-header-group"><tr className="border-b border-border text-left text-muted-foreground">{head.map((h, i) => <th key={h} scope="col" className={i ? "p-3 text-right font-medium" : "p-3 font-medium"}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key} className="border-b border-border last:border-0 max-sm:block max-sm:p-3">{r.cells.map((cell, i) => <td key={head[i]}
        className={i ? "p-3 text-right tabular-nums max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:px-0 max-sm:py-1" : "break-words p-3 font-medium max-sm:block max-sm:px-0 max-sm:py-1"}>
        {i > 0 && <span className="text-muted-foreground sm:hidden" aria-hidden>{head[i]}</span>}{cell}</td>)}</tr>)}</tbody>
    </table>
    {foot && <p className="border-t border-border p-3 text-right font-semibold tabular-nums">{foot}</p>}
  </div>;
}

const Field = ({ id, label, children, wide }: { id: string; label: string; children: ReactNode; wide?: boolean }) => <div className={wide ? "space-y-1 sm:col-span-2" : "space-y-1"}><Label htmlFor={id}>{label}</Label>{children}</div>;

function ConfirmForm({ order, session, onEnd, onSent }: { order: PortalOrderDetail; session: string; onEnd: (expired: boolean) => void; onSent: () => Promise<unknown> }) {
  const { t } = useTranslation("portal");
  const today = localIsoDate();
  const known = order.confirmed_date ?? order.expected_date;
  const [date, setDate] = useState(known && known >= today ? known : "");
  const [reference, setReference] = useState(order.supplier_reference ?? "");
  const [comment, setComment] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const action = useAction(onEnd);
  return <form className="space-y-4 rounded-md border border-border bg-card p-4 print:hidden" data-testid="portal-confirm" onSubmit={(e) => { e.preventDefault(); void action.run(async () => {
    const answer = await portalCall<{ status: string }>("confirm", { po_id: order.id, expected_date: date, reference, comment }, session);
    setDone(answer.status); await onSent();
  }); }}>
    <h3 className="font-semibold">{t(order.confirmed ? "confirm.change" : "confirm.title")}</h3>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="portal-confirm-date" label={t("confirm.date")}><Input id="portal-confirm-date" type="date" required min={today} className={field} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field id="portal-confirm-reference" label={t("confirm.reference")}><Input id="portal-confirm-reference" maxLength={80} className={field} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
      <Field id="portal-confirm-comment" label={t("comment")} wide><Textarea id="portal-confirm-comment" maxLength={1000} className="text-base sm:text-sm" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
    </div>
    <Problem error={action.error} />
    {done && <p role="status" className="text-sm text-success">{t(done === "accepted" ? "confirm.accepted" : "sent_to_buyer")}</p>}
    <Button type="submit" className="min-h-12 max-sm:w-full sm:min-h-10" disabled={action.busy || !date}>{t(order.confirmed ? "confirm.send_change" : "confirm.send")}</Button>
  </form>;
}

function ShipmentForm({ order, session, onEnd, onSent }: { order: PortalOrderDetail; session: string; onEnd: (expired: boolean) => void; onSent: () => Promise<unknown> }) {
  const { t } = useTranslation("portal");
  const [form, setForm] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const action = useAction(onEnd);
  const input = (name: string, type = "text", max = 120) => <Field key={name} id={`portal-ship-${name}`} label={t(`shipment.${name}`)}><Input id={`portal-ship-${name}`} type={type} maxLength={max} className={field} value={form[name] ?? ""} onChange={(e) => setForm({ ...form, [name]: e.target.value })} /></Field>;
  const filled = ["carrier", "bill_of_lading", "containers", "departure_date", "eta"].some((k) => form[k]?.trim());
  return <details className="rounded-md border border-border bg-card print:hidden" data-testid="portal-shipment">
    <summary className="min-h-12 cursor-pointer p-4 font-semibold">{t("shipment.title")}</summary>
    <form className="space-y-4 p-4 pt-0" onSubmit={(e) => { e.preventDefault(); void action.run(async () => { await portalCall("ship", { po_id: order.id, ...form }, session); setDone(true); setForm({}); await onSent(); }); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        {input("carrier")}
        {order.import && <Field id="portal-ship-mode" label={t("shipment.mode")}><select id="portal-ship-mode" className={selectField} value={form.transport_mode ?? ""} onChange={(e) => setForm({ ...form, transport_mode: e.target.value })}>
          <option value="">—</option>{MODES.map((m) => <option key={m} value={m}>{t(`shipment.modes.${m}`)}</option>)}</select></Field>}
        {order.import && [input("bill_of_lading", "text", 60), input("containers", "text", 300), input("vessel")]}
        {input("departure_date", "date")}{input("eta", "date")}
        <Field id="portal-ship-comment" label={t("comment")} wide><Textarea id="portal-ship-comment" maxLength={1000} className="text-base sm:text-sm" value={form.comment ?? ""} onChange={(e) => setForm({ ...form, comment: e.target.value })} /></Field>
      </div>
      <Problem error={action.error} />
      {done && <p role="status" className="text-sm text-success">{t("sent_to_buyer")}</p>}
      <Button type="submit" className="min-h-12 max-sm:w-full sm:min-h-10" disabled={action.busy || !filled}>{t("shipment.send")}</Button>
    </form>
  </details>;
}

function RfqView({ id, session, home, onBack, onEnd, onChanged }: ViewProps) {
  const { t } = useTranslation("portal");
  const rfq = useDetail<PortalRfqDetail>("rfq", id, session, onEnd);
  if (rfq.isPending) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>;
  if (!rfq.data) return <div className="space-y-3"><Back onClick={onBack}>{t("tabs.rfqs")}</Back><Problem error={rfq.error} /></div>;
  return <article className="space-y-5" data-testid="portal-rfq"><Back onClick={onBack}>{t("tabs.rfqs")}</Back>
    <div><h2 className="text-xl font-semibold">{t("rfq.title", { number: rfq.data.number })}</h2>
      <p className="break-words text-sm text-muted-foreground">{[rfq.data.title, rfq.data.due && t("rfq.before", { day: formatDate(rfq.data.due) })].filter(Boolean).join(" · ")}</p></div>
    <QuoteForm rfq={rfq.data} session={session} home={home} editable={rfq.data.open && home.features.allow_quotes} onEnd={onEnd} onSent={onChanged} />
  </article>;
}

function QuoteForm({ rfq, session, home, editable, onEnd, onSent }: { rfq: PortalRfqDetail; session: string; home: PortalHome; editable: boolean; onEnd: (expired: boolean) => void; onSent: () => Promise<unknown> }) {
  const { t } = useTranslation("portal");
  const own = home.supplier.currency;
  const show = (n: number | null) => (n === null ? "" : formatNumber(n, { maximumFractionDigits: 4, useGrouping: false }));
  const [lines, setLines] = useState(() => Object.fromEntries(rfq.lines.map((l) => [l.id, { price: show(l.unit_price), delay: l.lead_time_days?.toString() ?? "", notes: l.notes ?? "" }])));
  const [form, setForm] = useState({ currency: rfq.answer === "responded" ? rfq.currency ?? home.company.currency : own && rfq.currencies.includes(own) ? own : home.company.currency,
    valid_until: rfq.valid_until && rfq.valid_until >= localIsoDate() ? rfq.valid_until : "", payment_terms: rfq.payment_terms?.toString() ?? "", incoterm: rfq.incoterm ?? "", reference: rfq.reference ?? "" });
  const [done, setDone] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const action = useAction(onEnd);
  const priced = rfq.lines.filter((l) => lines[l.id].price.trim());
  const bad = priced.some((l) => !(parseDecimalInput(lines[l.id].price) > 0));
  const total = bad ? NaN : priced.reduce((sum, l) => sum + parseDecimalInput(lines[l.id].price) * l.quantity, 0);
  const set = (id: string, patch: Partial<{ price: string; delay: string; notes: string }>) => setLines((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const send = (decline: boolean) => action.run(async () => {
    await portalCall("quote", { rfq_id: rfq.id, decline, ...form, quotes: decline ? [] : priced.map((l) => ({ line_id: l.id, unit_price: String(Math.round(parseDecimalInput(lines[l.id].price) * 10_000) / 10_000), lead_time_days: lines[l.id].delay, notes: lines[l.id].notes })) }, session);
    setDone(decline ? "declined_thanks" : "sent"); setDeclining(false); await onSent();
  });
  const quantity = (l: PortalRfqDetail["lines"][number]) => `${formatNumber(l.quantity, { maximumFractionDigits: 6 })} ${l.unit ?? ""}`.trim();
  const name = (l: PortalRfqDetail["lines"][number]) => <span>{[l.item, l.description].filter(Boolean).join(" · ")}{l.needed_by && <span className="block text-xs font-normal text-muted-foreground">{t("line.needed", { day: formatDate(l.needed_by) })}</span>}</span>;

  if (!editable) return <div className="space-y-4"><p role="status" className="text-sm">{t(rfq.open ? "errors.feature_closed" : "errors.rfq_closed")}</p>
    <Lines head={[t("line.description"), t("line.quantity"), t("line.your_price")]} rows={rfq.lines.map((l) => ({ key: l.id, cells: [name(l), quantity(l), l.unit_price === null ? "—" : formatMoney(l.unit_price, rfq.currency ?? home.company.currency)] }))} /></div>;
  return <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); void send(false); }}>
    <p className="text-sm text-muted-foreground">{t("rfq.help")}</p>
    <Lines head={[t("line.description"), t("line.quantity"), t("line.your_price"), t("line.delay")]} rows={rfq.lines.map((l) => ({ key: l.id, cells: [name(l), quantity(l),
      <Input key="p" aria-label={t("line.price_of", { line: l.description })} inputMode="decimal" className={`${field} ml-auto w-36 text-right`} value={lines[l.id].price} aria-invalid={lines[l.id].price.trim() !== "" && !(parseDecimalInput(lines[l.id].price) > 0)} onChange={(e) => set(l.id, { price: e.target.value })} />,
      <Input key="d" aria-label={t("line.delay_of", { line: l.description })} inputMode="numeric" maxLength={4} className={`${field} ml-auto w-24 text-right`} value={lines[l.id].delay} onChange={(e) => set(l.id, { delay: e.target.value.replace(/\D/g, "") })} />] }))}
      foot={priced.length && !bad ? t("order.total", { amount: formatMoney(total, form.currency) }) : undefined} />
    <div className="grid gap-4 sm:grid-cols-3">
      <Field id="portal-quote-currency" label={t("rfq.currency")}><select id="portal-quote-currency" className={selectField} value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>{rfq.currencies.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field id="portal-quote-valid" label={t("rfq.valid_until")}><Input id="portal-quote-valid" type="date" min={localIsoDate()} className={field} value={form.valid_until} onChange={(e) => setForm({ ...form, valid_until: e.target.value })} /></Field>
      <Field id="portal-quote-terms" label={t("rfq.payment_terms")}><Input id="portal-quote-terms" inputMode="numeric" maxLength={3} className={field} value={form.payment_terms} onChange={(e) => setForm({ ...form, payment_terms: e.target.value.replace(/\D/g, "") })} /></Field>
      <Field id="portal-quote-incoterm" label={t("order.incoterm")}><select id="portal-quote-incoterm" className={selectField} value={form.incoterm} onChange={(e) => setForm({ ...form, incoterm: e.target.value })}><option value="">—</option>{INCOTERMS.map((i) => <option key={i}>{i}</option>)}</select></Field>
      <Field id="portal-quote-reference" label={t("rfq.reference")}><Input id="portal-quote-reference" maxLength={80} className={field} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} /></Field>
    </div>
    {bad && <p role="alert" className="text-sm text-destructive">{t("errors.invalid_quote")}</p>}
    <Problem error={action.error} />
    {done && <p role="status" className="text-sm text-success">{t(`rfq.${done}`)}</p>}
    {declining ? <div className="space-y-3 rounded-md border border-border p-4"><p className="text-sm">{t("rfq.decline_sure")}</p><div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-11" onClick={() => setDeclining(false)}>{t("rfq.keep")}</Button><Button type="button" variant="destructive" className="min-h-11" disabled={action.busy} onClick={() => void send(true)}>{t("rfq.decline")}</Button></div></div>
    : <div className="flex flex-wrap gap-2"><Button type="submit" className="min-h-12 max-sm:w-full sm:min-h-10" disabled={action.busy || bad || !priced.length}>{t(rfq.answer === "responded" ? "rfq.send_again" : "rfq.send")}</Button>
      {rfq.answer !== "declined" && <Button type="button" variant="ghost" className="min-h-12 max-sm:w-full sm:min-h-10" disabled={action.busy} onClick={() => setDeclining(true)}>{t("rfq.decline")}</Button>}</div>}
  </form>;
}

function InvoiceForm({ session, home, orderId, onEnd, onSent }: { session: string; home: PortalHome; orderId: string; onEnd: (expired: boolean) => void; onSent: () => Promise<unknown> }) {
  const { t } = useTranslation("portal");
  const empty = { po_id: home.orders.some((o) => o.id === orderId) ? orderId : "", invoice_number: "", invoice_date: localIsoDate(), subtotal: "", tax: "", comment: "" };
  const [form, setForm] = useState(empty);
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState(0);
  const [done, setDone] = useState(false);
  const action = useAction(onEnd);
  const net = parseDecimalInput(form.subtotal), tax = form.tax.trim() ? parseDecimalInput(form.tax) : 0;
  const currency = home.orders.find((o) => o.id === form.po_id)?.currency ?? home.supplier.currency ?? home.company.currency;
  const valid = form.invoice_number.trim() && form.invoice_date && net > 0 && tax >= 0 && file;
  const set = (patch: Partial<typeof empty>) => { setDone(false); setForm({ ...form, ...patch }); };
  return <form className="space-y-4 rounded-md border border-border bg-card p-4" data-testid="portal-invoice" onSubmit={(e) => { e.preventDefault(); if (!valid) return; void action.run(async () => {
    await portalInvoice(session, { po_id: form.po_id, invoice_number: form.invoice_number, invoice_date: form.invoice_date, subtotal: net.toFixed(2), tax_amount: tax.toFixed(2), comment: form.comment }, file);
    setForm({ ...empty, po_id: "" }); setFile(null); setVersion(version + 1); setDone(true); await onSent();
  }); }}>
    <h2 className="font-semibold">{t("invoice.title")}</h2>
    <div className="grid gap-4 sm:grid-cols-2">
      <Field id="portal-invoice-order" label={t("invoice.order")}><select id="portal-invoice-order" className={selectField} value={form.po_id} onChange={(e) => set({ po_id: e.target.value })}><option value="">{t("invoice.no_order")}</option>
        {home.orders.filter((o) => o.status !== "cancelled").map((o) => <option key={o.id} value={o.id}>{o.number}</option>)}</select></Field>
      <Field id="portal-invoice-number" label={t("invoice.number")}><Input id="portal-invoice-number" required maxLength={60} className={field} value={form.invoice_number} onChange={(e) => set({ invoice_number: e.target.value })} /></Field>
      <Field id="portal-invoice-date" label={t("invoice.date")}><Input id="portal-invoice-date" type="date" required max={localIsoDate()} className={field} value={form.invoice_date} onChange={(e) => set({ invoice_date: e.target.value })} /></Field>
      <Field id="portal-invoice-net" label={t("invoice.net", { currency })}><Input id="portal-invoice-net" required inputMode="decimal" className={`${field} text-right`} value={form.subtotal} aria-invalid={form.subtotal !== "" && !(net > 0)} onChange={(e) => set({ subtotal: e.target.value })} /></Field>
      <Field id="portal-invoice-tax" label={t("invoice.tax", { currency })}><Input id="portal-invoice-tax" inputMode="decimal" className={`${field} text-right`} value={form.tax} aria-invalid={!(tax >= 0)} onChange={(e) => set({ tax: e.target.value })} /></Field>
      <Field id="portal-invoice-file" label={t("invoice.file")}><Input key={version} id="portal-invoice-file" type="file" required accept="application/pdf,image/png,image/jpeg" className="h-12 pt-2.5 text-sm sm:h-10 sm:pt-2" onChange={(e) => { setDone(false); setFile(e.target.files?.[0] ?? null); }} /></Field>
      <Field id="portal-invoice-comment" label={t("comment")} wide><Textarea id="portal-invoice-comment" maxLength={1000} className="text-base sm:text-sm" value={form.comment} onChange={(e) => set({ comment: e.target.value })} /></Field>
    </div>
    {net > 0 && tax >= 0 && <p className="text-right font-semibold tabular-nums">{t("order.total", { amount: formatMoney(net + tax, currency) })}</p>}
    <Problem error={action.error} />
    {done && <p role="status" className="text-sm text-success">{t("invoice.sent")}</p>}
    <Button type="submit" className="min-h-12 max-sm:w-full sm:min-h-10" disabled={action.busy || !valid}>{action.busy && <Loader2 className="animate-spin" aria-hidden />}{t("invoice.send")}</Button>
  </form>;
}

function Invoices({ home }: { home: PortalHome }) {
  const { t } = useTranslation("portal");
  const waiting = home.submissions.filter((s) => s.kind === "invoice" && s.status !== "accepted");
  return <section className="space-y-3"><h2 className="font-semibold">{t("invoice.list")}</h2>
    {waiting.length > 0 && <ul className="space-y-2">{waiting.map((s) => <Row key={s.id} testId="portal-deposit-row" title={s.number} text={[t("answer.invoice", { when: formatDateTime(s.created_at) }), s.comment && t("answer.reason", { reason: s.comment })]} badge={<StatusBadge status={TONE[s.status]} label={t(`answer.${s.status}`)} />} />)}</ul>}
    {home.invoices && <List empty={t("invoice.none")} rows={home.invoices} render={(i) => <Row key={i.number} testId="portal-invoice-row" title={i.number} amount={formatMoney(i.total, i.currency)}
      text={[formatDate(i.date), i.status === "paid" ? i.paid_on && t("invoice.paid_on", { day: formatDate(i.paid_on) }) : i.due && t("invoice.due", { day: formatDate(i.due) })]}
      badge={<StatusBadge status={i.status === "paid" ? "success" : i.status === "received" ? "neutral" : "info"} label={t(`invoice.status.${i.status}`)} />} />} />}
  </section>;
}
