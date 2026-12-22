import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { useApplyStatementRules, useEnsureStatementRules, useStatementRuleMatches, type RuleMatch } from "@/hooks/use-statement-rules";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { money as formatMoney } from "@/lib/ar-invoice-print";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTreasuryAccounts, useTreasuryMovements, useTreasurySettingsRow } from "@/hooks/use-treasury-accounts";
import {
  useAutoMatch, useCancelStatement, useImportStatement, useMatchSuggestions, usePostStatementLine, usePrepareReconciliation, useReconciliationsFor,
  useSetMatch, useStatementRows, useStatements, useValidateReconciliation, type StatementRow,
} from "@/hooks/use-bank-reconciliation";
import { detectStatementColumns, missingStatementColumns, readStatementLines, statementSummary, STATEMENT_COLUMNS, type StatementMapping } from "@/lib/bank-statement";
import { readTableFile, TABLE_FILE_ACCEPT, type TableFile } from "@/lib/table-file";
import { KIND_LABEL } from "@/lib/treasury-accounts";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";

/*
 * Rapprochement bancaire (V71, lot T2) : import du relevé de la banque (Excel ou CSV), contrôle des
 * soldes, rapprochement automatique puis manuel, comptabilisation des lignes inconnues de l'ERP (frais,
 * agios), état de rapprochement et validation.
 */
const fmt = (n: number) => formatNumber(Number(n || 0), { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const d = (s: string) => formatDate(s);
const FIELD_LABEL = lazyValue<Record<keyof typeof STATEMENT_COLUMNS, string>>(() => ({ date: tr("treasury:common.date"), label: tr("treasury:common.description"), amount: tr("treasury:common.amount"),
  debit: tr("treasury:reconciliation.debit"), credit: tr("treasury:reconciliation.credit"), reference: tr("treasury:common.reference"), balance: tr("treasury:reconciliation.balance_optional") }));

export function BankReconciliation() {
  useTranslation("treasury");
  const { data: accounts = [], isPending } = useTreasuryAccounts();
  const { data: access } = useMyAccess();
  const p = access?.permissions ?? [];
  const can = { import: p.includes("treasury.import_statement"), match: p.includes("treasury.match"), validate: p.includes("treasury.validate_recon"), post: p.includes("treasury.create_txn") };
  // Règles d'affectation préconfigurées installées une fois, à la première ouverture du rapprochement (V176).
  useEnsureStatementRules(can.import || can.match || can.post);
  const { query: settingsRow } = useTreasurySettingsRow();
  const applyRules = useApplyStatementRules();
  const banks = accounts.filter((a) => a.is_active);
  const [account, setAccount] = useState("");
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
        <div className="space-y-1 min-w-0 w-full sm:w-auto"><Label className="text-xs" htmlFor="rec-account">{tr("treasury:common.account")}</Label>
          <select id="rec-account" className="w-full min-w-0 sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" value={current?.id ?? ""} onChange={(e) => { setAccount(e.target.value); setStatementId(null); }}>
            {banks.map((a) => <option key={a.id} value={a.id}>{a.name} ({KIND_LABEL[a.account_type]})</option>)}
          </select></div>
        <div className="space-y-1 min-w-0 w-full sm:w-auto"><Label className="text-xs" htmlFor="rec-statement">{tr("treasury:reconciliation.statement")}</Label>
          <select id="rec-statement" className="w-full min-w-0 sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" value={statement?.id ?? ""} onChange={(e) => setStatementId(e.target.value)} disabled={statements.length === 0}>
            {statements.length === 0 && <option value="">{tr("treasury:reconciliation.no_statement")}</option>}
            {statements.map((s) => <option key={s.id} value={s.id}>{tr("treasury:reconciliation.statement_option", { from: d(s.period_start), to: d(s.period_end), balance: fmt(s.closing_balance) })}</option>)}
          </select></div>
        <p className="text-xs text-muted-foreground pb-1.5">{tr("treasury:reconciliation.book_label")}{" "}<span className="font-medium text-foreground tabular-nums">{fmt(current.balance)} {current.currency}</span></p>
        {can.import && <Button size="sm" className="text-xs ml-auto" onClick={() => setImporting(true)}>{tr("treasury:reconciliation.import")}</Button>}
      </div>
      {statement && <StatementPanel accountId={current.id} statement={statement} can={can} />}
      <ReconciliationPanel accountId={current.id} accountLabel={`${current.name ?? ""}${(current as any).account_number ? ` · ${(current as any).account_number}` : ""}`} can={can} lastStatementEnd={statements[0]?.period_end ?? null} currency={(current as any).currency ?? null} />
      {importing && <ImportStatementDialog accountId={current.id} accountName={current.name} lastClosing={statements[0]?.closing_balance ?? null} lastEnd={statements[0]?.period_end ?? null}
        onClose={() => setImporting(false)} onDone={(id) => {
          setStatementId(id); setImporting(false);
          // Paramètre « Comptabiliser à l'import les lignes reconnues » : frais / agios / intérêts passés sans saisie.
          if (id && can.post && (settingsRow.data as any)?.auto_apply_statement_rules === true) applyRules.mutate(id);
        }} />}
    </div>
  );
}

function StatementPanel({ accountId, statement, can }: { accountId: string; statement: { id: string; period_start: string; period_end: string; opening_balance: number; closing_balance: number; file_name: string | null }; can: Record<string, boolean> }) {
  const { data: rows = [], isLoading } = useStatementRows(statement.id);
  const { data: moves = [] } = useTreasuryMovements();
  const auto = useAutoMatch();
  const cancel = useCancelStatement();
  const setMatch = useSetMatch();
  const [matching, setMatching] = useState<StatementRow | null>(null);
  const [posting, setPosting] = useState<StatementRow | null>(null);
  const byId = useMemo(() => new Map(moves.map((m) => [m.id, m])), [moves]);
  const { data: ruleMatches = [] } = useStatementRuleMatches(statement.id);
  const matchByLine = useMemo(() => new Map(ruleMatches.map((m) => [m.line_id, m])), [ruleMatches]);
  const applyRules = useApplyStatementRules();
  const open = rows.filter((r) => !r.matched_transaction_id).length;
  return (
    <section aria-label={tr("treasury:reconciliation.statement")} className="card-elevated p-4 space-y-2">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">{tr("treasury:reconciliation.statement_title", { from: d(statement.period_start), to: d(statement.period_end) })}</h2>
          <p className="text-xs text-muted-foreground" data-testid="statement-summary">{tr("treasury:reconciliation.summary", { opening: fmt(statement.opening_balance), closing: fmt(statement.closing_balance), lines: rows.length, open })}{statement.file_name ? ` · ${statement.file_name}` : ""}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <ExportButtons label={tr("treasury:reconciliation.export")} filename={`releve-${statement.period_end}`} sheetName={tr("treasury:reconciliation.statement")}
            rows={rows.map((r) => ({ date: r.line_date, libelle: r.description ?? "", reference: r.reference ?? "", montant: Number(r.amount), rapproche: r.matched_transaction_id ? tr("treasury:common.yes") : tr("treasury:common.no"),
              mouvement: r.matched_transaction_id ? byId.get(r.matched_transaction_id)?.description ?? "" : "" }))}
            columns={[{ key: "date", header: tr("treasury:common.date"), width: 12 }, { key: "libelle", header: tr("treasury:common.description"), width: 40 }, { key: "reference", header: tr("treasury:common.reference"), width: 16 },
              { key: "montant", header: tr("treasury:common.amount"), width: 14 }, { key: "rapproche", header: tr("treasury:transactions.reconciled"), width: 10 }, { key: "mouvement", header: tr("treasury:reconciliation.erp_movement"), width: 40 }]} />
          {can.match && open > 0 && <Button size="sm" variant="outline" className="text-xs" disabled={auto.isPending} onClick={() => auto.mutate(statement.id)}>{tr("treasury:reconciliation.auto")}</Button>}
          {can.post && ruleMatches.length > 0 && <Button size="sm" className="text-xs" data-testid="apply-statement-rules" disabled={applyRules.isPending}
            onClick={() => applyRules.mutate(statement.id)}>{tr("treasury:reconciliation.post_recognised", { lines: ruleMatches.length })}</Button>}
          {can.import && open === rows.length && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate(statement.id)}>{tr("treasury:reconciliation.cancel_statement")}</Button>}
        </div>
      </div>
      {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="overflow-x-auto max-h-[26rem] overflow-y-auto rounded-md border border-border">
          <Table aria-label={tr("treasury:reconciliation.statement_lines")} className="w-full text-xs" data-testid="statement-lines">
            <thead className="sticky top-0 bg-card"><tr className="text-muted-foreground border-b border-border">
              <th className="text-left p-2">{tr("treasury:common.date")}</th><th className="text-left">{tr("treasury:reconciliation.bank_label")}</th><th className="text-left">{tr("treasury:common.reference")}</th><th className="text-right">{tr("treasury:common.amount")}</th>
              <th className="text-left pl-3">{tr("treasury:reconciliation.erp_movement")}</th><th />
            </tr></thead>
            <tbody>
              {rows.map((r) => {
                const m = r.matched_transaction_id ? byId.get(r.matched_transaction_id) : null;
                return (
                  <tr key={r.id} data-testid="statement-line" className={cn("border-b border-border/50", !r.matched_transaction_id && "bg-warning/5")}>
                    <td className="p-2 whitespace-nowrap">{d(r.line_date)}</td><td>{r.description}</td><td className="font-mono">{r.reference ?? ""}</td>
                    <td className={cn("text-right tabular-nums", Number(r.amount) < 0 && "text-destructive")}>{fmt(r.amount)}</td>
                    <td className="pl-3">{r.matched_transaction_id ? <><StatusBadge status="success" label={tr("treasury:reconciliation.matched")} /> <span className="text-muted-foreground">{m?.description ?? ""} {m?.journal_entry?.piece_number ? `· ${m.journal_entry.piece_number}` : ""}</span></>
                      : <StatusBadge status="warning" label={tr("treasury:reconciliation.to_match")} />}</td>
                    <td className="pr-2 text-right whitespace-nowrap">
                      {can.match && !r.matched_transaction_id && <>
                        <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setMatching(r)}>{tr("treasury:reconciliation.match")}</Button>
                        <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setPosting(r)}>{tr("treasury:reconciliation.post")}</Button></>}
                      {can.match && r.matched_transaction_id && <Button size="sm" variant="ghost" className="h-6 text-[10px]" disabled={setMatch.isPending}
                        onClick={() => setMatch.mutate({ line: r.id, transaction: null })}>{tr("treasury:reconciliation.unmatch")}</Button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
      {matching && <MatchDialog accountId={accountId} line={matching} onClose={() => setMatching(null)} />}
      {posting && <PostLineDialog line={posting} suggestion={matchByLine.get(posting.id) ?? null} onClose={() => setPosting(null)} />}
    </section>
  );
}

function MatchDialog({ accountId, line, onClose }: { accountId: string; line: StatementRow; onClose: () => void }) {
  const { data: suggestions = [], isLoading } = useMatchSuggestions(line.id);
  const { data: moves = [] } = useTreasuryMovements();
  const setMatch = useSetMatch();
  const [all, setAll] = useState(false);
  const others = moves.filter((m) => m.bank_account_id === accountId && !m.is_reconciled && !suggestions.some((s) => s.transaction_id === m.id));
  const choose = (id: string) => setMatch.mutate({ line: line.id, transaction: id }, { onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:reconciliation.match_title", { date: d(line.line_date), amount: fmt(line.amount) })}</DialogTitle>
          <DialogDescription className="text-xs">{line.description} {line.reference ? `· ${line.reference}` : ""}</DialogDescription></DialogHeader>
        {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            <p className="text-xs font-medium">{tr("treasury:reconciliation.suggested")}</p>
            {suggestions.length === 0 && <p className="text-xs text-muted-foreground">{tr("treasury:reconciliation.no_suggestion")}</p>}
            {suggestions.map((s) => (
              <Button variant="outline" key={s.transaction_id} type="button" data-testid="match-suggestion" className="w-full text-left text-xs border border-border rounded-md p-2 hover:bg-muted/40 h-auto justify-start whitespace-normal" onClick={() => choose(s.transaction_id)}>
                {d(s.transaction_date)} · <span className="tabular-nums">{fmt(s.amount)}</span> · {s.description}
              </Button>))}
            <Button variant="link" type="button" className="text-xs underline" onClick={() => setAll(!all)}>{all ? tr("treasury:reconciliation.hide_all", { lines: others.length }) : tr("treasury:reconciliation.show_all", { lines: others.length })}</Button>
            {all && others.map((m) => (
              <Button variant="outline" key={m.id} type="button" className="w-full text-left text-xs border border-border rounded-md p-2 hover:bg-muted/40 h-auto justify-start whitespace-normal" onClick={() => choose(m.id)}>
                {d(m.transaction_date)} · <span className="tabular-nums">{fmt(m.amount)}</span> · {m.description} {m.reference ? `· ${m.reference}` : ""}
              </Button>))}
          </div>
        )}
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:reconciliation.close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PostLineDialog({ line, suggestion, onClose }: { line: StatementRow; suggestion: RuleMatch | null; onClose: () => void }) {
  const { data: gl = [] } = useGLAccounts();
  const { data: accounts = [] } = useTreasuryAccounts();
  const post = usePostStatementLine();
  const treasuryGl = new Set(accounts.map((a) => a.gl_account_id));
  const counters = (gl as any[]).filter((g) => g.is_active && !g.is_header && !treasuryGl.has(g.id));
  // Compte et libellé proposés par la règle d'affectation qui reconnaît la ligne (V176) ; modifiables.
  const [counter, setCounter] = useState(suggestion?.gl_account_id ?? "");
  const [label, setLabel] = useState(suggestion?.label ?? line.description ?? "");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle className="text-sm">{tr("treasury:reconciliation.post_title", { date: d(line.line_date), amount: fmt(line.amount) })}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:reconciliation.post_help")}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="pl-counter">{tr("treasury:transactions.counter")}</Label>
            <select id="pl-counter" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={counter} onChange={(e) => setCounter(e.target.value)}>
              <option value="">{tr("treasury:transactions.choose_gl")}</option>
              {counters.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="pl-label">{tr("treasury:common.description")}</Label>
            <Input id="pl-label" className="h-8 text-xs" value={label} onChange={(e) => setLabel(e.target.value)} /></div>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!counter || post.isPending} onClick={() => post.mutate({ line: line.id, counter, label }, { onSuccess: onClose })}>{tr("treasury:reconciliation.post_and_match")}</Button></DialogFooter>
      </DialogContent>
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
  const op = Number(String(openingValue).replace(",", ".")), cl = Number(String(closingValue).replace(",", "."));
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
      <DialogContent className="max-w-2xl">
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
      </DialogContent>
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
  const draft = recs.find((r) => r.status === "draft");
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
      <Table aria-label={tr("treasury:reconciliation.title")} className="w-full text-xs" data-testid="reconciliations">
        <thead><tr className="text-muted-foreground border-b border-border"><th className="text-left p-1">{tr("treasury:accounts.at")}</th><th className="text-right">{tr("treasury:reconciliation.statement")}</th><th className="text-right">{tr("treasury:reconciliation.book_column")}</th>
          <th className="text-right">{tr("treasury:reconciliation.outstanding")}</th><th className="text-left pl-3">{tr("treasury:accounts.state")}</th><th /></tr></thead>
        <tbody>{recs.map((r) => (
          <tr key={r.id} data-testid="reconciliation-row" className="border-b border-border/50"><td className="p-1">{d(r.period_end)}</td>
            <td className="text-right tabular-nums">{fmt(r.bank_balance)}</td><td className="text-right tabular-nums">{fmt(r.book_balance)}</td>
            <td className="text-right tabular-nums">{fmt(r.outstanding_receipts)} / {fmt(r.outstanding_payments)}</td>
            <td className="pl-3">{r.status === "validated" ? <StatusBadge status="success" label={tr("treasury:reconciliation.validated")} /> : <StatusBadge status="warning" label={tr("treasury:reconciliation.draft")} />}</td>
            <td className="pr-1 text-right"><DocumentPrintButtons testId="reconciliation-print" build={() => ({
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
            })} /></td></tr>))}
          {recs.length === 0 && <tr><td colSpan={6} className="p-3 text-center text-muted-foreground">{tr("treasury:reconciliation.none")}</td></tr>}
        </tbody>
      </Table>
    </section>
  );
}
