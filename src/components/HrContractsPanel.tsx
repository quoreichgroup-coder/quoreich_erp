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
const statuses:Record<string,string>={open:"Sans échéance",future:"À venir",due:"À surveiller",expired:"Échu",superseded:"Remplacé"};
export function HrContractsPanel({employees,canExport=false}:{employees:Employee[];canExport?:boolean}){
 const {data:access}=useMyAccess();const canManage=(access?.permissions??[]).includes("hr.manage_employees");
 const [employeeId,setEmployee]=useState("");const list=useHrContracts(employeeId||undefined);
 const docs=useAttachments("employee",employeeId||null);const save=useRecordHrContract();
 const [form,setForm]=useState({starts_on:"",ends_on:"",attachment_id:"",reason:"",revises_id:""});
 const select=(id:string)=>{setEmployee(id);setForm({starts_on:employees.find(e=>e.id===id)?.hire_date??"",ends_on:"",attachment_id:"",reason:"",revises_id:""});};
 const revise=(c:HrContract)=>{setEmployee(c.employee_id);setForm({starts_on:c.starts_on,ends_on:c.ends_on??"",attachment_id:c.attachment_id??"",reason:"",revises_id:c.id});};
 const rows=(list.data??[]).map(c=>({reference:c.contract_number,salarie:c.matricule,type:c.contract_type,debut:c.starts_on,fin:c.ends_on??"",rappel:c.reminder_on??"",etat:statuses[c.deadline_status]??c.deadline_status,motif:c.reason}));
 return <section className="space-y-3">
  <p className="text-xs text-muted-foreground">Registre documentaire : les dates du contrat ne changent ni la sortie effective ni le calcul de paie. Le type est repris de l’état RH approuvé à la date de début.</p>
  <div className="space-y-1"><Label htmlFor="contract-employee">Salarié du contrat</Label><select id="contract-employee" value={employeeId} onChange={e=>select(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm"><option value="">Tous les salariés</option>{employees.map(e=><option key={e.id} value={e.id}>{e.matricule} · {e.first_name} {e.last_name}</option>)}</select></div>
  <ExportButtons label="Contrats" rows={rows} columns={[{key:"reference",header:"Référence"},{key:"salarie",header:"Matricule"},{key:"type",header:"Type"},{key:"debut",header:"Début"},{key:"fin",header:"Échéance"},{key:"rappel",header:"Rappel"},{key:"etat",header:"État"},{key:"motif",header:"Motif"}]} filename="registre-contrats" sheetName="Contrats" disabled={!canExport||list.isError||list.isLoading}/>
  {canManage&&employeeId&&<div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
    <p className="sm:col-span-2 text-sm font-medium">{form.revises_id?"Révision du contrat sélectionné":"Nouveau contrat documentaire — référence automatique"}</p>
    <div><Label htmlFor="contract-start">Début du contrat</Label><Input id="contract-start" type="date" value={form.starts_on} onChange={e=>setForm({...form,starts_on:e.target.value})}/></div>
    <div><Label htmlFor="contract-end">Échéance du contrat (facultative)</Label><Input id="contract-end" type="date" value={form.ends_on} onChange={e=>setForm({...form,ends_on:e.target.value})}/></div>
    <div><Label htmlFor="contract-doc">Justificatif du dossier</Label><select id="contract-doc" value={form.attachment_id} onChange={e=>setForm({...form,attachment_id:e.target.value})} className="h-9 w-full rounded-md border bg-background px-2 text-sm"><option value="">Aucune pièce sélectionnée</option>{(docs.data??[]).filter(d=>!d.deleted_at).map(d=><option key={d.id} value={d.id}>{d.file_name}</option>)}</select><p className="text-xs text-muted-foreground">Ajoutez les documents dans les pièces jointes du dossier salarié.</p></div>
    <div><Label htmlFor="contract-reason">Motif / commentaire</Label><Input id="contract-reason" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})}/></div>
    <Button disabled={save.isPending||!form.starts_on||!!(form.ends_on&&form.ends_on<form.starts_on)||!!(form.revises_id&&form.reason.trim().length<3)} onClick={()=>save.mutate({...form,employee_id:employeeId,ends_on:form.ends_on||null,attachment_id:form.attachment_id||null,revises_id:form.revises_id||undefined},{onSuccess:()=>select(employeeId)})}>Enregistrer le contrat</Button>
    {form.revises_id&&<Button variant="outline" onClick={()=>select(employeeId)}>Quitter la révision</Button>}
    {save.isError&&<p role="alert" className="text-xs text-destructive">{save.error.message}</p>}
  </div>}
  {list.isError&&<div role="alert">Lecture des contrats impossible. <Button variant="outline" onClick={()=>void list.refetch()}>Réessayer</Button></div>}
  {list.isLoading&&<p>Chargement des contrats…</p>}
  {!list.isLoading&&!list.isError&&!list.data?.length&&<p>Aucun contrat documentaire enregistré.</p>}
  {(list.data??[]).map(c=><article key={c.id} className="space-y-1 rounded-md border p-3 text-xs">
   <h3 className="font-semibold">{c.contract_number} · {c.matricule} · {c.first_name} {c.last_name}</h3>
   <p>{c.contract_type} · {dateFr(c.starts_on)} → {c.ends_on?dateFr(c.ends_on):"Sans échéance"} · {statuses[c.deadline_status]??c.deadline_status}</p>
   {c.reminder_on&&<p>Rappel : {dateFr(c.reminder_on)}</p>}{c.revises_id&&<p>Révision de {c.revises_id}</p>}{c.reason&&<p>{c.reason}</p>}
   {c.attachment_id&&<p>Justificatif lié : {c.attachment_id}{docs.data?.find(d=>d.id===c.attachment_id)&&<Button variant="link" size="sm" onClick={()=>{const d=docs.data?.find(d=>d.id===c.attachment_id);if(d)void openAttachment(d);}}>Ouvrir</Button>}</p>}
   {canManage&&c.is_current&&<Button variant="outline" size="sm" onClick={()=>revise(c)}>Réviser ce contrat</Button>}
  </article>)}
 </section>;
}
