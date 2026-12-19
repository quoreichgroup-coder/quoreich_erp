import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Table } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ExportMenu } from "@/components/ExportMenu";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { exportTable } from "@/lib/table-export";
import { dateFr } from "@/lib/document-pdf";
import { sourceLabel } from "@/lib/gl-labels";
import {
  balanceIsBalanced, balanceTotals, fiscalStart, groupLedger, printSignatures, signedBalance,
  type BalanceRow, type GlDocumentSettings,
} from "@/lib/gl-books";
import { useFiscalStartMonth, useGlBalance, useGlDocumentSettings, useGlLedger, useSaveGlDocumentSettings } from "@/hooks/use-gl-books";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useMyAccess } from "@/hooks/use-my-access";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Éditions légales du grand livre (SYSCOHADA / AUDCIF art. 19) : balance générale à six colonnes et
 * grand livre par compte, sur une période, imprimables avec l'identité de la société et les
 * signatures réglées par la société (V157).
 */

const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const cell = (n: number) => (Math.round(n * 100) === 0 ? "" : fmt(n));
const today = () => new Date().toISOString().slice(0, 10);

function usePeriod() {
  const { data: startMonth } = useFiscalStartMonth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(today());
  useEffect(() => { if (startMonth && !from) setFrom(fiscalStart(today(), startMonth)); }, [startMonth, from]);
  return { from, to, setFrom, setTo };
}

function PeriodBar({ id, p, withClosing, setWithClosing, children }: {
  id: string; p: ReturnType<typeof usePeriod>; withClosing: boolean; setWithClosing: (v: boolean) => void; children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3 bg-card border border-border rounded-lg p-3">
      <div className="space-y-1 min-w-0"><Label className="text-xs" htmlFor={`${id}-from`}>{tr("gl:books.du")}</Label>
        <Input id={`${id}-from`} type="date" className="h-8 text-xs w-40 max-w-full" value={p.from} onChange={(e) => p.setFrom(e.target.value)} /></div>
      <div className="space-y-1 min-w-0"><Label className="text-xs" htmlFor={`${id}-to`}>{tr("gl:books.au")}</Label>
        <Input id={`${id}-to`} type="date" className="h-8 text-xs w-40 max-w-full" value={p.to} onChange={(e) => p.setTo(e.target.value)} /></div>
      {children}
      <label className="flex items-center gap-2 text-xs">
        <Switch checked={withClosing} onCheckedChange={setWithClosing} aria-label={tr("gl:books.inclure_l_ecriture_de_determination_du_resultat")} />
        {tr("gl:books.inclure_l_ecriture_de_determination_du_resultat")}
      </label>
    </div>
  );
}

const COLS: [keyof BalanceRow, string][] = lazyValue(() => ([
  ["opening_debit", tr("gl:books.ouverture_debit")], ["opening_credit", tr("gl:books.ouverture_credit")], ["period_debit", tr("gl:books.mouvements_debit")],
  ["period_credit", tr("gl:books.mouvements_credit")], ["closing_debit", tr("gl:books.cloture_debit")], ["closing_credit", tr("gl:books.cloture_credit")],
]));

export function GeneralBalancePanel() {
  const p = usePeriod();
  const [withClosing, setWithClosing] = useState(false);
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const q = useGlBalance(p.from, p.to, withClosing);
  const rows = q.data ?? [];
  const t = useMemo(() => balanceTotals(rows), [rows]);
  const period = `du ${dateFr(p.from)} au ${dateFr(p.to)}`;
  const exportRows = [...rows.map((r) => ({ ...r })), { code: "", name: tr("gl:books.total"), ...t }] as Record<string, unknown>[];

  return (
    <section aria-label={tr("gl:books.balance_generale")} className="space-y-3">
      <PeriodBar id="bal" p={p} withClosing={withClosing} setWithClosing={setWithClosing}>
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-gl-0" disabled={rows.length === 0}
            onPick={(f) => exportTable(f, exportRows, [{ key: "code", header: tr("gl:books.compte") }, { key: "name", header: tr("gl:books.intitule") },
              ...COLS.map(([k, l]) => ({ key: k as string, header: `${l} (${currency})` }))], "balance-generale", tr("gl:books.balance_generale_period", { period: period }))}>{tr("gl:books.exporter")}</ExportMenu>
          <DocumentPrintButtons testId="gl-balance-print" disabled={rows.length === 0} build={() => ({
            title: tr("gl:books.balance_generale"), fileName: `balance-generale-${p.to}`, subtitle: tr("gl:books.periode_period_montants_en_currency", { period: period, currency: currency }), currency,
            amountInWords: false, orientation: "landscape",
            header: [[tr("gl:books.periode"), tr("gl:books.du_v0_au_v1", { v0: dateFr(p.from), v1: dateFr(p.to) })], [tr("gl:books.comptes"), String(rows.length)],
              [tr("gl:books.resultat"), withClosing ? tr("gl:books.ecriture_de_resultat_incluse") : tr("gl:books.ecriture_de_resultat_exclue")], [tr("gl:books.devise"), currency]],
            columns: [{ label: tr("gl:books.compte") }, { label: tr("gl:books.intitule") }, ...COLS.map(([, l]) => ({ label: l, align: "right" as const }))],
            rows: rows.map((r) => [r.code, r.name, ...COLS.map(([k]) => cell(Number(r[k])))]),
            footer: COLS.map(([k, l]) => [tr("gl:books.total_v0", { v0: l.toLowerCase() }), fmt(t[k as keyof typeof t])] as [string, string]),
            notes: balanceIsBalanced(t) ? undefined : tr("gl:books.attention_la_balance_n_est_pas_equilibree"),
            signatures: printSignatures(settings, "report"),
          })} />
        </div>
      </PeriodBar>
      {q.isLoading && <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>}
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {!q.isLoading && !q.error && (
        <div className="bg-card border border-border rounded-lg overflow-x-auto">
          <h3 className="p-3 text-sm font-semibold">{tr("gl:books.balance_generale_2")} {period}</h3>
          <Table aria-label={tr("gl:books.balance_generale_a_six_colonnes")} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              <th className="px-3 py-2 text-left font-medium text-muted-foreground">{tr("gl:books.compte")}</th>
              <th className="px-3 py-2 text-left font-medium text-muted-foreground">{tr("gl:books.intitule")}</th>
              {COLS.map(([k, l]) => <th key={k} className="px-3 py-2 text-right font-medium text-muted-foreground whitespace-nowrap">{l}</th>)}
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.account_id} className="border-b border-border hover:bg-muted/20" data-testid="gl-balance-row">
                  <td className="px-3 py-2 font-mono font-medium">{r.code}</td>
                  <td className="px-3 py-2">{r.name}</td>
                  {COLS.map(([k]) => <td key={k} className="px-3 py-2 text-right font-mono whitespace-nowrap">{cell(Number(r[k]))}</td>)}
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">{tr("gl:books.aucune_ecriture_validee_sur_la_periode")}</td></tr>}
            </tbody>
            <tfoot><tr className="bg-muted/30 font-semibold">
              <td className="px-3 py-2" colSpan={2}>{tr("gl:books.total")} {balanceIsBalanced(t) ? "" : tr("gl:books.desequilibree")}</td>
              {COLS.map(([k]) => <td key={k} className="px-3 py-2 text-right font-mono whitespace-nowrap">{fmt(t[k as keyof typeof t])}</td>)}
            </tr></tfoot>
          </Table>
        </div>
      )}
    </section>
  );
}

export function GeneralLedgerPanel() {
  const p = usePeriod();
  const [withClosing, setWithClosing] = useState(false);
  const [accountId, setAccountId] = useState("");
  const currency = useTenantCurrency();
  const { data: settings } = useGlDocumentSettings();
  const { data: accounts = [] } = useGLAccounts();
  const q = useGlLedger(p.from, p.to, accountId || null, withClosing);
  const groups = useMemo(() => groupLedger(q.data ?? []), [q.data]);
  const period = `du ${dateFr(p.from)} au ${dateFr(p.to)}`;
  const flat = groups.flatMap((g) => [
    [g.code, g.name, dateFr(p.from), "", "", tr("gl:books.report_a_nouveau"), "", "", signedBalance(g.opening, fmt)],
    ...g.lines.map((l) => [g.code, g.name, dateFr(l.entry_date), l.piece_number ?? "", l.journal_code ?? "",
      l.label ?? sourceLabel(l.source), cell(l.debit), cell(l.credit), signedBalance(l.balance, fmt)]),
    [g.code, tr("gl:books.total_code", { code: g.code }), "", "", "", "", fmt(g.debit), fmt(g.credit), signedBalance(g.closing, fmt)],
  ]);

  return (
    <section aria-label={tr("gl:books.grand_livre")} className="space-y-3">
      <PeriodBar id="gll" p={p} withClosing={withClosing} setWithClosing={setWithClosing}>
        <div className="space-y-1 min-w-0 max-w-full"><Label className="text-xs" htmlFor="gll-account">{tr("gl:books.compte")}</Label>
          <select id="gll-account" className="h-8 w-full max-w-full rounded-md border border-input bg-background px-2 text-xs" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">{tr("gl:books.tous_les_comptes_mouvementes")}</option>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
          </select></div>
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-gl-ledger" disabled={groups.length === 0}
            onPick={(f) => exportTable(f, flat.map((r) => ({ compte: r[0], intitule: r[1], date: r[2], piece: r[3], journal: r[4], libelle: r[5], debit: r[6], credit: r[7], solde: r[8] })),
              [{ key: "compte", header: tr("gl:books.compte") }, { key: "intitule", header: tr("gl:books.intitule") }, { key: "date", header: tr("gl:books.date") }, { key: "piece", header: tr("gl:books.piece") },
                { key: "journal", header: tr("gl:books.journal") }, { key: "libelle", header: tr("gl:books.libelle") }, { key: "debit", header: tr("gl:books.debit_currency", { currency: currency }) },
                { key: "credit", header: tr("gl:books.credit_currency", { currency: currency }) }, { key: "solde", header: tr("gl:books.solde_currency", { currency: currency }) }], "grand-livre", tr("gl:books.grand_livre_period", { period: period }))}>{tr("gl:books.exporter")}</ExportMenu>
          <DocumentPrintButtons testId="gl-ledger-print" disabled={groups.length === 0} build={() => ({
            title: tr("gl:books.grand_livre_des_comptes"), fileName: `grand-livre-${p.to}`, subtitle: tr("gl:books.periode_period_montants_en_currency", { period: period, currency: currency }), currency,
            amountInWords: false, orientation: "landscape",
            header: [[tr("gl:books.periode"), tr("gl:books.du_v0_au_v1", { v0: dateFr(p.from), v1: dateFr(p.to) })], [tr("gl:books.comptes"), String(groups.length)],
              [tr("gl:books.resultat"), withClosing ? tr("gl:books.ecriture_de_resultat_incluse") : tr("gl:books.ecriture_de_resultat_exclue")], [tr("gl:books.devise"), currency]],
            columns: [{ label: tr("gl:books.compte") }, { label: tr("gl:books.date") }, { label: tr("gl:books.piece") }, { label: tr("gl:books.jl") }, { label: tr("gl:books.libelle") },
              { label: tr("gl:books.debit"), align: "right" as const }, { label: tr("gl:books.credit"), align: "right" as const }, { label: tr("gl:books.solde"), align: "right" as const }],
            rows: flat.map((r) => [r[0], r[2], r[3], r[4], r[5] === "Report à nouveau" || r[1].startsWith("Total ") ? (r[5] || r[1]) : r[5], r[6], r[7], r[8]]),
            footer: [[tr("gl:books.total_debit"), fmt(groups.reduce((s, g) => s + g.debit, 0))], [tr("gl:books.total_credit"), fmt(groups.reduce((s, g) => s + g.credit, 0))]],
            signatures: printSignatures(settings, "report"),
          })} />
        </div>
      </PeriodBar>
      {q.isLoading && <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>}
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {!q.isLoading && !q.error && groups.length === 0 && <p className="text-xs text-muted-foreground p-3">{tr("gl:books.aucun_mouvement_sur_la_periode")}</p>}
      {groups.map((g) => (
        <div key={g.account_id} className="bg-card border border-border rounded-lg overflow-x-auto" data-testid="gl-ledger-account">
          <h3 className="p-3 text-sm font-semibold"><span className="font-mono">{g.code}</span> — {g.name}</h3>
          <Table aria-label={tr("gl:books.grand_livre_du_compte_code", { code: g.code })} className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {[tr("gl:books.date"), tr("gl:books.piece"), tr("gl:books.journal"), tr("gl:books.libelle"), tr("gl:books.debit"), tr("gl:books.credit"), tr("gl:books.solde")].map((h, i) => (
                <th key={h} className={`px-3 py-2 font-medium text-muted-foreground ${i >= 4 ? "text-right" : "text-left"}`}>{h}</th>))}
            </tr></thead>
            <tbody>
              <tr className="border-b border-border italic"><td className="px-3 py-2">{dateFr(p.from)}</td><td /><td /><td className="px-3 py-2">{tr("gl:books.report_a_nouveau")}</td><td /><td />
                <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{signedBalance(g.opening, fmt)}</td></tr>
              {g.lines.map((l, i) => (
                <tr key={`${l.entry_id}-${i}`} className="border-b border-border">
                  <td className="px-3 py-2 whitespace-nowrap">{dateFr(l.entry_date)}</td>
                  <td className="px-3 py-2 font-mono whitespace-nowrap">{l.piece_number ?? "—"}</td>
                  <td className="px-3 py-2">{l.journal_code ?? "—"}</td>
                  <td className="px-3 py-2 min-w-48">{l.label ?? sourceLabel(l.source)}</td>
                  <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{cell(l.debit)}</td>
                  <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{cell(l.credit)}</td>
                  <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{signedBalance(l.balance, fmt)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={4}>{tr("gl:books.total_du_compte")}</td>
              <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{fmt(g.debit)}</td><td className="px-3 py-2 text-right font-mono whitespace-nowrap">{fmt(g.credit)}</td>
              <td className="px-3 py-2 text-right font-mono whitespace-nowrap">{signedBalance(g.closing, fmt)}</td></tr></tfoot>
          </Table>
        </div>
      ))}
    </section>
  );
}

const MAX_SIGNATURES = 4;

function SignatureList({ id, label, value, onChange, disabled }: { id: string; label: string; value: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="text-xs font-medium">{label}</legend>
      {value.map((s, i) => (
        <div key={i} className="flex gap-2">
          <Input id={`${id}-${i}`} aria-label={`${label}, case ${i + 1}`} maxLength={60} className="h-8 text-xs" value={s}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => onChange(value.filter((_, j) => j !== i))}>{tr("gl:books.retirer")}</Button>
        </div>
      ))}
      {value.length < MAX_SIGNATURES && (
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => onChange([...value, ""])}>{tr("gl:books.ajouter_une_case")}</Button>
      )}
    </fieldset>
  );
}

export function GLDocumentSettingsPanel() {
  const q = useGlDocumentSettings();
  const save = useSaveGlDocumentSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("accounting.documents");
  const [f, setF] = useState<GlDocumentSettings | null>(null);
  useEffect(() => { if (q.data && !f) setF(q.data); }, [q.data, f]);
  if (q.error) return <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>;
  if (q.isLoading || !f) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  const clean = (l: string[]) => l.map((s) => s.trim()).filter(Boolean);
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-3xl" data-testid="gl-document-settings">
      <h3 className="text-sm font-semibold">{tr("gl:books.impression_des_pieces_et_etats_comptables")}</h3>
      <p className="text-xs text-muted-foreground">{tr("gl:books.cases_de_signature_des_ecritures_du_brouillard")}</p>
      {!can && <p className="text-xs text-muted-foreground">{tr("gl:books.lecture_seule_droit_parametrer_l_impression_des")}</p>}
      <label className="flex items-center gap-2 text-xs">
        <Switch checked={f.show_signatures} disabled={!can} onCheckedChange={(v) => setF({ ...f, show_signatures: v })} aria-label={tr("gl:books.imprimer_les_cases_de_signature")} />
        {tr("gl:books.imprimer_les_cases_de_signature")}
      </label>
      <div className="grid sm:grid-cols-2 gap-4">
        <SignatureList id="sig-entry" label={tr("gl:books.pieces_comptables_ecriture_brouillard_journal")} value={f.entry_signatures} disabled={!can || !f.show_signatures}
          onChange={(v) => setF({ ...f, entry_signatures: v })} />
        <SignatureList id="sig-report" label={tr("gl:books.balance_grand_livre_et_etats")} value={f.report_signatures} disabled={!can || !f.show_signatures}
          onChange={(v) => setF({ ...f, report_signatures: v })} />
      </div>
      <div className="space-y-1"><Label className="text-xs" htmlFor="gl-report-note">{tr("gl:books.mention_imprimee_sous_les_etats_vide_aucune")}</Label>
        <Textarea id="gl-report-note" maxLength={500} disabled={!can} className="text-xs" value={f.report_note ?? ""}
          onChange={(e) => setF({ ...f, report_note: e.target.value })} /></div>
      <Button size="sm" disabled={!can || save.isPending}
        onClick={() => save.mutate({ ...f, entry_signatures: clean(f.entry_signatures), report_signatures: clean(f.report_signatures), report_note: f.report_note?.trim() || null })}>
        {tr("gl:books.enregistrer")}
      </Button>
    </section>
  );
}
