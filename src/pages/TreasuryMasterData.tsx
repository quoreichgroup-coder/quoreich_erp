import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { SidePanelContent } from "@/components/ui/side-panel";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useBulkRun, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useMyAccess } from "@/hooks/use-my-access";
import { setTreasuryAccountActive, useSaveTreasuryAccount, useSetDefaultTreasuryAccount, useTreasuryAccounts, type TreasuryAccountInput, useOpeningProposal, useTreasuryPrefixes } from "@/hooks/use-treasury-accounts";
import { KIND_LABEL, matchesPrefix, prefixHint, suggestTreasuryGl, validateTreasuryAccount, type TreasuryAccount, type TreasuryKind } from "@/lib/treasury-accounts";

/*
 * Trésorerie → Données de base (V70) : comptes de trésorerie réels — banque, caisse, mobile money —,
 * chacun relié à son compte général de classe 5, solde d'ouverture daté, compte par défaut par type.
 * Le solde affiché est calculé (ouverture + mouvements) ; il ne se saisit pas.
 */
const fmt = (n: number, c = "XOF") => `${formatNumber(Number(n || 0), { maximumFractionDigits: 2 })} ${c}`;
const KINDS: TreasuryKind[] = ["bank", "cash", "mobile_money"];

export default function TreasuryMasterData() {
  useTranslation("treasury");
  const { data: accounts = [], isPending: isLoading, error } = useTreasuryAccounts();
  const { data: gl = [] } = useGLAccounts();
  const { data: access } = useMyAccess();
  const canManage = (access?.permissions ?? []).includes("treasury.manage_accounts");
  const setDefault = useSetDefaultTreasuryAccount();
  const base = useBaseCurrency();
  const [edit, setEdit] = useState<TreasuryAccount | "new" | null>(null);
  const glCode = (id: string | null) => gl.find((g: any) => g.id === id);

  const sel = useSelection<TreasuryAccount>(accounts, (a) => a.id);
  const bulk = useBulkRun();
  const toDeactivate = sel.chosen.filter((a) => a.is_active);
  const toReactivate = sel.chosen.filter((a) => !a.is_active);
  const setActive = (list: TreasuryAccount[], active: boolean) => bulk.mutate({
    ids: list.map((a) => a.id), run: (id) => setTreasuryAccountActive(id, active), done: active ? tr("treasury:accounts.done_on") : tr("treasury:accounts.done_off"),
    invalidate: ["treasury-accounts", "bank-accounts", "treasury-kpis"] }, { onSuccess: () => sel.clear() });
  const rowOf = (a: TreasuryAccount) => ({
    nom: a.name, type: KIND_LABEL[a.account_type], banque: a.bank_name ?? "", numero: a.account_number ?? "", devise: a.currency,
    compte: glCode(a.gl_account_id)?.code ?? "", ouverture: a.opening_balance, solde: a.balance, defaut: a.is_default ? tr("treasury:common.yes") : tr("treasury:common.no"), actif: a.is_active ? tr("treasury:common.yes") : tr("treasury:common.no"),
  });
  const rows = accounts.map(rowOf);
  const exportColumns = [{ key: "nom", header: tr("treasury:accounts.name") }, { key: "type", header: tr("treasury:accounts.type") }, { key: "banque", header: tr("treasury:accounts.bank") }, { key: "numero", header: tr("treasury:accounts.number") },
    { key: "devise", header: tr("treasury:accounts.currency") }, { key: "compte", header: tr("treasury:accounts.gl") }, { key: "ouverture", header: tr("treasury:accounts.opening") }, { key: "solde", header: tr("treasury:accounts.balance") },
    { key: "defaut", header: tr("treasury:accounts.by_default") }, { key: "actif", header: tr("treasury:accounts.active") }] as { key: keyof ReturnType<typeof rowOf>; header: string }[];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury"), href: "/treasury" }, { label: tr("treasury:common.master_data") }]} />
      <GuidanceBanner title={tr("treasury:accounts.title")} description={tr("treasury:accounts.description")} />
      <PageHeader title={tr("treasury:accounts.title")} description={<p className="text-xs text-muted-foreground">{tr("treasury:accounts.active_count", { count: accounts.filter((a) => a.is_active).length })}</p>} actions={<div className="flex flex-wrap gap-2">
          <ExportButtons label={tr("treasury:accounts.export")} rows={rows} filename="comptes-de-tresorerie" sheetName={tr("treasury:accounts.title")}
            columns={[{ key: "nom", header: tr("treasury:accounts.name"), width: 28 }, { key: "type", header: tr("treasury:accounts.type"), width: 14 }, { key: "banque", header: tr("treasury:accounts.bank"), width: 22 },
              { key: "numero", header: tr("treasury:accounts.number"), width: 30 }, { key: "devise", header: tr("treasury:accounts.currency"), width: 8 }, { key: "compte", header: tr("treasury:accounts.gl"), width: 16 },
              { key: "ouverture", header: tr("treasury:accounts.opening"), width: 18 }, { key: "solde", header: tr("treasury:accounts.balance"), width: 18 }, { key: "defaut", header: tr("treasury:accounts.by_default"), width: 11 },
              { key: "actif", header: tr("treasury:accounts.active"), width: 8 }]} />
          {canManage && <Button size="sm" className="h-8 text-xs gap-1.5" onClick={() => setEdit("new")}><Plus className="w-3.5 h-3.5" /> {tr("treasury:accounts.add")}</Button>}
        </div>} />
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      {isLoading ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div> : (
        <div className="card-elevated min-w-0">
          <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="bulk-bar-treasury-accounts">
            <ExportMenu size="sm" variant="outline" className="h-7 text-xs" onPick={(f) => exportTable(f, sel.chosen.map(rowOf), exportColumns, "comptes-de-tresorerie-selection", tr("treasury:accounts.title"))}>{tr("treasury:common.export")}</ExportMenu>
            {canManage && <BulkButton count={toDeactivate.length} label={tr("treasury:accounts.deactivate")} disabled={bulk.isPending} onClick={() => setActive(toDeactivate, false)} />}
            {canManage && <BulkButton count={toReactivate.length} label={tr("treasury:accounts.reactivate")} disabled={bulk.isPending} onClick={() => setActive(toReactivate, true)} />}
          </BulkBar>
          <LedgerList<TreasuryAccount> id="treasury-accounts" rows={accounts} rowKey={(a) => a.id} testId="treasury-accounts" rowTestId="treasury-account-row" label={tr("treasury:accounts.title")} empty={tr("treasury:accounts.none")} onFilter={sel.clear}
            heads={(shown) => ({ select: <SelectAllHead sel={sel} pageIds={shown.map((a) => a.id)} label={tr("treasury:accounts.select_all")} /> })}
            columns={[{ key: "select", label: tr("treasury:matching.selection"), kind: "selection", pin: "start", render: (a) => <SelectCell sel={sel} id={a.id} label={tr("treasury:accounts.select_row", { name: a.name })} /> },
              { key: "account", label: tr("treasury:common.account"), kind: "primary", text: (a) => `${a.name} ${a.account_number ?? ""}`, cell: (a) => <><span className="block font-medium">{a.name}</span><span className="block font-mono text-xs text-muted-foreground">{a.account_number ?? ""}</span></> },
              text("type", tr("treasury:accounts.type"), (a) => KIND_LABEL[a.account_type], { filter: "values" }), text("bank", tr("treasury:accounts.bank"), (a) => a.bank_name),
              text("gl", tr("treasury:accounts.gl"), (a) => (glCode(a.gl_account_id) ? `${glCode(a.gl_account_id)!.code} ${glCode(a.gl_account_id)!.name}` : ""), { cell: (a) => (glCode(a.gl_account_id) ? <><span className="font-mono">{glCode(a.gl_account_id)!.code}</span> {glCode(a.gl_account_id)!.name}</> : <span className="text-destructive">{tr("treasury:accounts.to_fill")}</span>) }),
              { key: "opening", label: tr("treasury:accounts.opening"), ...RIGHT, text: (a) => fmt(a.opening_balance, a.currency), sort: (a) => Number(a.opening_balance), cell: (a) => fmt(a.opening_balance, a.currency) },
              { key: "balance", label: tr("treasury:accounts.balance"), ...RIGHT, text: (a) => fmt(a.balance, a.currency), sort: (a) => Number(a.balance), cell: (a) => <><span className="font-medium" data-testid="treasury-account-balance">{fmt(a.balance, a.currency)}</span>
                {a.currency !== base && a.base_balance != null && <span className="block text-xs text-muted-foreground">{fmt(a.base_balance, base)}</span>}</> },
              { key: "state", label: tr("treasury:accounts.state"), filter: "values", text: (a) => (a.is_active ? tr("treasury:accounts.active") : tr("treasury:accounts.inactive")), cell: (a) => <span className="inline-flex flex-wrap gap-1"><StatusBadge status={a.is_active ? "success" : "neutral"} label={a.is_active ? tr("treasury:accounts.active") : tr("treasury:accounts.inactive")} />
                {a.is_default && <StatusBadge status="info" label={tr("treasury:accounts.by_default")} />}</span> },
              ...(canManage ? [{ key: "actions", label: tr("treasury:common.action"), kind: "actions" as const, pin: "end" as const, cellClassName: "text-right", cell: (a: TreasuryAccount) => <div className="flex flex-wrap justify-end gap-1">
                {a.is_active && !a.is_default && <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" disabled={setDefault.isPending} onClick={() => setDefault.mutate(a.id)}>{tr("treasury:accounts.by_default")}</Button>}
                <Button size="sm" variant="ghost" className="max-md:min-h-11 md:h-7" onClick={() => setEdit(a)}>{tr("treasury:accounts.edit")}</Button></div> }] : [])]} />
        </div>
      )}
      {!canManage && <p className="text-[11px] text-muted-foreground">{tr("treasury:accounts.read_only")}</p>}
      {edit && <AccountDialog account={edit === "new" ? null : edit} gl={gl as any[]} onClose={() => setEdit(null)} />}
    </PageShell>
  );
}

function AccountDialog({ account, gl, onClose }: { account: TreasuryAccount | null; gl: any[]; onClose: () => void }) {
  const base = useBaseCurrency();
  const save = useSaveTreasuryAccount();
  const [f, setF] = useState<TreasuryAccountInput>(() => account ? {
    id: account.id, name: account.name, bank_name: account.bank_name ?? "", account_number: account.account_number ?? "", currency: account.currency,
    account_type: account.account_type, gl_account_id: account.gl_account_id ?? "", opening_balance: account.opening_balance, opening_date: account.opening_date, is_active: account.is_active,
    min_balance: account.min_balance ?? null, max_balance: account.max_balance ?? null, overdraft_limit: account.overdraft_limit ?? null, opening_base_amount: account.opening_base_amount ?? null,
  } : { name: "", bank_name: "", account_number: "", currency: base, account_type: "bank", gl_account_id: "", opening_balance: 0, opening_date: new Date().toISOString().slice(0, 10), is_active: true, min_balance: null, max_balance: null, overdraft_limit: null, opening_base_amount: null });
  const set = <K extends keyof TreasuryAccountInput>(k: K, v: TreasuryAccountInput[K]) => setF((p) => ({ ...p, [k]: v }));
  // Mêmes comptes que le contrôle de la base : ceux du référentiel de la société. Aucun choix tant qu'ils ne sont pas lus.
  const expected = useTreasuryPrefixes();
  const prefixes = expected.data?.[f.account_type];
  const choices = expected.data ? gl.filter((g) => g.is_active && !g.is_header && matchesPrefix(g.code, prefixes)) : [];
  const { data: treasuryAccounts = [] } = useTreasuryAccounts();
  // Nouveau compte : premier compte comptable libre du type proposé (modifiable) ; un compte existant garde le sien.
  const suggestedGl = !account && !f.gl_account_id ? suggestTreasuryGl(choices, treasuryAccounts.map((a) => a.gl_account_id)) : "";
  const glId = f.gl_account_id || suggestedGl;
  const error = validateTreasuryAccount({ name: f.name, account_type: f.account_type, currency: f.currency, gl_code: gl.find((g) => g.id === glId)?.code }, prefixes)
    ?? (expected.isError ? tr("treasury:accounts.prefixes_error", { message: (expected.error as Error).message }) : null);
  const used = !!account && Number(account.balance) !== Number(account.opening_balance);
  // Nouveau compte : l'ouverture reprend le solde du grand livre (règlements antérieurs compris) tant qu'elle n'est pas saisie.
  const [openingTyped, setOpeningTyped] = useState(false);
  const proposal = useOpeningProposal(glId, f.opening_date, !account && f.currency === base);
  const proposed = !account && f.currency === base ? proposal.data : undefined;
  const opening = openingTyped || proposed === undefined ? f.opening_balance : proposed;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form" className="max-sm:[&_input]:min-h-11 max-sm:[&_input]:text-base max-sm:[&_select]:min-h-11 max-sm:[&_select]:text-base">
        <DialogHeader>
          <DialogTitle className="text-sm">{account ? tr("treasury:accounts.edit_row", { name: account.name }) : tr("treasury:accounts.new")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("treasury:accounts.help")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="ta-name">{tr("treasury:accounts.name_label")}</Label>
            <Input id="ta-name" className="h-8 text-xs" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={tr("treasury:accounts.name_placeholder")} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-type">{tr("treasury:accounts.type_label")}</Label>
            <select id="ta-type" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.account_type} disabled={!!account}
              onChange={(e) => { set("account_type", e.target.value as TreasuryKind); set("gl_account_id", ""); }}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-gl">{tr("treasury:accounts.gl")} *{prefixes?.length ? ` (${prefixHint(prefixes)})` : ""}</Label>
            <select id="ta-gl" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={glId} disabled={used} onChange={(e) => set("gl_account_id", e.target.value)}>
              <option value="">{tr("treasury:accounts.choose")}</option>
              {choices.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-bank">{f.account_type === "mobile_money" ? tr("treasury:accounts.operator") : f.account_type === "cash" ? tr("treasury:accounts.place") : tr("treasury:accounts.bank_only")}</Label>
            <Input id="ta-bank" className="h-8 text-xs" value={f.bank_name} onChange={(e) => set("bank_name", e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-number">{f.account_type === "mobile_money" ? tr("treasury:accounts.phone") : tr("treasury:accounts.number")}</Label>
            <Input id="ta-number" className="h-8 text-xs font-mono" value={f.account_number} onChange={(e) => set("account_number", e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-currency">{tr("treasury:accounts.currency")}</Label>
            <Input id="ta-currency" className="h-8 text-xs w-24" maxLength={3} value={f.currency} disabled={used} onChange={(e) => set("currency", e.target.value.toUpperCase())} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-opening">{tr("treasury:accounts.opening")}</Label>
            <Input id="ta-opening" type="number" step="0.01" className="h-8 text-xs" value={opening} disabled={used} aria-describedby={proposed ? "ta-opening-help" : undefined}
              onChange={(e) => { setOpeningTyped(true); set("opening_balance", Number(e.target.value)); }} />
            {!!proposed && <p id="ta-opening-help" className="text-[11px] text-muted-foreground" data-testid="treasury-opening-proposal">
              {opening === proposed ? tr("treasury:accounts.from_ledger") : tr("treasury:accounts.ledger_differs", { amount: fmt(proposed, base) })}</p>}</div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="ta-opening-date">{tr("treasury:accounts.at")}</Label>
            <Input id="ta-opening-date" type="date" className="h-8 text-xs" value={f.opening_date ?? ""} disabled={used} onChange={(e) => set("opening_date", e.target.value || null)} /></div>
          {f.currency !== base && /^[A-Z]{3}$/.test(f.currency) && Number(opening) !== 0 && <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="ta-opening-base">{tr("treasury:fx.opening_base", { base })}</Label>
            <Input id="ta-opening-base" inputMode="decimal" className="h-8 text-xs text-right" value={f.opening_base_amount ?? ""} disabled={used} placeholder={tr("treasury:fx.rate_auto")}
              onChange={(e) => set("opening_base_amount", e.target.value.trim() === "" ? null : Number(e.target.value.replace(/\s/g, "").replace(",", ".")))} /></div>}
          <fieldset className="col-span-1 sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-border pt-2">
            <legend className="text-[11px] text-muted-foreground">{tr("treasury:accounts.limits")}</legend>
            {([["min_balance", tr("treasury:accounts.min")], ["max_balance", tr("treasury:accounts.max")], ["overdraft_limit", tr("treasury:accounts.overdraft")]] as const).map(([k, l]) => (
              <div key={k} className="space-y-1.5"><Label className="text-xs" htmlFor={`ta-${k}`}>{l}</Label>
                <Input id={`ta-${k}`} inputMode="decimal" className="h-8 text-xs text-right" value={f[k] ?? ""}
                  onChange={(e) => set(k, e.target.value.trim() === "" ? null : Number(e.target.value.replace(/\s/g, "").replace(",", ".")))} /></div>
            ))}
          </fieldset>
          <label className="flex items-end gap-2 text-xs pb-1.5"><Switch aria-label={tr("treasury:accounts.is_active")} checked={f.is_active} onCheckedChange={(v) => set("is_active", v)} />{tr("treasury:accounts.active")}</label>
        </div>
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("treasury:common.cancel")}</Button>
          <Button size="sm" disabled={!!error || save.isPending || proposal.isLoading} onClick={() => save.mutate({ ...f, opening_balance: opening, gl_account_id: glId, bank_name: f.bank_name.trim(), name: f.name.trim() }, { onSuccess: onClose })}>{tr("treasury:common.save")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
