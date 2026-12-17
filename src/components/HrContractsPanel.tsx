import {useState} from "react";
import type {Employee} from "@/hooks/use-hr-data";
import {useMyAccess} from "@/hooks/use-my-access";
import {useHrContracts,useRecordHrContract,type HrContract} from "@/hooks/use-hr-contracts";
import {useAttachments,openAttachment} from "@/hooks/use-attachments";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {ExportButtons} from "@/components/ExportButtons";
import {dateFr} from "@/lib/document-pdf";
import { tr } from "@/i18n";
const statuses:Record<string,string>={get open() { return tr("hr:hr_contracts_panel.sans_echeance"); },get future() { return tr("hr:hr_contracts_panel.a_venir"); },get due() { return tr("hr:hr_contracts_panel.a_surveiller"); },get expired() { return tr("hr:hr_contracts_panel.echu"); },get superseded() { return tr("hr:hr_contracts_panel.remplace"); }};
export function HrContractsPanel({employees,canExport=false}:{employees:Employee[];canExport?:boolean}){
 const {data:access}=useMyAccess();const canManage=(access?.permissions??[]).includes("hr.manage_employees");
 const [employeeId,setEmployee]=useState("");const list=useHrContracts(employeeId||undefined);
 const docs=useAttachments("employee",employeeId||null);const save=useRecordHrContract();
 const [form,setForm]=useState({starts_on:"",ends_on:"",attachment_id:"",reason:"",revises_id:""});
 const select=(id:string)=>{setEmployee(id);setForm({starts_on:employees.find(e=>e.id===id)?.hire_date??"",ends_on:"",attachment_id:"",reason:"",revises_id:""});};
 const revise=(c:HrContract)=>{setEmployee(c.employee_id);setForm({starts_on:c.starts_on,ends_on:c.ends_on??"",attachment_id:c.attachment_id??"",reason:"",revises_id:c.id});};
 const rows=(list.data??[]).map(c=>({reference:c.contract_number,salarie:c.matricule,type:c.contract_type,debut:c.starts_on,fin:c.ends_on??"",rappel:c.reminder_on??"",etat:statuses[c.deadline_status]??c.deadline_status,motif:c.reason}));
 return <section className="space-y-3">
  <p className="text-xs text-muted-foreground">{tr("hr:hr_contracts_panel.registre_documentaire_les_dates_du_contr")}</p>
  <div className="space-y-1"><Label htmlFor="contract-employee">{tr("hr:hr_contracts_panel.salarie_du_contrat")}</Label><select id="contract-employee" value={employeeId} onChange={e=>select(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm"><option value="">{tr("hr:hr_contracts_panel.tous_les_salaries")}</option>{employees.map(e=><option key={e.id} value={e.id}>{e.matricule} · {e.first_name} {e.last_name}</option>)}</select></div>
  <ExportButtons label={tr("hr:hr_contracts_panel.contrats")} rows={rows} columns={[{key:"reference",header:tr("hr:hr_contracts_panel.reference")},{key:"salarie",header:tr("hr:hr_contracts_panel.matricule")},{key:"type",header:tr("hr:hr_contracts_panel.type")},{key:"debut",header:tr("hr:hr_contracts_panel.debut")},{key:"fin",header:tr("hr:hr_contracts_panel.echeance")},{key:"rappel",header:tr("hr:hr_contracts_panel.rappel")},{key:"etat",header:tr("hr:hr_contracts_panel.etat")},{key:"motif",header:tr("hr:hr_contracts_panel.motif")}]} filename="registre-contrats" sheetName="Contrats" disabled={!canExport||list.isError||list.isLoading}/>
  {canManage&&employeeId&&<div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
    <p className="sm:col-span-2 text-sm font-medium">{form.revises_id?tr("hr:hr_contracts_panel.revision_du_contrat_selectionne"):tr("hr:hr_contracts_panel.nouveau_contrat_documentaire_reference_a")}</p>
    <div><Label htmlFor="contract-start">{tr("hr:hr_contracts_panel.debut_du_contrat")}</Label><Input id="contract-start" type="date" value={form.starts_on} onChange={e=>setForm({...form,starts_on:e.target.value})}/></div>
    <div><Label htmlFor="contract-end">{tr("hr:hr_contracts_panel.echeance_du_contrat_facultative")}</Label><Input id="contract-end" type="date" value={form.ends_on} onChange={e=>setForm({...form,ends_on:e.target.value})}/></div>
    <div><Label htmlFor="contract-doc">{tr("hr:hr_contracts_panel.justificatif_du_dossier")}</Label><select id="contract-doc" value={form.attachment_id} onChange={e=>setForm({...form,attachment_id:e.target.value})} className="h-9 w-full rounded-md border bg-background px-2 text-sm"><option value="">{tr("hr:hr_contracts_panel.aucune_piece_selectionnee")}</option>{(docs.data??[]).filter(d=>!d.deleted_at).map(d=><option key={d.id} value={d.id}>{d.file_name}</option>)}</select><p className="text-xs text-muted-foreground">{tr("hr:hr_contracts_panel.ajoutez_les_documents_dans_les_pieces")}</p></div>
    <div><Label htmlFor="contract-reason">{tr("hr:hr_contracts_panel.motif_commentaire")}</Label><Input id="contract-reason" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></div>
    <Button disabled={save.isPending||!form.starts_on||!!(form.ends_on&&form.ends_on<form.starts_on)||!!(form.revises_id&&form.reason.trim().length<3)} onClick={()=>save.mutate({...form,employee_id:employeeId,ends_on:form.ends_on||null,attachment_id:form.attachment_id||null,revises_id:form.revises_id||undefined},{onSuccess:()=>select(employeeId)})}>{tr("hr:hr_contracts_panel.enregistrer_le_contrat")}</Button>
    {form.revises_id&&<Button variant="outline" onClick={()=>select(employeeId)}>{tr("hr:hr_contracts_panel.quitter_la_revision")}</Button>}
    {save.isError&&<p role="alert" className="text-xs text-destructive">{save.error.message}</p>}
  </div>}
  {list.isError&&<div role="alert">{tr("hr:hr_contracts_panel.lecture_des_contrats_impossible")}{" "}<Button variant="outline" onClick={()=>void list.refetch()}>{tr("hr:hr_contracts_panel.reessayer")}</Button></div>}
  {list.isLoading&&<p>{tr("hr:hr_contracts_panel.chargement_des_contrats")}</p>}
  {!list.isLoading&&!list.isError&&!list.data?.length&&<p>{tr("hr:hr_contracts_panel.aucun_contrat_documentaire_enregistre")}</p>}
  {(list.data??[]).map(c=><article key={c.id} className="space-y-1 rounded-md border p-3 text-xs">
   <h3 className="font-semibold">{c.contract_number} · {c.matricule} · {c.first_name} {c.last_name}</h3>
   <p>{c.contract_type} · {dateFr(c.starts_on)} → {c.ends_on?dateFr(c.ends_on):tr("hr:hr_contracts_panel.sans_echeance")} · {statuses[c.deadline_status]??c.deadline_status}</p>
   {c.reminder_on&&<p>{tr("hr:hr_contracts_panel.rappel_2")}{" "}{dateFr(c.reminder_on)}</p>}{c.revises_id&&<p>{tr("hr:hr_contracts_panel.revision_de")}{" "}{c.revises_id}</p>}{c.reason&&<p>{c.reason}</p>}
   {c.attachment_id&&<p>{tr("hr:hr_contracts_panel.justificatif_lie")}{" "}{c.attachment_id}{docs.data?.find(d=>d.id===c.attachment_id)&&<Button variant="link" size="sm" onClick={()=>{const d=docs.data?.find(d=>d.id===c.attachment_id);if(d)void openAttachment(d);}}>{tr("hr:hr_contracts_panel.ouvrir")}</Button>}</p>}
   {canManage&&c.is_current&&<Button variant="outline" size="sm" onClick={()=>revise(c)}>{tr("hr:hr_contracts_panel.reviser_ce_contrat")}</Button>}
  </article>)}
 </section>;
}
