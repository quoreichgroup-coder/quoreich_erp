import {useState} from "react";
import {useMyAccess} from "@/hooks/use-my-access";
import {useHrContractSettings,useSaveHrContractSettings} from "@/hooks/use-hr-contracts";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
export function HrContractSettingsCard(){
 const current=useHrContractSettings();const save=useSaveHrContractSettings();const {data:access}=useMyAccess();
 const [edited,setEdited]=useState<string|null>(null);const value=edited??String(current.data?.reminder_days??"");
 const valid=value===""||(Number.isInteger(Number(value))&&Number(value)>=0&&Number(value)<=3660);
 return <section className="space-y-3 rounded-md border p-4"><h2 className="text-sm font-semibold">Rappels des contrats</h2>
 <p className="text-xs text-muted-foreground">Délai avant échéance pour signaler les contrats à surveiller dans le registre. Vide : aucun rappel anticipé ; les contrats échus restent visibles. Aucun envoi automatique.</p>
 <Label htmlFor="contract-reminder">Rappel avant échéance (jours)</Label><Input id="contract-reminder" type="number" min="0" step="1" value={value} disabled={!(access?.permissions??[]).includes("hr.payroll_settings")} onChange={e=>setEdited(e.target.value)}/>
 <Button disabled={current.isLoading||current.isError||save.isPending||!valid||!(access?.permissions??[]).includes("hr.payroll_settings")} onClick={()=>save.mutate(value===""?null:Number(value),{onSuccess:()=>setEdited(null)})}>Enregistrer le rappel</Button>
 {current.isError&&<p role="alert">Lecture du paramétrage impossible.</p>}{save.isError&&<p role="alert">{save.error.message}</p>}
 </section>;
}
