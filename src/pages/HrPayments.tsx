import { lazyValue } from "@/i18n/lazy-value";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useId, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useEmployees, useHrPayrollSettings, usePayrollRuns } from "@/hooks/use-hr-data";
import { PayrollPayableBalances } from "@/components/PayrollPayableBalances";
import { useTreasuryAccounts } from "@/hooks/use-treasury-accounts";
import {
  FILE_FIELDS, useApprovePaymentBatch, useBankFileProfiles, useCancelPaymentBatch, useCreatePaymentBatch, usePaymentBatches, usePaymentFile, usePaymentProposal,
  useRecordPaymentResults, useSaveBankFileProfile, type BankFileProfile, type PaymentBatch, type PaymentRecovery,
  useCancelPayrollSalaryAdvance, useDecidePayrollSalaryAdvance, usePayPayrollSalaryAdvance, usePayrollSalaryAdvances,
  useProposePayrollSalaryAdvanceRecovery, useRequestPayrollSalaryAdvance, useReversePayrollSalaryAdvance,
} from "@/hooks/use-hr-payments";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { dateFr } from "@/lib/document-pdf";
import { batchPaymentMethod, canRecordSettlement, paymentMethodLabel } from "@/lib/payroll-payment";

import { useCancelPayrollPayment } from "@/hooks/use-payroll-ledger";
import { toast } from "sonner";
import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const STATUS: Record<string, [string, "default" | "outline" | "secondary" | "destructive"]> = lazyValue(() => ({
  draft: [tr("hr:hr_payments.en_preparation"), "outline"], approved: [tr("hr:hr_payments.approuve"), "secondary"], sent: [tr("hr:hr_payments.emis_a_la_banque"), "default"], closed: [tr("hr:hr_payments.cloture"), "default"],
  cancelled: [tr("hr:hr_payments.annule"), "destructive"], pending: [tr("hr:hr_payments.en_attente_du_retour"), "outline"], paid: [tr("hr:hr_payments.paye"), "default"], rejected: [tr("hr:hr_payments.rejete"), "destructive"],
}));
const money = (v: number, c: string) => `${formatNumber(Number(v))} ${c}`;
const accountTypeLabel = (type: string) => type === "cash" ? tr("hr:hr_payments.type_caisse") : type === "mobile_money" ? tr("hr:hr_payments.type_mobile_money") : type === "bank" ? tr("hr:hr_payments.type_banque") : type;

export default function HrPayments() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const { data: access } = useMyAccess();
  const can = (p: string) => (access?.permissions ?? []).includes(p);
  const [tab, setTab] = useState<"batches" | "balances" | "formats" | "advances">("batches");
  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_payments.rh_et_paie"), href: "/hr" }, { label: tr("hr:hr_payments.transactions") }, { label: tr("hr:hr_payments.paiement_des_salaires") }]} />
        <TransactionTabsBar module="/hr" />
        <GuidanceBanner title={tr("hr:hr_payments.paiement_des_salaires")}
          description={tr("hr:hr_payments.preparez_un_lot_par_mode_de")} />
      <PageHeader title={tr("hr:hr_payments.paiement_des_salaires")} />
        <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
        <TabsList aria-label={tr("hr:hr_payments.paiement_des_salaires")} className="mb-3">
          {([["batches", tr("hr:hr_payments.lots_de_paiement")], ...(can("hr.view_payroll") ? [["balances", tr("hr:hr_payments.soldes_dus_par_salarie")]] as const : []), ["formats", tr("hr:hr_payments.formats_de_fichier_bancaire")]] as const).map(([id, label]) =>
            <TabsTrigger key={id} value={id} className="gap-1.5">{label}</TabsTrigger>)}
          {can("hr.view_sensitive") && <TabsTrigger value="advances" className="gap-1.5">{tr("hr:hr_payments.avances_sur_salaire")}</TabsTrigger>}
        </TabsList>
        <TabsContent value={tab}>
        {tab === "batches" && <BatchesTab canPrepare={can("hr.payroll_payment")} canApprove={can("hr.payroll_payment_approve")} />}
        {tab === "balances" && <PayrollPayableBalances />}
        {tab === "formats" && <FormatsTab canManage={can("hr.payroll_settings")} />}
        {tab === "advances" && <SalaryAdvancesTab canRequest={can("hr.payroll_payment")} canApprove={can("hr.payroll_payment_approve")} canReverse={can("hr.payroll_payment_approve")} canPay={can("hr.payroll_payment")} canRecover={can("hr.create_payroll_run")} />}
        </TabsContent>
      </Tabs>
    </div>
    </PageShell>
  );
}

const ADVANCE_STATUS:Record<string,string>={get pending() { return tr("hr:hr_payments.en_attente"); },get approved() { return tr("hr:hr_payments.approuvee"); },get rejected() { return tr("hr:hr_payments.rejetee"); },get cancelled() { return tr("hr:hr_payments.annulee"); },get paid() { return tr("hr:hr_payments.payee"); },get reversed() { return tr("hr:hr_payments.salaire_paiement_annule"); }};

function SalaryAdvancesTab({canRequest,canApprove,canReverse,canPay,canRecover}:{canRequest:boolean;canApprove:boolean;canReverse:boolean;canPay:boolean;canRecover:boolean}) {
  const {data:employees=[]}=useEmployees(); const {data:runs=[]}=usePayrollRuns(); const {data:accounts=[]}=useTreasuryAccounts();
  const {data:payrollSettings}=useHrPayrollSettings(); const currency=payrollSettings?.currency_code?.trim()??"";
  const advances=usePayrollSalaryAdvances(); const request=useRequestPayrollSalaryAdvance(); const decide=useDecidePayrollSalaryAdvance();
  const cancel=useCancelPayrollSalaryAdvance(); const pay=usePayPayrollSalaryAdvance(); const recover=useProposePayrollSalaryAdvanceRecovery(); const reverse=useReversePayrollSalaryAdvance();
  const [form,setForm]=useState({employee_id:"",amount:"",purpose:""}); const [treasury,setTreasury]=useState("");
  const [date,setDate]=useState(new Date().toISOString().slice(0,10)); const [runId,setRunId]=useState("");
  const [recoveryAmounts,setRecoveryAmounts]=useState<Record<string,string>>({});
  // Motif saisi dans la page (rejet, annulation de la demande, annulation du paiement) : plus de boîte du navigateur.
  const [asking,setAsking]=useState<{id:string;kind:"reject"|"cancel"|"reverse";reason:string}|null>(null);
  const askLabel={reject:tr("hr:hr_payments.motif_du_rejet"),cancel:tr("hr:hr_payments.motif_de_l_annulation"),reverse:tr("hr:hr_payments.motif_de_l_annulation_du_paiement")};
  const confirmAsk=(a:{id:string})=>{
    if(!asking||asking.id!==a.id) return; const reason=asking.reason.trim(); if(reason.length<3) return;
    const done={onSuccess:()=>setAsking(null)};
    if(asking.kind==="reject") decide.mutate({id:a.id,approve:false,reason},done);
    else if(asking.kind==="cancel") cancel.mutate({id:a.id,reason},done);
    else reverse.mutate({id:a.id,reason,reversal_date:date},done);
  };
  const eligibleEmployees=employees.filter((e)=>e.status==="active");
  const treasuryAccounts=(accounts as {id:string;name:string;account_type:string;is_active:boolean}[]).filter((a)=>a.is_active&&["bank","cash","mobile_money"].includes(a.account_type));
  const drafts=runs.filter((r)=>r.status==="draft");
  return <section className="space-y-3">
    {canRequest&&<div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
      <Select label={tr("hr:hr_payments.salarie")} value={form.employee_id} onChange={(v)=>setForm({...form,employee_id:v})} options={eligibleEmployees.map((e)=>[e.id,`${e.matricule} · ${e.first_name} ${e.last_name}`])}/>
      <Field label={tr("hr:hr_payments.montant_demande")} type="number" value={form.amount} onChange={(v)=>setForm({...form,amount:v})}/>
      <Field label={tr("hr:hr_payments.motif")} value={form.purpose} onChange={(v)=>setForm({...form,purpose:v})}/>
      <div className="pt-5"><Button size="sm" disabled={!form.employee_id||Number(form.amount)<=0||!form.purpose.trim()||request.isPending}
        onClick={()=>request.mutate({employee_id:form.employee_id,amount:Number(form.amount),purpose:form.purpose},{onSuccess:()=>setForm({employee_id:"",amount:"",purpose:""})})}>{tr("hr:hr_payments.creer_la_demande")}</Button></div>
    </div>}
    {canPay&&<div className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-card p-3">
      <Select label={tr("hr:hr_payments.compte_de_tresorerie")} value={treasury} onChange={setTreasury} options={treasuryAccounts.map((a)=>[a.id,`${a.name} · ${accountTypeLabel(a.account_type)}`])}/>
      <Field label={tr("hr:hr_payments.date_de_paiement")} type="date" value={date} onChange={setDate}/>
      <p className="text-xs text-muted-foreground">{tr("hr:hr_payments.le_paiement_confirme_cree_ensemble_l")}</p>
    </div>}
    {advances.isError&&<p role="alert" className="text-xs text-destructive">{tr("hr:hr_payments.chargement_des_avances_impossible")}</p>}
    {(advances.data??[]).map((a)=>{
      const amount=Number(recoveryAmounts[a.id]??a.remaining_amount);
      return <article key={a.id} className="space-y-2 rounded-md border border-border bg-card p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold">{a.request_number} · {a.matricule} · {a.first_name} {a.last_name}</h3>
          <p className="text-xs text-muted-foreground">{a.purpose}{" "}{tr("hr:hr_payments.avance")}{" "}{money(a.amount,currency)}{" "}{tr("hr:hr_payments.recupere")}{" "}{money(a.recovered_amount,currency)}{" "}{tr("hr:hr_payments.disponible")}{" "}{money(a.remaining_amount,currency)}</p></div>
          <Badge variant={a.status==="rejected"||a.status==="cancelled"||a.status==="reversed"?"destructive":a.status==="paid"?"default":"secondary"}>{ADVANCE_STATUS[a.status]??a.status}</Badge></div>
        <div className="flex flex-wrap items-end gap-2">
          {a.status==="pending"&&canApprove&&<><Button size="sm" onClick={()=>decide.mutate({id:a.id,approve:true})}>{tr("hr:hr_payments.approuver")}</Button>
            <Button size="sm" variant="outline" onClick={()=>setAsking({id:a.id,kind:"reject",reason:""})}>{tr("hr:hr_payments.rejeter")}</Button></>}
          {canRequest&&["pending","approved","rejected"].includes(a.status)&&<Button size="sm" variant="outline" onClick={()=>setAsking({id:a.id,kind:"cancel",reason:""})}>{tr("hr:hr_payments.annuler")}</Button>}
          {a.status==="approved"&&canPay&&<Button size="sm" disabled={!treasury||!date||pay.isPending} onClick={()=>{const account=treasuryAccounts.find((x)=>x.id===treasury);if(account)pay.mutate({id:a.id,payment_date:date,payment_method:account.account_type==="bank"?"bank_transfer":account.account_type,treasury_account_id:treasury})}}>{tr("hr:hr_payments.payer")}</Button>}
          {a.status==="paid"&&canRecover&&a.remaining_amount>0&&<>
            <Select label={tr("hr:hr_payments.cycle_brouillon")} value={runId} onChange={setRunId} options={drafts.map((r)=>[r.id,r.period])}/>
            <Field label={tr("hr:hr_payments.retenue_proposee")} type="number" value={String(recoveryAmounts[a.id]??a.remaining_amount)} onChange={(v)=>setRecoveryAmounts({...recoveryAmounts,[a.id]:v})}/>
            <Button size="sm" variant="outline" disabled={!runId||amount<=0||amount>a.remaining_amount||recover.isPending}
              onClick={()=>recover.mutate({advance_id:a.id,run_id:runId,amount,reason:tr("hr:hr_payments.recuperation_de", {number:a.request_number})})}>{tr("hr:hr_payments.proposer_la_retenue")}</Button>
          </>}
          {a.status==="paid"&&canReverse&&a.recovered_amount===0&&a.remaining_amount===a.amount&&<Button size="sm" variant="outline" disabled={reverse.isPending}
            onClick={()=>setAsking({id:a.id,kind:"reverse",reason:""})}>{tr("hr:hr_payments.annuler_le_paiement")}</Button>}
          {asking?.id===a.id&&<span className="flex w-full flex-wrap items-center gap-1">
            <Input aria-label={askLabel[asking.kind]} placeholder={askLabel[asking.kind]} className="h-8 w-72 max-w-full text-xs" value={asking.reason} onChange={(e)=>setAsking({...asking,reason:e.target.value})}/>
            <Button size="sm" variant={asking.kind==="reject"?"default":"destructive"} disabled={asking.reason.trim().length<3||decide.isPending||cancel.isPending||reverse.isPending} onClick={()=>confirmAsk(a)}>{tr("hr:hr_payments.confirmer")}</Button>
            <Button size="sm" variant="ghost" onClick={()=>setAsking(null)}>{tr("hr:hr_payments.renoncer")}</Button>
          </span>}
          {a.status==="reversed"&&<p className="w-full text-[11px] text-muted-foreground">{tr("hr:hr_payments.avance_paiement_annule", {date:formatDate(a.reversed_at), reason:a.reversal_reason??"—"})}{a.reversal_piece?` · ${tr("hr:hr_payments.piece_n", {piece:a.reversal_piece})}`:""}</p>}
          {a.status==="paid"&&a.journal_entry_id&&<p className="w-full text-[11px] text-muted-foreground">{tr("hr:hr_payments.avance_payee_le", {date:formatDate(a.paid_at)})}{" · "}{a.entry_piece?tr("hr:hr_payments.piece_n", {piece:a.entry_piece}):tr("hr:hr_payments.ecriture_enregistree")}</p>}
        </div>
      </article>;
    })}
    {!advances.isLoading&&!(advances.data??[]).length&&<p className="text-xs text-muted-foreground">{tr("hr:hr_payments.aucune_avance_sur_salaire")}</p>}
  </section>;
}

function BatchesTab({ canPrepare, canApprove }: { canPrepare: boolean; canApprove: boolean }) {
  const { data: runs = [] } = usePayrollRuns();
  const { data: accounts = [] } = useTreasuryAccounts();
  const { data: profiles = [] } = useBankFileProfiles();
  const batches = usePaymentBatches();
  const create = useCreatePaymentBatch();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ run_id: "", bank_account_id: "", profile_id: "", payment_date: today, reference: "" });
  const posted = runs.filter((r) => r.status === "posted");
  const payers = (accounts as { id: string; name: string; currency: string; account_type: string; is_active: boolean }[])
    .filter((a) => a.is_active && ["bank", "cash", "mobile_money"].includes(a.account_type));
  const payer = payers.find((a) => a.id === form.bank_account_id);
  const proposal = usePaymentProposal(form.run_id);
  const [recoveries, setRecoveries] = useState<Record<string, string>>({});
  const isBank = (payer?.account_type ?? "bank") === "bank";
  // Le compte choisi fixe le mode du lot : seul un compte bancaire avec un format produit un fichier de virement.
  const method = payer ? batchPaymentMethod(payer.account_type, isBank && !!form.profile_id) : null;
  // Seuls les salariés réglés par ce mode entrent dans le lot.
  const overpaid = (proposal.data ?? []).filter((r) => !method || r.payment_method === method);
  const recoveryOf = (r: PaymentRecovery) => Number(recoveries[`${form.run_id}:${r.employee_id}`] ?? r.proposed);
  const recoveryValid = overpaid.every((r) => { const v = recoveryOf(r); return Number.isFinite(v) && v >= 0 && v <= r.proposed; });
  const runCurrency = posted.find((r) => r.id === form.run_id)?.payroll_currency_code ?? "";
  return <section className="space-y-3">
    {canPrepare && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6">
      <Select label={tr("hr:hr_payments.cycle_comptabilise")} value={form.run_id} onChange={(v) => setForm({ ...form, run_id: v })}
        options={posted.map((r) => [r.id, tr("hr:hr_payments.periodv_net_v2", { period: r.period, v: r.run_kind === "regularization" ? ` (${tr("hr:hr_payments.regularisation")})` : "", v2: money(r.net_total, r.payroll_currency_code ?? "") })])} />
      <Select label={tr("hr:hr_payments.compte_de_tresorerie_payeur")} value={form.bank_account_id} onChange={(v) => setForm({ ...form, bank_account_id: v })}
        options={payers.map((a) => [a.id, `${a.name} (${a.currency}) · ${accountTypeLabel(a.account_type)}`])} />
      {isBank && <Select label={tr("hr:hr_payments.format_de_fichier")} value={form.profile_id} onChange={(v) => setForm({ ...form, profile_id: v })} empty={tr("hr:hr_payments.aucun_format_cheques")}
        options={profiles.filter((p) => p.active).map((p) => [p.id!, `${p.label}${p.bank_name ? ` · ${p.bank_name}` : ""}`])} />}
      <Field label={tr("hr:hr_payments.date_de_paiement")} type="date" value={form.payment_date} onChange={(v) => setForm({ ...form, payment_date: v })} />
      <Field label={tr("hr:hr_payments.reference_facultative")} value={form.reference} onChange={(v) => setForm({ ...form, reference: v })} />
      <div className="pt-5"><Button size="sm" disabled={!form.run_id || !method || !form.payment_date || create.isPending || proposal.isLoading || !recoveryValid}
        onClick={() => create.mutate({ ...form, profile_id: method === "bank_transfer" ? form.profile_id : null, reference: form.reference || null,
          recoveries: proposal.data ? overpaid.map((r) => ({ employee_id: r.employee_id, amount: recoveryOf(r) })) : null })}>{tr("hr:hr_payments.preparer_le_lot")}</Button></div>
      {method && <p className="text-[11px] text-muted-foreground sm:col-span-3 lg:col-span-6">{tr("hr:hr_payments.lot")}{" "}{paymentMethodLabel(method)}{" "}{tr("hr:hr_payments.seuls_les_salaries_regles_par_ce")}{method === "bank_transfer" ? tr("hr:hr_payments.le_fichier_de_la_banque_se") : tr("hr:hr_payments.les_reglements_se_saisissent_des_l")}</p>}
      {isBank && !profiles.length && <p className="text-[11px] text-muted-foreground sm:col-span-3 lg:col-span-6">{tr("hr:hr_payments.pour_un_fichier_de_virement_decrivez")}</p>}
      {proposal.isError && <p role="alert" className="text-xs text-destructive sm:col-span-3 lg:col-span-6">{tr("hr:hr_payments.trop_percu_illisible")}</p>}
      {overpaid.length > 0 && <div role="status" data-testid="payroll-overpaid" className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-xs sm:col-span-3 lg:col-span-6">
        <p className="font-medium">{tr("hr:hr_payments.trop_percu_titre")}</p>
        <p className="text-muted-foreground">{tr("hr:hr_payments.trop_percu_aide")}</p>
        {overpaid.map((r) => <div key={r.employee_id} className="flex flex-wrap items-end gap-3">
          <span className="min-w-0 flex-1 basis-56">{r.matricule} · {r.employee_name}<br /><span className="text-muted-foreground">{tr("hr:hr_payments.trop_percu_ligne", { net: money(r.net, runCurrency), overpaid: money(r.overpaid, runCurrency) })}</span></span>
          <Field label={tr("hr:hr_payments.trop_percu_reprise", { matricule: r.matricule })} type="number" value={recoveries[`${form.run_id}:${r.employee_id}`] ?? String(r.proposed)}
            onChange={(v) => setRecoveries({ ...recoveries, [`${form.run_id}:${r.employee_id}`]: v })} />
          <span className="pb-1">{tr("hr:hr_payments.trop_percu_verse", { amount: money(r.net - (recoveryOf(r) || 0), runCurrency) })}</span>
        </div>)}
        {!recoveryValid && <p role="alert" className="text-destructive">{tr("hr:hr_payments.trop_percu_invalide")}</p>}
      </div>}
    </div>}
    {batches.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_payments.chargement_impossible")}{hrErrorMessage(batches.error) ? ` : ${hrErrorMessage(batches.error)}` : "."}</p>}
    {(batches.data ?? []).map((b) => <BatchCard key={b.id} batch={b} canPrepare={canPrepare} canApprove={canApprove} />)}
    {!batches.isLoading && !(batches.data ?? []).length && <p className="text-xs text-muted-foreground">{tr("hr:hr_payments.aucun_lot_de_paiement")}</p>}
  </section>;
}

function BatchCard({ batch: b, canPrepare, canApprove }: { batch: PaymentBatch; canPrepare: boolean; canApprove: boolean }) {
  const approve = useApprovePaymentBatch();
  const cancel = useCancelPaymentBatch();
  const file = usePaymentFile();
  const results = useRecordPaymentResults();
  // V457 : annulation d'un salaire payé (motif obligatoire, autre personne que celle qui a saisi le paiement).
  const cancelPayment = useCancelPayrollPayment();
  const [cancelling, setCancelling] = useState<{ id: string; reason: string } | null>(null);
  const [reason, setReason] = useState("");
  const [resultDate, setResultDate] = useState(new Date().toISOString().slice(0, 10));
  const [decisions, setDecisions] = useState<Record<string, { status: "paid" | "rejected" | ""; reason: string }>>({});
  const pending = b.lines.filter((l) => l.status === "pending");
  const chosen = Object.entries(decisions).filter(([, d]) => d.status);
  const transfer = (b.payment_method ?? "bank_transfer") === "bank_transfer";
  const settle = canPrepare && canRecordSettlement(b.status, b.payment_method);
  const valid = chosen.length > 0 && chosen.every(([, d]) => d.status === "paid" || d.reason.trim().length >= 3);
  return <article className="space-y-2 rounded-md border border-border bg-card p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><strong className="font-mono">{b.batch_number}</strong>{" "}{tr("hr:hr_payments.paie")}{" "}{b.period} · {b.bank_account_name} · {paymentMethodLabel(b.payment_method)}{b.profile_label ? ` · ${b.profile_label}` : ""}{" "}{tr("hr:hr_payments.paiement_le")}{" "}{dateFr(b.payment_date)}
        <div className="text-muted-foreground">{b.line_count}{" "}{tr("hr:hr_payments.ligne_s")}{" "}{money(b.total_amount, b.currency)}{b.file_sha256 ? tr("hr:hr_payments.fichier_file_name_sha_256_v", { file_name: b.file_name, v: b.file_sha256.slice(0, 12) }) : ""}{b.cancelled_reason ? tr("hr:hr_payments.annule_cancelled_reason", { cancelled_reason: b.cancelled_reason }) : ""}</div></div>
      <Badge variant={STATUS[b.status][1]}>{STATUS[b.status][0]}</Badge>
    </div>
    <div className="flex flex-wrap gap-2">
      {canApprove && b.status === "draft" && <Button size="sm" className="h-7 text-xs" disabled={approve.isPending} onClick={() => approve.mutate(b.id)}>{tr("hr:hr_payments.approuver_le_lot")}</Button>}
      {canPrepare && transfer && (b.status === "approved" || b.status === "sent" || b.status === "closed") &&
        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={file.isPending} onClick={() => file.mutate(b.id)}>
          {b.file_sha256 ? tr("hr:hr_payments.reediter_le_fichier") : tr("hr:hr_payments.generer_et_telecharger_le_fichier")}</Button>}
      {canPrepare && (b.status === "draft" || b.status === "approved") && <>
        <Input aria-label={tr("hr:hr_payments.motif_d_annulation_batch_number", { batch_number: b.batch_number })} placeholder={tr("hr:hr_payments.motif_d_annulation")} className="h-7 w-44 text-xs max-w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate({ id: b.id, reason })}>{tr("hr:hr_payments.annuler_le_lot")}</Button></>}
    </div>
    <Table aria-label={tr("hr:hr_payments.lignes_du_lot_de_paiement")} mobileColumns={[{ label: tr("hr:hr_payments.n") }, { label: tr("hr:hr_payments.salarie_2"), kind: "primary" }, { label: tr("hr:hr_payments.compte") }, { label: tr("hr:hr_payments.montant") }, { label: tr("hr:hr_payments.etat"), wide: true }, { label: transfer ? tr("hr:hr_payments.retour_de_la_banque") : tr("hr:hr_payments.reglement"), kind: "actions" }]} className="w-full text-left md:min-w-[40rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-1">{tr("hr:hr_payments.n")}</TableHead><TableHead className="h-auto p-1">{tr("hr:hr_payments.salarie_2")}</TableHead><TableHead className="h-auto p-1">{tr("hr:hr_payments.compte")}</TableHead><TableHead className="h-auto p-1 text-right">{tr("hr:hr_payments.montant")}</TableHead><TableHead className="h-auto p-1">{tr("hr:hr_payments.etat")}</TableHead>{settle && <TableHead className="h-auto p-1">{transfer ? tr("hr:hr_payments.retour_de_la_banque") : tr("hr:hr_payments.reglement")}</TableHead>}</TableRow></TableHeader>
      <TableBody>{b.lines.map((l) => <TableRow key={l.id} className="border-b border-border/60">
        <TableCell className="p-1">{l.line_number}</TableCell><TableCell className="p-1">{l.matricule} · {l.beneficiary_name}</TableCell><TableCell className="p-1 font-mono">{l.bank_account}</TableCell>
        <TableCell className="p-1 text-right">{money(l.amount, b.currency)}{Number(l.recovery_amount ?? 0) > 0 ? <div className="text-muted-foreground">{tr("hr:hr_payments.trop_percu_repris", { amount: money(l.recovery_amount!, b.currency) })}</div> : null}</TableCell>
        <TableCell className="p-1"><Badge variant={STATUS[l.status][1]}>{STATUS[l.status][0]}</Badge>{l.rejection_reason ? <div className="text-muted-foreground">{l.rejection_reason}</div> : null}
          {l.status === "paid" && l.entry_piece ? <div className="text-muted-foreground" data-testid={`payment-piece-${l.line_number}`}>{tr("hr:hr_payments.piece_n", { piece: l.entry_piece })}{l.result_date ? ` · ${formatDate(l.result_date)}` : ""}{l.treasury_recorded ? ` · ${tr("hr:hr_payments.mouvement_de_tresorerie_enregistre")}` : ""}</div> : null}
          {canApprove && l.status === "paid" && (cancelling?.id === l.id ? <span className="mt-1 flex flex-wrap gap-1">
            <Input aria-label={tr("hr:hr_payments.motif_annulation_paiement", { line_number: l.line_number })} placeholder={tr("hr:hr_payments.motif_d_annulation")} className="h-7 w-44 text-xs max-w-full"
              value={cancelling.reason} onChange={(e) => setCancelling({ id: l.id, reason: e.target.value })} />
            <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={cancelling.reason.trim().length < 3 || cancelPayment.isPending}
              onClick={() => cancelPayment.mutate({ lineId: l.id, reason: cancelling.reason.trim(), date: new Date().toISOString().slice(0, 10) }, {
                onSuccess: () => { setCancelling(null); toast.success(tr("hr:hr_payments.paiement_annule")); },
                onError: (error: Error) => toast.error(error.message),
              })}>{tr("hr:hr_payments.confirmer_annulation_paiement")}</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setCancelling(null)}>{tr("hr:hr_payments.renoncer")}</Button>
          </span> : <Button size="sm" variant="ghost" className="mt-1 h-7 text-xs" data-testid={`cancel-payment-${l.line_number}`}
            onClick={() => setCancelling({ id: l.id, reason: "" })}>{tr("hr:hr_payments.salaire_annuler_le_paiement")}</Button>)}</TableCell>
        {settle && <TableCell className="p-1">{l.status === "pending" && <span className="flex gap-1">
          <select aria-label={tr("hr:hr_payments.retour_ligne_line_number", { line_number: l.line_number })} className="h-7 rounded-md border border-input bg-background px-1 text-xs" value={decisions[l.id]?.status ?? ""}
            onChange={(e) => setDecisions((d) => ({ ...d, [l.id]: { status: e.target.value as "paid" | "rejected" | "", reason: d[l.id]?.reason ?? "" } }))}>
            <option value="">—</option><option value="paid">{tr("hr:hr_payments.paye")}</option><option value="rejected">{tr("hr:hr_payments.rejete")}</option></select>
          {decisions[l.id]?.status === "rejected" && <Input aria-label={tr("hr:hr_payments.motif_du_rejet_ligne_line_number", { line_number: l.line_number })} placeholder={tr("hr:hr_payments.motif_du_rejet")} className="h-7 w-36 text-xs max-w-full"
            value={decisions[l.id]?.reason ?? ""} onChange={(e) => setDecisions((d) => ({ ...d, [l.id]: { status: "rejected", reason: e.target.value } }))} />}
        </span>}</TableCell>}
      </TableRow>)}</TableBody></Table>
    {settle && pending.length > 0 && <div className="flex flex-wrap items-end gap-2">
      <Field label={transfer ? tr("hr:hr_payments.date_du_retour_bancaire") : tr("hr:hr_payments.date_du_reglement")} type="date" value={resultDate} onChange={setResultDate} />
      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setDecisions(Object.fromEntries(pending.map((l) => [l.id, { status: "paid" as const, reason: "" }])))}>{tr("hr:hr_payments.tout_marquer_paye")}</Button>
      <Button size="sm" className="h-8 text-xs" disabled={!valid || results.isPending}
        onClick={() => results.mutate({ id: b.id, result_date: resultDate, results: chosen.map(([id, d]) => ({ line_id: id, status: d.status as "paid" | "rejected", reason: d.reason || undefined })) },
          { onSuccess: () => setDecisions({}) })}>{transfer ? tr("hr:hr_payments.enregistrer_les_retours") : tr("hr:hr_payments.enregistrer_les_reglements")}</Button>
    </div>}
  </article>;
}

function FormatsTab({ canManage }: { canManage: boolean }) {
  const { data: profiles = [] } = useBankFileProfiles();
  const save = useSaveBankFileProfile();
  const empty: BankFileProfile = { code: "", label: "", bank_name: null, format_version: null, encoding: "UTF-8", separator: ";", header_row: true,
    date_format: "DD/MM/YYYY", decimal_separator: ",", amount_decimals: 0,
    columns: [{ header: "Matricule", field: "matricule" }, { header: "Bénéficiaire", field: "employee_name" }, { header: "RIB", field: "bank_account" }, { header: "Montant", field: "amount" }],
    notes: null, active: true };
  const [form, setForm] = useState<BankFileProfile>(empty);
  const setColumn = (i: number, patch: Partial<BankFileProfile["columns"][number]>) =>
    setForm({ ...form, columns: form.columns.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return <section className="space-y-3">
    <p className="text-[11px] text-muted-foreground">{tr("hr:hr_payments.aucun_format_bancaire_n_est_presume")}</p>
    {canManage && <div className="space-y-3 rounded-md border border-border bg-card p-3">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Field label={tr("hr:hr_payments.code_du_format")} value={form.code} onChange={(v) => setForm({ ...form, code: v.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} />
        <Field label={tr("hr:hr_payments.libelle_du_format")} value={form.label} onChange={(v) => setForm({ ...form, label: v })} />
        <Field label={tr("hr:hr_payments.banque")} value={form.bank_name ?? ""} onChange={(v) => setForm({ ...form, bank_name: v || null })} />
        <Field label={tr("hr:hr_payments.version_du_gabarit")} value={form.format_version ?? ""} onChange={(v) => setForm({ ...form, format_version: v || null })} />
        <Select label={tr("hr:hr_payments.separateur")} value={form.separator} onChange={(v) => setForm({ ...form, separator: (v || ";") as BankFileProfile["separator"] })}
          options={[[";", tr("hr:hr_payments.point_virgule")], [",", tr("hr:hr_payments.virgule")], ["|", tr("hr:hr_payments.barre_verticale")], ["TAB", tr("hr:hr_payments.tabulation")]]} />
        <Select label={tr("hr:hr_payments.encodage")} value={form.encoding} onChange={(v) => setForm({ ...form, encoding: (v || "UTF-8") as BankFileProfile["encoding"] })}
          options={[["UTF-8", "UTF-8"], ["ISO-8859-1", tr("hr:hr_payments.iso_8859_1_latin_1")], ["WINDOWS-1252", tr("hr:hr_payments.windows_1252")]]} />
        <Select label={tr("hr:hr_payments.format_de_date")} value={form.date_format} onChange={(v) => setForm({ ...form, date_format: (v || "DD/MM/YYYY") as BankFileProfile["date_format"] })}
          options={[["DD/MM/YYYY", tr("hr:hr_payments.jj_mm_aaaa")], ["YYYY-MM-DD", "AAAA-MM-JJ"], ["DDMMYYYY", "JJMMAAAA"], ["YYYYMMDD", "AAAAMMJJ"]]} />
        <Select label={tr("hr:hr_payments.separateur_decimal")} value={form.decimal_separator} onChange={(v) => setForm({ ...form, decimal_separator: (v || ",") as BankFileProfile["decimal_separator"] })}
          options={[[",", tr("hr:hr_payments.virgule")], [".", tr("hr:hr_payments.point")]]} />
        <Field label={tr("hr:hr_payments.decimales_du_montant")} type="number" value={String(form.amount_decimals)} onChange={(v) => setForm({ ...form, amount_decimals: Math.min(3, Math.max(0, Number(v) || 0)) })} />
        <label className="flex items-center gap-2 pt-5 text-xs min-h-11"><input type="checkbox" checked={form.header_row} onChange={(e) => setForm({ ...form, header_row: e.target.checked })} />{tr("hr:hr_payments.ligne_d_en_tete")}</label>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between flex-wrap"><h4 className="text-xs font-medium">{tr("hr:hr_payments.colonnes_dans_l_ordre_du_fichier")}</h4>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForm({ ...form, columns: [...form.columns, { header: "", field: "matricule" }] })}>{tr("hr:hr_payments.ajouter_une_colonne")}</Button></div>
        {form.columns.map((c, i) => <div key={i} className="grid max-w-3xl grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
          <Field label={tr("hr:hr_payments.en_tete_v", { v: i + 1 })} value={c.header} onChange={(v) => setColumn(i, { header: v })} />
          <Select label={tr("hr:hr_payments.contenu")} value={c.field ?? "__value"} onChange={(v) => setColumn(i, v === "__value" ? { field: undefined, value: c.value ?? "" } : { field: v || "matricule", value: undefined })}
            options={[...FILE_FIELDS, ["__value", tr("hr:hr_payments.valeur_fixe")]]} />
          {c.field === undefined ? <Field label={tr("hr:hr_payments.valeur_fixe")} value={c.value ?? ""} onChange={(v) => setColumn(i, { value: v })} /> : <span />}
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setForm({ ...form, columns: form.columns.filter((_, j) => j !== i) })}>{tr("hr:hr_payments.retirer")}</Button>
        </div>)}
      </div>
      <div className="flex gap-2 flex-wrap"><Button size="sm" disabled={!form.code || !form.label.trim() || save.isPending} onClick={() => save.mutate(form, { onSuccess: () => setForm(empty) })}>{form.id ? tr("hr:hr_payments.enregistrer_le_format") : tr("hr:hr_payments.ajouter_le_format")}</Button>
        {form.id && <Button size="sm" variant="outline" onClick={() => setForm(empty)}>{tr("hr:hr_payments.annuler")}</Button>}</div>
    </div>}
    <div className="overflow-x-auto rounded-md border border-border bg-card"><Table aria-label={tr("hr:hr_payments.formats_de_fichier_bancaire")} mobileColumns={[{ label: tr("hr:hr_payments.format"), kind: "primary" }, { label: tr("hr:hr_payments.banque") }, { label: tr("hr:hr_payments.parametres"), wide: true }, { label: tr("hr:hr_payments.colonnes"), wide: true }, { label: tr("hr:hr_payments.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]">
      <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_payments.format")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payments.banque")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payments.parametres")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_payments.colonnes")}</TableHead>{canManage && <TableHead className="h-auto p-2">{tr("hr:hr_payments.action")}</TableHead>}</TableRow></TableHeader>
      <TableBody>{profiles.map((p) => <TableRow key={p.id} className="border-b border-border/60">
        <TableCell className="p-2"><strong>{p.code}</strong><div>{p.label}</div></TableCell><TableCell className="p-2">{p.bank_name ?? "—"}{p.format_version ? ` · v${p.format_version}` : ""}</TableCell>
        <TableCell className="p-2">{`${p.separator === "TAB" ? tr("hr:hr_payments.tabulation") : `« ${p.separator} »`} · ${p.encoding} · ${p.date_format} ${tr("hr:hr_payments.decimale")} ${p.decimal_separator} » × ${p.amount_decimals}`}</TableCell>
        <TableCell className="p-2">{p.columns.map((c) => c.header).join(" | ")}</TableCell>
        {canManage && <TableCell className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForm({ ...p })}>{tr("hr:hr_payments.modifier")}</Button></TableCell>}
      </TableRow>)}
        {!profiles.length && <TableRow><TableCell colSpan={canManage ? 5 : 4} className="p-4 text-center text-muted-foreground">{tr("hr:hr_payments.aucun_format_defini")}</TableCell></TableRow>}</TableBody>
    </Table></div>
  </section>;
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  const designFieldId = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{label}</Label><Input id={`${designFieldId}-0`} aria-label={label} type={type} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" /></div>;
}

function Select({ label, value, onChange, options, empty = tr("hr:hr_payments.choisir") }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; empty?: string }) {
  const designFieldId1 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId1}-1`} className="text-xs">{label}</Label><select id={`${designFieldId1}-1`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"><option value="">{empty}</option>
    {options.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>;
}
