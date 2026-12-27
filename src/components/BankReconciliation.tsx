import { useTranslation } from "react-i18next";
import { useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { amount, day, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { TreasuryEntryLines } from "@/components/TreasuryEntryLines";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { useApplyStatementRules, useEnsureStatementRules, useStatementRuleMatches, useStatementRules, type RuleMatch } from "@/hooks/use-statement-rules";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { money as formatMoney } from "@/lib/ar-invoice-print";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTreasuryAccounts, useTreasuryMovements, useTreasurySettingsRow } from "@/hooks/use-treasury-accounts";
import {
  useAutoReconcile, useCancelStatement, useImportStatement, useMatchGroups, useMatchLines, usePostStatementLine, usePrepareReconciliation, useReconciliationsFor,
  useReopenReconciliation, useStatementRows, useStatements, useUnmatchLine, useValidateReconciliation, type MatchGroup, type Reconciliation, type StatementRow,
} from "@/hooks/use-bank-reconciliation";
import { detectStatementColumns, missingStatementColumns, readStatementLines, statementSummary, STATEMENT_COLUMNS, type StatementMapping } from "@/lib/bank-statement";
import { readTableFile, TABLE_FILE_ACCEPT, type TableFile } from "@/lib/table-file";
import { KIND_LABEL, SOURCE_LABEL, type TreasuryAccount } from "@/lib/treasury-accounts";
import { entryPayload, entryReady, entryTotals, matchGap, newLine, parseAmount, partyLink } from "@/lib/treasury-entry";
import type { TreasuryMovement } from "@/hooks/use-treasury-accounts";
import { appPrompt } from "@/lib/app-dialogs";
import type { DocumentPdf } from "@/lib/document-pdf";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";

/*
 * Rapprochement bancaire (V71, V515) : import du relevé de la banque (Excel ou CSV), contrôle des soldes, rapprochement
 * automatique du compte entier (règlements groupés, écarts tolérés, règles), puis à la main ligne par ligne ou par groupe,
 * comptabilisation des lignes inconnues de l'ERP, état de rapprochement, validation et réouverture motivée.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const d = (s: string) => formatDate(s);
const TOUCH = "max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base";
const rowId = (r: { id: string }) => r.id;
const FIELD_LABEL = lazyValue<Record<keyof typeof STATEMENT_COLUMNS, string>>(() => ({ date: tr("treasury:common.date"), label: tr("treasury:common.description"), amount: tr("treasury:common.amount"),
  debit: tr("treasury:reconciliation.debit"), credit: tr("treasury:reconciliation.credit"), reference: tr("treasury:common.reference"), balance: tr("treasury:reconciliation.balance_optional") }));

export function BankReconciliation() {
  useTranslation("treasury");
  const { data: accounts = [], isPending } = useTreasuryAccounts();
  const { data: access } = useMyAccess();
  const p = access?.permissions ?? [];
  const can = { import: p.includes("treasury.import_statement"), match: p.includes("treasury.match"), validate: p.includes("treasury.validate_recon"), post: p.includes("treasury.create_txn"), reopen: p.includes("treasury.reopen_recon"), receipt: p.includes("ar.receipt"), pay: p.includes("ap.pay") };
  // Règles d'affectation préconfigurées installées une fois, à la première ouverture du rapprochement (V176).
  useEnsureStatementRules(can.import || can.match || can.post);
  const { query: settingsRow } = useTreasurySettingsRow();
  const applyRules = useApplyStatementRules();
  const auto = useAutoReconcile();
  const banks = accounts.filter((a) => a.is_active);
  const [params] = useSearchParams();
  const [account, setAccount] = useState(params.get("account") ?? "");
  const current = banks.find((a) => a.id === account) ?? banks[0];
  const [statementId, setStatementId] = useState<string | null>(null);
  const { data: statements = [] } = useStatements(current?.id ?? null);
  const statement = statements.find((s) => s.id === statementId) ?? statements[0] ?? null;
  const [importing, setImporting] = useState(false);

  if (isPending) return <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>;
  if (banks.length === 0) return <p className="text-xs text-muted-foreground p-4">{tr("treasury:reconciliation.none_active")}</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1 min-w-0 w-full sm:w-auto"><Label className="block text-xs" htmlFor="rec-account">{tr("treasury:common.account")}</Label>
          <select id="rec-account" className="w-full min-w-0 sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" value={current?.id ?? ""} onChange={(e) => { setAccount(e.target.value); setStatementId(null); }}>
            {banks.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
          </select></div>
        <div className="space-y-1 min-w-0 w-full sm:w-auto"><Label className="block text-xs" htmlFor="rec-statement">{tr("treasury:reconciliation.statement")}</Label>
          <select id="rec-statement" className="w-full min-w-0 sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" value={statement?.id ?? ""} onChange={(e) => setStatementId(e.target.value)} disabled={statements.length === 0}>
            {statements.length === 0 && <option value="">{tr("treasury:reconciliation.no_statement")}</option>}
            {statements.map((s) => <option key={s.id} value={s.id}>{tr("treasury:reconciliation.statement_option", { from: d(s.period_start), to: d(s.period_end), balance: fmt(s.closing_balance) })}</option>)}
          </select></div>
        <p className="text-xs text-muted-foreground pb-1.5">{tr("treasury:reconciliation.book_label")}{" "}<span className="font-medium text-foreground tabular-nums">{fmt(current.balance)} {current.currency}</span></p>
        <div className="ml-auto flex flex-wrap gap-2">
          {can.match && statements.length > 0 && <Button size="sm" variant="outline" className="text-xs" title={tr("treasury:matching.auto_help")} disabled={auto.isPending} onClick={() => auto.mutate(current.id)}>
            {auto.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{tr("treasury:reconciliation.auto")}</Button>}
          {can.import && <Button size="sm" className="text-xs" onClick={() => setImporting(true)}>{tr("treasury:reconciliation.import")}</Button>}</div>
      </div>
      {statement && <StatementPanel key={statement.id} account={current} statement={statement} can={can} />}
      <ReconciliationPanel accountId={current.id} accountLabel={`${current.name}${current.account_number ? ` · ${current.account_number}` : ""}`} can={can} lastStatementEnd={statements[0]?.period_end ?? null} currency={current.currency ?? null} />
      {importing && <ImportStatementDialog accountId={current.id} accountName={current.name} lastClosing={statements[0]?.closing_balance ?? null} lastEnd={statements[0]?.period_end ?? null}
        onClose={() => setImporting(false)} onDone={(id) => {
          setStatementId(id); setImporting(false);
          // Paramètre « Comptabiliser à l'import les lignes reconnues » : frais / agios / intérêts passés sans saisie.
          if (id && can.post && (settingsRow.data as any)?.auto_apply_statement_rules === true) applyRules.mutate(id);
        }} />}
    </div>
  );
}

type Statement = { id: string; period_start: string; period_end: string; opening_balance: number; closing_balance: number; file_name: string | null };
function StatementPanel({ account, statement, can }: { account: TreasuryAccount; statement: Statement; can: Record<string, boolean> }) {
  const { data: rows = [], isLoading } = useStatementRows(statement.id);
  const { data: moves = [] } = useTreasuryMovements();
  const cancel = useCancelStatement();
  const unmatch = useUnmatchLine();
  const [matching, setMatching] = useState<StatementRow[] | null>(null);
  const [posting, setPosting] = useState<StatementRow | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  // Un rapprochement groupé relie plusieurs mouvements à une ligne : on les retrouve par le groupe.
  const byMatch = useMemo(() => {
    const m = new Map<string, TreasuryMovement[]>();
    for (const x of moves) if (x.match_id) m.set(x.match_id, [...(m.get(x.match_id) ?? []), x]);
    return m;
  }, [moves]);
  const { data: ruleMatches = [] } = useStatementRuleMatches(statement.id);
  const matchByLine = useMemo(() => new Map(ruleMatches.map((m) => [m.line_id, m])), [ruleMatches]);
  const applyRules = useApplyStatementRules();
  const opened = useMemo(() => rows.filter((r) => !r.match_id), [rows]);
  const open = opened.length;
  const sel = useSelection<StatementRow>(opened, rowId);
  const movesOf = (r: StatementRow) => (r.match_id ? byMatch.get(r.match_id) ?? [] : []);
  const erp = (r: StatementRow) => {
    const m = movesOf(r);
    return m.length > 1 ? tr("treasury:matching.grouped", { n: m.length, label: m[0].reference || m[0].description || "" })
      : m.length === 1 ? [m[0].description, m[0].journal_entry?.piece_number].filter(Boolean).join(" · ") : "";
  };
  const state = (r: StatementRow) => (r.match_id ? tr("treasury:reconciliation.matched") : tr("treasury:reconciliation.to_match"));
  const show = (e: HTMLElement, lines: StatementRow[]) => { trigger.current = e; setMatching(lines); };
  return (
    <section aria-label={tr("treasury:reconciliation.statement")} className="card-elevated p-4 space-y-2">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">{tr("treasury:reconciliation.statement_title", { from: d(statement.period_start), to: d(statement.period_end) })}</h2>
          <p className="text-xs text-muted-foreground" data-testid="statement-summary">{tr("treasury:reconciliation.summary", { opening: fmt(statement.opening_balance), closing: fmt(statement.closing_balance), lines: rows.length, open })}{statement.file_name ? ` · ${statement.file_name}` : ""}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {can.post && ruleMatches.length > 0 && <Button size="sm" className="text-xs" data-testid="apply-statement-rules" disabled={applyRules.isPending}
            onClick={() => applyRules.mutate(statement.id)}>{tr("treasury:reconciliation.post_recognised", { lines: ruleMatches.length })}</Button>}
          {can.import && open === rows.length && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate(statement.id)}>{tr("treasury:reconciliation.cancel_statement")}</Button>}
        </div>
      </div>
      {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <>
        {can.match && <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-statement">
          <span className="tabular-nums">{fmt(sel.chosen.reduce((t, r) => t + Number(r.amount), 0))} {account.currency}</span>
          <BulkButton count={sel.chosen.length} label={tr("treasury:matching.match_together")} onClick={() => setMatching(sel.chosen)} />
        </BulkBar>}
        <LedgerList<StatementRow> id="treasury-statement-lines" rows={rows} rowKey={rowId} testId="statement-lines" rowTestId="statement-line" label={tr("treasury:reconciliation.statement_lines")} empty="—"
          onFilter={sel.clear} rowClass={(r) => (r.match_id ? undefined : "bg-warning/5")}
          heads={(shown) => ({ select: <SelectAllHead sel={sel} pageIds={shown.filter((r) => !r.match_id).map(rowId)} label={tr("treasury:matching.select_all")} /> })}
          tools={(shown) => <ExportButtons label={tr("treasury:reconciliation.export")} filename={`releve-${statement.period_end}`} sheetName={tr("treasury:reconciliation.statement")}
            rows={shown.map((r) => ({ date: r.line_date, libelle: r.description ?? "", reference: r.reference ?? "", montant: Number(r.amount), rapproche: r.match_id ? tr("treasury:common.yes") : tr("treasury:common.no"),
              mouvement: movesOf(r).map((m) => m.description).filter(Boolean).join(" ; "), ecart: Number(r.match?.difference ?? 0) || "" }))}
            columns={[{ key: "date", header: tr("treasury:common.date"), width: 12 }, { key: "libelle", header: tr("treasury:common.description"), width: 40 }, { key: "reference", header: tr("treasury:common.reference"), width: 16 },
              { key: "montant", header: tr("treasury:common.amount"), width: 14 }, { key: "rapproche", header: tr("treasury:transactions.reconciled"), width: 10 }, { key: "mouvement", header: tr("treasury:reconciliation.erp_movement"), width: 40 },
              { key: "ecart", header: tr("treasury:reconciliation.difference"), width: 12 }]} />}
          columns={[
            ...(can.match ? [{ key: "select", label: tr("treasury:matching.selection"), kind: "selection" as const, pin: "start" as const,
              render: (r: StatementRow) => (r.match_id ? <td className="w-8 max-md:hidden" /> : <SelectCell sel={sel} id={r.id} label={tr("treasury:matching.select_line", { label: r.description ?? d(r.line_date) })} />) }] : []),
            day("date", tr("treasury:common.date"), (r) => r.line_date),
            text("label", tr("treasury:reconciliation.bank_label"), (r) => r.description, { kind: "primary", wide: true }),
            text("reference", tr("treasury:common.reference"), (r) => r.reference, { cellClassName: "font-mono" }),
            { key: "amount", label: tr("treasury:common.amount"), ...RIGHT, text: (r) => fmt(r.amount), sort: (r) => Number(r.amount), cell: (r) => <span className={cn(Number(r.amount) < 0 && "text-destructive")}>{fmt(r.amount)}</span> },
            { key: "state", label: tr("treasury:accounts.state"), filter: "values", text: state, cell: (r) => <StatusBadge status={r.match_id ? "success" : "warning"} label={state(r)} /> },
            { key: "movement", label: tr("treasury:reconciliation.erp_movement"), wide: true, text: erp, cell: (r) => <span className="text-muted-foreground">{erp(r) || "—"}
              {Number(r.match?.difference ?? 0) !== 0 && <span className="block text-foreground">{tr("treasury:matching.gap_posted", { amount: fmt(Number(r.match!.difference)) })}</span>}</span> },
            { key: "actions", label: tr("treasury:common.action"), kind: "actions", pin: "end", cellClassName: "text-right", cell: (r) => <div className="flex flex-wrap justify-end gap-1">
              {can.match && !r.match_id && <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" onClick={(e) => show(e.currentTarget, [r])}>{tr("treasury:reconciliation.match")}</Button>}
              {can.match && can.post && !r.match_id && <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" onClick={(e) => { trigger.current = e.currentTarget; setPosting(r); }}>{tr("treasury:reconciliation.post")}</Button>}
              {can.match && r.match_id && <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" disabled={unmatch.isPending} onClick={() => unmatch.mutate(r.id)}>{tr("treasury:reconciliation.unmatch")}</Button>}</div> },
          ]} />
      </>}
      {matching && <MatchPanel account={account} lines={matching} returnFocusRef={trigger} onClose={() => setMatching(null)} onDone={() => { setMatching(null); sel.clear(); }} />}
      {posting && <PostLinePanel account={account} line={posting} can={can} suggestion={matchByLine.get(posting.id) ?? null} returnFocusRef={trigger} onClose={() => setPosting(null)} />}
    </section>
  );
}

/** Rapprochement à la main : proposition d'un geste, ou plusieurs mouvements cochés face au total des lignes. */
function MatchPanel({ account, lines, onClose, onDone, returnFocusRef }: { account: TreasuryAccount; lines: StatementRow[]; onClose: () => void; onDone: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const only = lines.length === 1 ? lines[0] : null;
  const { data: groups = [], isLoading } = useMatchGroups(only?.id ?? null);
  const { data: moves = [], isPending } = useTreasuryMovements();
  const { query: settings } = useTreasurySettingsRow();
  const match = useMatchLines();
  const open = useMemo(() => moves.filter((m) => m.bank_account_id === account.id && !m.match_id && !m.is_reconciled), [moves, account.id]);
  const sel = useSelection<TreasuryMovement>(open, rowId);
  const save = (transactions: string[]) => match.mutate({ lines: lines.map(rowId), transactions }, { onSuccess: onDone });
  const total = lines.reduce((t, l) => t + Number(l.amount), 0);
  const gap = matchGap(lines, sel.chosen);
  const tolerance = Number(settings.data?.match_amount_tolerance ?? 0);
  const tolerated = gap !== 0 && Math.abs(gap) <= tolerance && !!settings.data?.match_difference_account_id;
  const groupLabel = (g: MatchGroup) => (g.kind === "single" ? null : tr(g.kind === "settlement" ? "treasury:matching.kind_settlement" : "treasury:matching.kind_reference", { n: g.transaction_ids.length }));
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" returnFocusRef={returnFocusRef} className={TOUCH}>
        <DialogHeader><DialogTitle className="text-sm">{only ? tr("treasury:reconciliation.match_title", { date: d(only.line_date), amount: fmt(only.amount) }) : tr("treasury:matching.lines_title", { n: lines.length, amount: fmt(total) })}</DialogTitle>
          <DialogDescription className="text-xs">{only ? `${only.description ?? ""}${only.reference ? ` · ${only.reference}` : ""}` : lines.map((l) => l.description).filter(Boolean).join(" · ")}</DialogDescription></DialogHeader>
        {only && <section aria-label={tr("treasury:reconciliation.suggested")} className="space-y-2">
          <h3 className="text-xs font-semibold">{tr("treasury:reconciliation.suggested")}</h3>
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : groups.length === 0 && <p className="text-xs text-muted-foreground">{tr("treasury:matching.no_suggestion")}</p>}
          {groups.map((g) => (
            <Button variant="outline" key={g.transaction_ids.join()} type="button" data-testid="match-suggestion" disabled={match.isPending} className="h-auto min-h-11 w-full flex-wrap justify-start gap-x-2 whitespace-normal p-2 text-left text-xs" onClick={() => save(g.transaction_ids)}>
              <span className="tabular-nums">{d(g.transaction_date)}</span><span className="font-semibold tabular-nums">{fmt(g.amount)}</span><span className="min-w-0 break-words">{g.description}{g.reference ? ` · ${g.reference}` : ""}</span>
              {groupLabel(g) && <StatusBadge status="info" label={groupLabel(g)!} />}{g.same_reference && <StatusBadge status="success" label={tr("treasury:matching.same_reference")} />}
              {Number(g.difference) !== 0 && <StatusBadge status="warning" label={tr("treasury:matching.gap", { amount: fmt(g.difference) })} />}
            </Button>))}
        </section>}
        <section aria-label={tr("treasury:matching.choose")} className="min-w-0 space-y-2">
          <h3 className="text-xs font-semibold">{tr("treasury:matching.choose")}</h3>
          <LedgerList<TreasuryMovement> id="treasury-open-movements" rows={open} rowKey={rowId} rowTestId="open-movement" label={tr("treasury:matching.choose")} pageSize={10} onRow={(m) => sel.toggle(m.id)}
            empty={isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : tr("treasury:matching.none_open")}
            columns={[{ key: "select", label: tr("treasury:matching.selection"), kind: "selection", pin: "start", render: (m) => <SelectCell sel={sel} id={m.id} label={tr("treasury:transactions.select_row", { label: m.reference ?? m.description ?? "" })} /> },
              day("date", tr("treasury:common.date"), (m) => m.transaction_date), text("label", tr("treasury:common.description"), (m) => m.description, { kind: "primary", wide: true }),
              text("reference", tr("treasury:common.reference"), (m) => m.reference, { cellClassName: "font-mono" }), text("origin", tr("treasury:transactions.origin"), (m) => SOURCE_LABEL[m.source] ?? m.source, { filter: "values" }),
              amount("amount", tr("treasury:common.amount"), (m) => Number(m.amount))]} />
        </section>
        <dl data-testid="match-balance" className="space-y-1 rounded-md bg-muted/30 p-3 text-xs [&>div]:flex [&>div]:justify-between [&_dd]:tabular-nums">
          <div><dt>{tr("treasury:matching.bank_total")}</dt><dd>{fmt(total)}</dd></div><div><dt>{tr("treasury:matching.chosen_total", { n: sel.chosen.length })}</dt><dd>{fmt(total - gap)}</dd></div>
          <div className={cn("font-semibold", gap === 0 ? "text-success" : tolerated ? "text-warning" : "text-destructive")}><dt>{tr("treasury:reconciliation.difference")}</dt><dd>{fmt(gap)}</dd></div></dl>
        {sel.chosen.length > 0 && gap !== 0 && <p className="text-xs text-muted-foreground" role="status">{tolerated ? tr("treasury:matching.tolerated") : tr("treasury:matching.refused", { tolerance: fmt(tolerance) })}</p>}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:reconciliation.close")}</Button>
          <Button size="sm" disabled={sel.chosen.length === 0 || (gap !== 0 && !tolerated) || match.isPending} onClick={() => save(sel.chosen.map(rowId))}>{tr("treasury:matching.submit", { n: sel.chosen.length })}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function PostLinePanel({ account, line, suggestion, can, onClose, returnFocusRef }: { account: TreasuryAccount; line: StatementRow; suggestion: RuleMatch | null; can: Record<string, boolean>; onClose: () => void; returnFocusRef: React.RefObject<HTMLElement | null> }) {
  const post = usePostStatementLine();
  const { data: rules = [] } = useStatementRules();
  const navigate = useNavigate();
  const direction = Number(line.amount) < 0 ? "out" : "in";
  const due = Math.abs(Number(line.amount));
  // Compte, TVA et libellé proposés par la règle d'affectation qui reconnaît la ligne (V176) ; modifiables.
  const rule = suggestion ? rules.find((x) => x.id === suggestion.rule_id) : undefined;
  const [lines, setLines] = useState(() => [newLine({ account: suggestion?.gl_account_id ?? "", tax: rule?.tax_code_id ?? "", amount: String(due) })]);
  const [label, setLabel] = useState(suggestion?.label ?? line.description ?? "");
  const total = entryTotals(lines, () => 0).total;
  const left = Math.round((due - total) * 100) / 100;
  const party = direction === "in" ? can.receipt : can.pay;
  const kind = direction === "in" ? "customer" : "supplier";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" className={TOUCH} returnFocusRef={returnFocusRef}>
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:reconciliation.post_title", { date: d(line.line_date), amount: fmt(line.amount) })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:reconciliation.post_help")}</DialogDescription></DialogHeader>
        {party && <section aria-label={tr(`treasury:matching.party_${kind}`)} className="space-y-2 rounded-md border border-border p-3">
          <p className="text-xs">{tr(`treasury:matching.party_help_${kind}`)}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" className="text-xs max-md:min-h-11" onClick={() => navigate(partyLink(line, account, "settlement"))}>{tr(`treasury:matching.settlement_${kind}`)}</Button>
            <Button size="sm" variant="outline" className="text-xs max-md:min-h-11" onClick={() => navigate(partyLink(line, account, "advance"))}>{tr(`treasury:matching.advance_${kind}`)}</Button></div>
        </section>}
        <div className="space-y-1.5"><Label className="text-xs" htmlFor="pl-label">{tr("treasury:common.description")}</Label>
          <Input id="pl-label" className="h-9 text-xs" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
        <TreasuryEntryLines idPrefix="pl" lines={lines} onChange={setLines} date={line.line_date} currency={account.currency} />
        {left !== 0 && <p role="alert" className="text-xs text-destructive">{tr("treasury:matching.left", { amount: fmt(left) })}</p>}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!entryReady(lines) || left !== 0 || post.isPending} onClick={() => post.mutate({ line: line.id, lines: entryPayload(lines, direction), label }, { onSuccess: onClose })}>{tr("treasury:reconciliation.post_and_match")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function ImportStatementDialog({ accountId, accountName, lastClosing, lastEnd, onClose, onDone }: {
  accountId: string; accountName: string; lastClosing: number | null; lastEnd: string | null; onClose: () => void; onDone: (id: string) => void;
}) {
  const importer = useImportStatement();
  const [file, setFile] = useState<TableFile | null>(null);
  const [mapping, setMapping] = useState<StatementMapping>({});
  const [showColumns, setShowColumns] = useState(false);
  const [opening, setOpening] = useState(lastClosing != null ? String(lastClosing) : "");
  const [closing, setClosing] = useState("");
  const [period, setPeriod] = useState({ from: "", to: "" });
  const { lines, errors, balances } = useMemo(() => (file ? readStatementLines(file.records, mapping) : { lines: [], errors: [], balances: {} }), [file, mapping]);
  const sum = statementSummary(lines);
  const missing = missingStatementColumns(mapping);
  // Soldes lus dans le fichier (colonne Solde, lignes « Ancien / Nouveau solde ») : proposés, toujours modifiables.
  const openingValue = opening !== "" ? opening : balances.opening != null ? String(balances.opening) : "";
  const closingValue = closing !== "" ? closing : balances.closing != null ? String(balances.closing) : "";
  const op = parseAmount(openingValue), cl = parseAmount(closingValue);
  const continuityGap = lastClosing != null && balances.opening != null && Math.round((balances.opening - lastClosing) * 100) !== 0;
  const expected = Math.round((op + sum.total) * 100) / 100;
  const balanced = closingValue !== "" && Number.isFinite(cl) && Math.round(cl * 100) / 100 === expected;
  const from = period.from || sum.from, to = period.to || sum.to;

  const read = async (f: File) => {
    try {
      const t = await readTableFile(f);
      const m = detectStatementColumns(t.headers);
      setFile(t); setMapping(m); setShowColumns(missingStatementColumns(m).length > 0);
    } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="document" className={TOUCH}>
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:reconciliation.import_title", { account: accountName })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:reconciliation.import_help")}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label className="text-xs" htmlFor="st-file">{tr("treasury:reconciliation.file")}</Label>
            <Input id="st-file" type="file" accept={TABLE_FILE_ACCEPT} className="h-8 text-xs" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} /></div>
          {file && <>
            <p className="text-xs text-muted-foreground" data-testid="statement-file-summary">{sum.count
              ? tr("treasury:reconciliation.file_period", { file: file.name, lines: sum.count, from: d(sum.from), to: d(sum.to), total: fmt(sum.total) })
              : tr("treasury:reconciliation.file_empty", { file: file.name })}
              {missing.length > 0 && <span className="text-destructive">{tr("treasury:reconciliation.missing_columns", { columns: missing.join(", ") })}</span>}
              {" "}<Button variant="link" type="button" className="underline" onClick={() => setShowColumns(!showColumns)}>{showColumns ? tr("treasury:reconciliation.hide_columns") : tr("treasury:reconciliation.edit_columns")}</Button></p>
            {errors.length > 0 && <p className="text-xs text-destructive" role="alert">{[...errors.slice(0, 5), ...(errors.length > 5 ? ["…"] : [])].join(" ; ")}</p>}
            {showColumns && <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(Object.keys(STATEMENT_COLUMNS) as (keyof typeof STATEMENT_COLUMNS)[]).map((k) => (
                <div key={k} className="space-y-1"><Label className="text-xs" htmlFor={`st-col-${k}`}>{tr("treasury:reconciliation.column", { name: FIELD_LABEL[k] })}</Label>
                  <select id={`st-col-${k}`} className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={mapping[k] ?? ""} onChange={(e) => setMapping({ ...mapping, [k]: e.target.value || undefined })}>
                    <option value="">{tr("treasury:reconciliation.no_column")}</option>{file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select></div>))}
            </div>}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="space-y-1"><Label className="text-xs" htmlFor="st-from">{tr("treasury:reconciliation.from")}</Label><Input id="st-from" type="date" className="h-8 text-xs" value={from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></div>
              <div className="space-y-1"><Label className="text-xs" htmlFor="st-to">{tr("treasury:accounts.at")}</Label><Input id="st-to" type="date" className="h-8 text-xs" value={to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></div>
              <div className="space-y-1"><Label className="text-xs" htmlFor="st-opening">{tr("treasury:reconciliation.opening")}</Label><Input id="st-opening" inputMode="decimal" className="h-8 text-xs" value={openingValue} onChange={(e) => setOpening(e.target.value)} /></div>
              <div className="space-y-1"><Label className="text-xs" htmlFor="st-closing">{tr("treasury:reconciliation.closing")}</Label><Input id="st-closing" inputMode="decimal" className="h-8 text-xs" value={closingValue} onChange={(e) => setClosing(e.target.value)} /></div>
            </div>
            {(balances.closing != null && closing === "") && <p className="text-xs text-muted-foreground" data-testid="statement-balance-read">{tr("treasury:reconciliation.closing_read", { balance: fmt(balances.closing) })}</p>}
            {continuityGap && <p className="text-xs text-destructive" role="alert">{tr("treasury:reconciliation.gap", { opening: fmt(balances.opening!), closing: fmt(lastClosing!) })}</p>}
            <p className={cn("text-xs", closingValue === "" ? "text-muted-foreground" : balanced ? "text-success" : "text-destructive")} data-testid="statement-balance-check">
              {tr("treasury:reconciliation.equation", { amount: fmt(expected) })}{closingValue !== "" && (balanced ? tr("treasury:reconciliation.balanced") : tr("treasury:reconciliation.unbalanced", { amount: fmt(cl - expected) }))}
              {lastEnd && <span className="text-muted-foreground">{tr("treasury:reconciliation.previous", { date: d(lastEnd), balance: fmt(lastClosing ?? 0) })}</span>}
            </p>
          </>}
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!file || missing.length > 0 || lines.length === 0 || !balanced || !from || !to || importer.isPending}
            onClick={() => importer.mutate({ account: accountId, fileName: file!.name, from, to, opening: op, closing: cl, lines }, { onSuccess: (r: any) => onDone(String(r?.releve ?? "")) })}>{tr("treasury:reconciliation.import_match")}</Button></DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function ReconciliationPanel({ accountId, accountLabel, can, lastStatementEnd, currency }: { accountId: string; accountLabel: string; can: Record<string, boolean>; lastStatementEnd: string | null; currency: string | null }) {
  const base = useBaseCurrency();
  const accountCurrency = currency || base;
  const money = (n: number) => `${formatMoney(Number(n), accountCurrency)} ${accountCurrency}`;
  const { data: recs = [] } = useReconciliationsFor(accountId);
  const prepare = usePrepareReconciliation();
  const validate = useValidateReconciliation();
  const reopen = useReopenReconciliation();
  const draft = recs.find((r) => r.status === "draft");
  // Seul le dernier rapprochement validé se rouvre : les suivants s'appuient sur lui.
  const latest = recs.find((r) => r.status === "validated")?.id;
  const askReopen = async (r: Reconciliation) => {
    const reason = await appPrompt(tr("treasury:matching.reopen_reason", { date: d(r.period_end) }));
    if (reason?.trim()) reopen.mutate({ id: r.id, reason: reason.trim() });
  };
  const stateOf = (r: Reconciliation) => (r.status === "validated" ? tr("treasury:reconciliation.validated") : r.reopened_at ? tr("treasury:matching.reopened_state") : tr("treasury:reconciliation.draft"));
  const print = (r: Reconciliation): Omit<DocumentPdf, "company"> => ({
            title: tr("treasury:reconciliation.print_title"), fileName: `rapprochement-${r.period_end}`, amountInWords: false,
    // Un état non validé porte le filigrane « brouillon » ; montants dans la devise du compte.
    draft: r.status !== "validated", currency: accountCurrency,
    subtitle: tr("treasury:reconciliation.print_subtitle", { account: accountLabel, date: d(r.period_end), status: r.status === "validated" ? tr("treasury:reconciliation.validated") : tr("treasury:reconciliation.draft") }),
    header: [[tr("treasury:common.treasury_account"), accountLabel], [tr("treasury:reconciliation.closed_on"), d(r.period_end)], [tr("treasury:accounts.state"), r.status === "validated" ? tr("treasury:reconciliation.validated") : tr("treasury:reconciliation.draft")],
      [tr("treasury:reconciliation.print_unmatched"), String((r as any).unmatched_statement_lines ?? 0)]],
    columns: [{ label: tr("treasury:reconciliation.item") }, { label: tr("treasury:reconciliation.print_amount", { currency: accountCurrency }), align: "right" }],
    rows: [[tr("treasury:reconciliation.print_bank"), money(r.bank_balance)], [tr("treasury:reconciliation.print_receipts"), money(r.outstanding_receipts)],
      [tr("treasury:reconciliation.print_payments"), money(r.outstanding_payments)]],
    footer: [[tr("treasury:reconciliation.print_book"), money(r.book_balance), true],
      [tr("treasury:reconciliation.difference"), money(Number(r.bank_balance) + Number(r.outstanding_receipts) - Number(r.outstanding_payments) - Number(r.book_balance))]],
    signatures: [tr("treasury:reconciliation.prepared_by"), tr("treasury:reconciliation.validated_by")],
  });
  return (
    <section aria-label={tr("treasury:reconciliation.title")} className="card-elevated p-4 space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-semibold">{tr("treasury:reconciliation.title")}</h2>
        {(can.match || can.validate) && lastStatementEnd && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={prepare.isPending}
          onClick={() => prepare.mutate({ account: accountId, date: lastStatementEnd })}>{tr("treasury:reconciliation.compute", { date: d(lastStatementEnd) })}</Button>}
      </div>
      {draft && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs" data-testid="reconciliation-draft">
          <div><p className="text-muted-foreground">{tr("treasury:reconciliation.statement_balance")}</p><p className="font-medium tabular-nums">{fmt(draft.bank_balance)}</p></div>
          <div><p className="text-muted-foreground">{tr("treasury:reconciliation.receipts")}</p><p className="font-medium tabular-nums">{fmt(draft.outstanding_receipts)}</p></div>
          <div><p className="text-muted-foreground">{tr("treasury:reconciliation.payments")}</p><p className="font-medium tabular-nums">{fmt(draft.outstanding_payments)}</p></div>
          <div><p className="text-muted-foreground">{tr("treasury:reconciliation.book")}</p><p className="font-medium tabular-nums">{fmt(draft.book_balance)}</p></div>
          <div><p className="text-muted-foreground">{tr("treasury:reconciliation.no_match")}</p><p className={cn("font-medium", draft.unmatched_statement_lines > 0 && "text-destructive")}>{draft.unmatched_statement_lines}</p></div>
          {can.validate && <div className="col-span-full"><Button size="sm" className="h-8 text-xs" disabled={validate.isPending} onClick={() => validate.mutate(draft.id)}>{tr("treasury:reconciliation.validate", { date: d(draft.period_end) })}</Button></div>}
        </div>
      )}
      <LedgerList<Reconciliation> id="treasury-reconciliations" rows={recs} rowKey={rowId} testId="reconciliations" rowTestId="reconciliation-row" label={tr("treasury:reconciliation.title")} empty={tr("treasury:reconciliation.none")}
        columns={[day("end", tr("treasury:accounts.at"), (r) => r.period_end), amount("bank", tr("treasury:reconciliation.statement"), (r) => Number(r.bank_balance)), amount("book", tr("treasury:reconciliation.book_column"), (r) => Number(r.book_balance)),
          { key: "outstanding", label: tr("treasury:reconciliation.outstanding"), ...RIGHT, text: (r) => `${fmt(r.outstanding_receipts)} / ${fmt(r.outstanding_payments)}`, cell: (r) => `${fmt(r.outstanding_receipts)} / ${fmt(r.outstanding_payments)}` },
          { key: "state", label: tr("treasury:accounts.state"), filter: "values", text: stateOf, cell: (r) => <><StatusBadge status={r.status === "validated" ? "success" : "warning"} label={stateOf(r)} />
            {r.reopen_reason && <span className="block text-muted-foreground">{tr("treasury:transactions.reason", { reason: r.reopen_reason })}</span>}</> },
          { key: "actions", label: tr("treasury:common.action"), kind: "actions", pin: "end", cellClassName: "text-right", cell: (r) => <div className="flex flex-wrap justify-end gap-1">
            {can.reopen && r.id === latest && <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" disabled={reopen.isPending} onClick={() => void askReopen(r)}>{tr("treasury:matching.reopen")}</Button>}
            <DocumentPrintButtons testId="reconciliation-print" build={() => print(r)} /></div> }]} />
    </section>
  );
}
