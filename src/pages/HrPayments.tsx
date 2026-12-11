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
  FILE_FIELDS, useApprovePaymentBatch, useBankFileProfiles, useCancelPaymentBatch, useCreatePaymentBatch, usePaymentBatches, usePaymentFile,
  useRecordPaymentResults, useSaveBankFileProfile, type BankFileProfile, type PaymentBatch,
  useCancelPayrollSalaryAdvance, useDecidePayrollSalaryAdvance, usePayPayrollSalaryAdvance, usePayrollSalaryAdvances,
  useProposePayrollSalaryAdvanceRecovery, useRequestPayrollSalaryAdvance, useReversePayrollSalaryAdvance,
} from "@/hooks/use-hr-payments";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { dateFr } from "@/lib/document-pdf";
import { batchPaymentMethod, canRecordSettlement, paymentMethodLabel } from "@/lib/payroll-payment";

const STATUS: Record<string, [string, "default" | "outline" | "secondary" | "destructive"]> = {
  draft: ["En préparation", "outline"], approved: ["Approuvé", "secondary"], sent: ["Émis à la banque", "default"], closed: ["Clôturé", "default"],
  cancelled: ["Annulé", "destructive"], pending: ["En attente du retour", "outline"], paid: ["Payé", "default"], rejected: ["Rejeté", "destructive"],
};
const money = (v: number, c: string) => `${Number(v).toLocaleString("fr-FR")} ${c}`;

export default function HrPayments() {
  const { data: access } = useMyAccess();
  const can = (p: string) => (access?.permissions ?? []).includes(p);
  const [tab, setTab] = useState<"batches" | "balances" | "formats" | "advances">("batches");
  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "RH et paie", href: "/hr" }, { label: "Transactions" }, { label: "Paiement des salaires" }]} />
        <TransactionTabsBar module="/hr" />
        <GuidanceBanner title="Paiement des salaires"
          description="Préparez un lot par mode de règlement (virement, chèque, espèces, mobile money) à partir d’un cycle comptabilisé et faites-le approuver par une autre personne. Un virement produit le fichier au format de votre banque, puis vous saisissez ses retours ; les autres modes se soldent dès l’approbation. Les paiements confirmés soldent le compte des rémunérations dues ; un rejet se repaie dans un nouveau lot." />
      <PageHeader title="Paiement des salaires" />
        <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
        <TabsList aria-label="Paiement des salaires" className="mb-3">
          {([["batches", "Lots de paiement"], ...(can("hr.view_payroll") ? [["balances", "Soldes dus par salarié"]] as const : []), ["formats", "Formats de fichier bancaire"]] as const).map(([id, label]) =>
            <TabsTrigger key={id} value={id} className="gap-1.5">{label}</TabsTrigger>)}
          {can("hr.view_sensitive") && <TabsTrigger value="advances" className="gap-1.5">Avances sur salaire</TabsTrigger>}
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

const ADVANCE_STATUS:Record<string,string>={pending:"En attente",approved:"Approuvée",rejected:"Rejetée",cancelled:"Annulée",paid:"Payée",reversed:"Paiement annulé"};

function SalaryAdvancesTab({canRequest,canApprove,canReverse,canPay,canRecover}:{canRequest:boolean;canApprove:boolean;canReverse:boolean;canPay:boolean;canRecover:boolean}) {
  const {data:employees=[]}=useEmployees(); const {data:runs=[]}=usePayrollRuns(); const {data:accounts=[]}=useTreasuryAccounts();
  const {data:payrollSettings}=useHrPayrollSettings(); const currency=payrollSettings?.currency_code?.trim()??"";
  const advances=usePayrollSalaryAdvances(); const request=useRequestPayrollSalaryAdvance(); const decide=useDecidePayrollSalaryAdvance();
  const cancel=useCancelPayrollSalaryAdvance(); const pay=usePayPayrollSalaryAdvance(); const recover=useProposePayrollSalaryAdvanceRecovery(); const reverse=useReversePayrollSalaryAdvance();
  const [form,setForm]=useState({employee_id:"",amount:"",purpose:""}); const [treasury,setTreasury]=useState("");
  const [date,setDate]=useState(new Date().toISOString().slice(0,10)); const [runId,setRunId]=useState("");
  const [recoveryAmounts,setRecoveryAmounts]=useState<Record<string,string>>({});
  const eligibleEmployees=employees.filter((e)=>e.status==="active");
  const treasuryAccounts=(accounts as {id:string;name:string;account_type:string;is_active:boolean}[]).filter((a)=>a.is_active&&["bank","cash","mobile_money"].includes(a.account_type));
  const drafts=runs.filter((r)=>r.status==="draft");
  return <section className="space-y-3">
    {canRequest&&<div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
      <Select label="Salarie" value={form.employee_id} onChange={(v)=>setForm({...form,employee_id:v})} options={eligibleEmployees.map((e)=>[e.id,`${e.matricule} · ${e.first_name} ${e.last_name}`])}/>
      <Field label="Montant demande" type="number" value={form.amount} onChange={(v)=>setForm({...form,amount:v})}/>
      <Field label="Motif" value={form.purpose} onChange={(v)=>setForm({...form,purpose:v})}/>
      <div className="pt-5"><Button size="sm" disabled={!form.employee_id||Number(form.amount)<=0||!form.purpose.trim()||request.isPending}
        onClick={()=>request.mutate({employee_id:form.employee_id,amount:Number(form.amount),purpose:form.purpose},{onSuccess:()=>setForm({employee_id:"",amount:"",purpose:""})})}>Creer la demande</Button></div>
    </div>}
    {canPay&&<div className="flex flex-wrap items-end gap-2 rounded-md border border-border bg-card p-3">
      <Select label="Compte de tresorerie" value={treasury} onChange={setTreasury} options={treasuryAccounts.map((a)=>[a.id,`${a.name} · ${a.account_type}`])}/>
      <Field label="Date de paiement" type="date" value={date} onChange={setDate}/>
      <p className="text-xs text-muted-foreground">Le paiement confirme cree ensemble l'ecriture et le mouvement de tresorerie.</p>
    </div>}
    {advances.isError&&<p role="alert" className="text-xs text-destructive">Chargement des avances impossible.</p>}
    {(advances.data??[]).map((a)=>{
      const amount=Number(recoveryAmounts[a.id]??a.remaining_amount);
      return <article key={a.id} className="space-y-2 rounded-md border border-border bg-card p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="text-sm font-semibold">{a.request_number} · {a.matricule} · {a.first_name} {a.last_name}</h3>
          <p className="text-xs text-muted-foreground">{a.purpose} · avance {money(a.amount,currency)} · récupéré {money(a.recovered_amount,currency)} · disponible {money(a.remaining_amount,currency)}</p></div>
          <Badge variant={a.status==="rejected"||a.status==="cancelled"||a.status==="reversed"?"destructive":a.status==="paid"?"default":"secondary"}>{ADVANCE_STATUS[a.status]??a.status}</Badge></div>
        <div className="flex flex-wrap items-end gap-2">
          {a.status==="pending"&&canApprove&&<><Button size="sm" onClick={()=>decide.mutate({id:a.id,approve:true})}>Approuver</Button>
            <Button size="sm" variant="outline" onClick={()=>{const reason=window.prompt("Motif du rejet");if(reason?.trim())decide.mutate({id:a.id,approve:false,reason})}}>Rejeter</Button></>}
          {canRequest&&["pending","approved","rejected"].includes(a.status)&&<Button size="sm" variant="outline" onClick={()=>{const reason=window.prompt("Motif de l'annulation");if(reason?.trim())cancel.mutate({id:a.id,reason})}}>Annuler</Button>}
          {a.status==="approved"&&canPay&&<Button size="sm" disabled={!treasury||!date||pay.isPending} onClick={()=>{const account=treasuryAccounts.find((x)=>x.id===treasury);if(account)pay.mutate({id:a.id,payment_date:date,payment_method:account.account_type==="bank"?"bank_transfer":account.account_type,treasury_account_id:treasury})}}>Payer</Button>}
          {a.status==="paid"&&canRecover&&a.remaining_amount>0&&<>
            <Select label="Cycle brouillon" value={runId} onChange={setRunId} options={drafts.map((r)=>[r.id,r.period])}/>
            <Field label="Retenue proposee" type="number" value={String(recoveryAmounts[a.id]??a.remaining_amount)} onChange={(v)=>setRecoveryAmounts({...recoveryAmounts,[a.id]:v})}/>
            <Button size="sm" variant="outline" disabled={!runId||amount<=0||amount>a.remaining_amount||recover.isPending}
              onClick={()=>recover.mutate({advance_id:a.id,run_id:runId,amount,reason:`Recuperation ${a.request_number}`})}>Proposer la retenue</Button>
          </>}
          {a.status==="paid"&&canReverse&&a.recovered_amount===0&&a.remaining_amount===a.amount&&<Button size="sm" variant="outline" disabled={reverse.isPending}
            onClick={()=>{const reason=window.prompt("Motif de l'annulation du paiement (contre-passation de l'écriture)");if(reason?.trim())reverse.mutate({id:a.id,reason:reason.trim(),reversal_date:date})}}>Annuler le paiement</Button>}
          {a.status==="reversed"&&<p className="w-full text-[11px] text-muted-foreground">Paiement annulé le {a.reversed_at} · motif : {a.reversal_reason}</p>}
          {a.status==="paid"&&a.journal_entry_id&&<p className="w-full text-[11px] text-muted-foreground">Paye le {a.paid_at} · ecriture {a.journal_entry_id}</p>}
        </div>
      </article>;
    })}
    {!advances.isLoading&&!(advances.data??[]).length&&<p className="text-xs text-muted-foreground">Aucune avance sur salaire.</p>}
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
  const isBank = (payer?.account_type ?? "bank") === "bank";
  // Le compte choisi fixe le mode du lot : seul un compte bancaire avec un format produit un fichier de virement.
  const method = payer ? batchPaymentMethod(payer.account_type, isBank && !!form.profile_id) : null;
  return <section className="space-y-3">
    {canPrepare && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6">
      <Select label="Cycle comptabilisé" value={form.run_id} onChange={(v) => setForm({ ...form, run_id: v })}
        options={posted.map((r) => [r.id, `${r.period}${r.run_kind === "regularization" ? " (régularisation)" : ""} · net ${money(r.net_total, r.payroll_currency_code ?? "")}`])} />
      <Select label="Compte de trésorerie payeur" value={form.bank_account_id} onChange={(v) => setForm({ ...form, bank_account_id: v })}
        options={payers.map((a) => [a.id, `${a.name} (${a.currency}) · ${a.account_type === "cash" ? "caisse" : a.account_type === "mobile_money" ? "mobile money" : "banque"}`])} />
      {isBank && <Select label="Format de fichier" value={form.profile_id} onChange={(v) => setForm({ ...form, profile_id: v })} empty="Aucun : paiement par chèques"
        options={profiles.filter((p) => p.active).map((p) => [p.id!, `${p.label}${p.bank_name ? ` · ${p.bank_name}` : ""}`])} />}
      <Field label="Date de paiement" type="date" value={form.payment_date} onChange={(v) => setForm({ ...form, payment_date: v })} />
      <Field label="Référence (facultative)" value={form.reference} onChange={(v) => setForm({ ...form, reference: v })} />
      <div className="pt-5"><Button size="sm" disabled={!form.run_id || !method || !form.payment_date || create.isPending}
        onClick={() => create.mutate({ ...form, profile_id: method === "bank_transfer" ? form.profile_id : null, reference: form.reference || null })}>Préparer le lot</Button></div>
      {method && <p className="text-[11px] text-muted-foreground sm:col-span-3 lg:col-span-6">Lot « {paymentMethodLabel(method)} » : seuls les salariés réglés par ce mode y entrent{method === "bank_transfer" ? " ; le fichier de la banque se télécharge après approbation." : " ; les règlements se saisissent dès l’approbation, sans fichier."}</p>}
      {isBank && !profiles.length && <p className="text-[11px] text-muted-foreground sm:col-span-3 lg:col-span-6">Pour un fichier de virement, décrivez d’abord le format de votre banque (onglet « Formats de fichier bancaire »).</p>}
    </div>}
    {batches.isError && <p role="alert" className="text-xs text-destructive">Chargement impossible{hrErrorMessage(batches.error) ? ` : ${hrErrorMessage(batches.error)}` : "."}</p>}
    {(batches.data ?? []).map((b) => <BatchCard key={b.id} batch={b} canPrepare={canPrepare} canApprove={canApprove} />)}
    {!batches.isLoading && !(batches.data ?? []).length && <p className="text-xs text-muted-foreground">Aucun lot de paiement.</p>}
  </section>;
}

function BatchCard({ batch: b, canPrepare, canApprove }: { batch: PaymentBatch; canPrepare: boolean; canApprove: boolean }) {
  const approve = useApprovePaymentBatch();
  const cancel = useCancelPaymentBatch();
  const file = usePaymentFile();
  const results = useRecordPaymentResults();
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
      <div><strong className="font-mono">{b.batch_number}</strong> · paie {b.period} · {b.bank_account_name} · {paymentMethodLabel(b.payment_method)}{b.profile_label ? ` · ${b.profile_label}` : ""} · paiement le {dateFr(b.payment_date)}
        <div className="text-muted-foreground">{b.line_count} ligne(s) · {money(b.total_amount, b.currency)}{b.file_sha256 ? ` · fichier ${b.file_name} (SHA-256 ${b.file_sha256.slice(0, 12)}…)` : ""}{b.cancelled_reason ? ` · annulé : ${b.cancelled_reason}` : ""}</div></div>
      <Badge variant={STATUS[b.status][1]}>{STATUS[b.status][0]}</Badge>
    </div>
    <div className="flex flex-wrap gap-2">
      {canApprove && b.status === "draft" && <Button size="sm" className="h-7 text-xs" disabled={approve.isPending} onClick={() => approve.mutate(b.id)}>Approuver le lot</Button>}
      {canPrepare && transfer && (b.status === "approved" || b.status === "sent" || b.status === "closed") &&
        <Button size="sm" variant="outline" className="h-7 text-xs" disabled={file.isPending} onClick={() => file.mutate(b.id)}>
          {b.file_sha256 ? "Rééditer le fichier" : "Générer et télécharger le fichier"}</Button>}
      {canPrepare && (b.status === "draft" || b.status === "approved") && <>
        <Input aria-label={`Motif d’annulation ${b.batch_number}`} placeholder="Motif d’annulation" className="h-7 w-44 text-xs max-w-full" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate({ id: b.id, reason })}>Annuler le lot</Button></>}
    </div>
    <Table aria-label="Lignes du lot de paiement" mobileColumns={[{ label: "N°" }, { label: "Salarié", kind: "primary" }, { label: "Compte" }, { label: "Montant" }, { label: "État", wide: true }, { label: transfer ? "Retour de la banque" : "Règlement", kind: "actions" }]} className="w-full text-left md:min-w-[40rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-1">N°</TableHead><TableHead className="h-auto p-1">Salarié</TableHead><TableHead className="h-auto p-1">Compte</TableHead><TableHead className="h-auto p-1 text-right">Montant</TableHead><TableHead className="h-auto p-1">État</TableHead>{settle && <TableHead className="h-auto p-1">{transfer ? "Retour de la banque" : "Règlement"}</TableHead>}</TableRow></TableHeader>
      <TableBody>{b.lines.map((l) => <TableRow key={l.id} className="border-b border-border/60">
        <TableCell className="p-1">{l.line_number}</TableCell><TableCell className="p-1">{l.matricule} · {l.beneficiary_name}</TableCell><TableCell className="p-1 font-mono">{l.bank_account}</TableCell>
        <TableCell className="p-1 text-right">{money(l.amount, b.currency)}</TableCell>
        <TableCell className="p-1"><Badge variant={STATUS[l.status][1]}>{STATUS[l.status][0]}</Badge>{l.rejection_reason ? <div className="text-muted-foreground">{l.rejection_reason}</div> : null}</TableCell>
        {settle && <TableCell className="p-1">{l.status === "pending" && <span className="flex gap-1">
          <select aria-label={`Retour ligne ${l.line_number}`} className="h-7 rounded-md border border-input bg-background px-1 text-xs" value={decisions[l.id]?.status ?? ""}
            onChange={(e) => setDecisions((d) => ({ ...d, [l.id]: { status: e.target.value as "paid" | "rejected" | "", reason: d[l.id]?.reason ?? "" } }))}>
            <option value="">—</option><option value="paid">Payé</option><option value="rejected">Rejeté</option></select>
          {decisions[l.id]?.status === "rejected" && <Input aria-label={`Motif du rejet ligne ${l.line_number}`} placeholder="Motif du rejet" className="h-7 w-36 text-xs max-w-full"
            value={decisions[l.id]?.reason ?? ""} onChange={(e) => setDecisions((d) => ({ ...d, [l.id]: { status: "rejected", reason: e.target.value } }))} />}
        </span>}</TableCell>}
      </TableRow>)}</TableBody></Table>
    {settle && pending.length > 0 && <div className="flex flex-wrap items-end gap-2">
      <Field label={transfer ? "Date du retour bancaire" : "Date du règlement"} type="date" value={resultDate} onChange={setResultDate} />
      <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setDecisions(Object.fromEntries(pending.map((l) => [l.id, { status: "paid" as const, reason: "" }])))}>Tout marquer payé</Button>
      <Button size="sm" className="h-8 text-xs" disabled={!valid || results.isPending}
        onClick={() => results.mutate({ id: b.id, result_date: resultDate, results: chosen.map(([id, d]) => ({ line_id: id, status: d.status as "paid" | "rejected", reason: d.reason || undefined })) },
          { onSuccess: () => setDecisions({}) })}>{transfer ? "Enregistrer les retours" : "Enregistrer les règlements"}</Button>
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
    <p className="text-[11px] text-muted-foreground">Aucun format bancaire n’est présumé : décrivez le gabarit fourni par votre banque (ordre des colonnes, séparateur, encodage, dates, montants), puis vérifiez le premier fichier avec elle.</p>
    {canManage && <div className="space-y-3 rounded-md border border-border bg-card p-3">
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Field label="Code du format" value={form.code} onChange={(v) => setForm({ ...form, code: v.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} />
        <Field label="Libellé du format" value={form.label} onChange={(v) => setForm({ ...form, label: v })} />
        <Field label="Banque" value={form.bank_name ?? ""} onChange={(v) => setForm({ ...form, bank_name: v || null })} />
        <Field label="Version du gabarit" value={form.format_version ?? ""} onChange={(v) => setForm({ ...form, format_version: v || null })} />
        <Select label="Séparateur" value={form.separator} onChange={(v) => setForm({ ...form, separator: (v || ";") as BankFileProfile["separator"] })}
          options={[[";", "Point-virgule"], [",", "Virgule"], ["|", "Barre verticale"], ["TAB", "Tabulation"]]} />
        <Select label="Encodage" value={form.encoding} onChange={(v) => setForm({ ...form, encoding: (v || "UTF-8") as BankFileProfile["encoding"] })}
          options={[["UTF-8", "UTF-8"], ["ISO-8859-1", "ISO-8859-1 (Latin-1)"], ["WINDOWS-1252", "Windows-1252"]]} />
        <Select label="Format de date" value={form.date_format} onChange={(v) => setForm({ ...form, date_format: (v || "DD/MM/YYYY") as BankFileProfile["date_format"] })}
          options={[["DD/MM/YYYY", "JJ/MM/AAAA"], ["YYYY-MM-DD", "AAAA-MM-JJ"], ["DDMMYYYY", "JJMMAAAA"], ["YYYYMMDD", "AAAAMMJJ"]]} />
        <Select label="Séparateur décimal" value={form.decimal_separator} onChange={(v) => setForm({ ...form, decimal_separator: (v || ",") as BankFileProfile["decimal_separator"] })}
          options={[[",", "Virgule"], [".", "Point"]]} />
        <Field label="Décimales du montant" type="number" value={String(form.amount_decimals)} onChange={(v) => setForm({ ...form, amount_decimals: Math.min(3, Math.max(0, Number(v) || 0)) })} />
        <label className="flex items-center gap-2 pt-5 text-xs min-h-11"><input type="checkbox" checked={form.header_row} onChange={(e) => setForm({ ...form, header_row: e.target.checked })} />Ligne d’en-tête</label>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between flex-wrap"><h4 className="text-xs font-medium">Colonnes, dans l’ordre du fichier</h4>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForm({ ...form, columns: [...form.columns, { header: "", field: "matricule" }] })}>Ajouter une colonne</Button></div>
        {form.columns.map((c, i) => <div key={i} className="grid max-w-3xl grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
          <Field label={`En-tête ${i + 1}`} value={c.header} onChange={(v) => setColumn(i, { header: v })} />
          <Select label="Contenu" value={c.field ?? "__value"} onChange={(v) => setColumn(i, v === "__value" ? { field: undefined, value: c.value ?? "" } : { field: v || "matricule", value: undefined })}
            options={[...FILE_FIELDS, ["__value", "Valeur fixe"]]} />
          {c.field === undefined ? <Field label="Valeur fixe" value={c.value ?? ""} onChange={(v) => setColumn(i, { value: v })} /> : <span />}
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setForm({ ...form, columns: form.columns.filter((_, j) => j !== i) })}>Retirer</Button>
        </div>)}
      </div>
      <div className="flex gap-2 flex-wrap"><Button size="sm" disabled={!form.code || !form.label.trim() || save.isPending} onClick={() => save.mutate(form, { onSuccess: () => setForm(empty) })}>{form.id ? "Enregistrer le format" : "Ajouter le format"}</Button>
        {form.id && <Button size="sm" variant="outline" onClick={() => setForm(empty)}>Annuler</Button>}</div>
    </div>}
    <div className="overflow-x-auto rounded-md border border-border bg-card"><Table aria-label="Formats de fichier bancaire" mobileColumns={[{ label: "Format", kind: "primary" }, { label: "Banque" }, { label: "Paramètres", wide: true }, { label: "Colonnes", wide: true }, { label: "Action", kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]">
      <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">Format</TableHead><TableHead className="h-auto p-2">Banque</TableHead><TableHead className="h-auto p-2">Paramètres</TableHead><TableHead className="h-auto p-2">Colonnes</TableHead>{canManage && <TableHead className="h-auto p-2">Action</TableHead>}</TableRow></TableHeader>
      <TableBody>{profiles.map((p) => <TableRow key={p.id} className="border-b border-border/60">
        <TableCell className="p-2"><strong>{p.code}</strong><div>{p.label}</div></TableCell><TableCell className="p-2">{p.bank_name ?? "—"}{p.format_version ? ` · v${p.format_version}` : ""}</TableCell>
        <TableCell className="p-2">{p.separator === "TAB" ? "Tabulation" : `« ${p.separator} »`} · {p.encoding} · {p.date_format} · décimale « {p.decimal_separator} » × {p.amount_decimals}</TableCell>
        <TableCell className="p-2">{p.columns.map((c) => c.header).join(" | ")}</TableCell>
        {canManage && <TableCell className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForm({ ...p })}>Modifier</Button></TableCell>}
      </TableRow>)}
        {!profiles.length && <TableRow><TableCell colSpan={canManage ? 5 : 4} className="p-4 text-center text-muted-foreground">Aucun format défini.</TableCell></TableRow>}</TableBody>
    </Table></div>
  </section>;
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  const designFieldId = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{label}</Label><Input id={`${designFieldId}-0`} aria-label={label} type={type} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" /></div>;
}

function Select({ label, value, onChange, options, empty = "Choisir…" }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; empty?: string }) {
  const designFieldId1 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId1}-1`} className="text-xs">{label}</Label><select id={`${designFieldId1}-1`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"><option value="">{empty}</option>
    {options.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>;
}
