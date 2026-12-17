import {useState} from "react";
import {useMyAccess} from "@/hooks/use-my-access";
import {useHrContractSettings,useSaveHrContractSettings} from "@/hooks/use-hr-contracts";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import { tr } from "@/i18n";
export function HrContractSettingsCard(){
 const current=useHrContractSettings();const save=useSaveHrContractSettings();const {data:access}=useMyAccess();
 const [edited,setEdited]=useState<string|null>(null);const value=edited??String(current.data?.reminder_days??"");
 const valid=value===""||(Number.isInteger(Number(value))&&Number(value)>=0&&Number(value)<=3660);
 return <section className="space-y-3 rounded-md border p-4"><h2 className="text-sm font-semibold">{tr("hr:hr_contract_settings_card.rappels_des_contrats")}</h2>
 <p className="text-xs text-muted-foreground">{tr("hr:hr_contract_settings_card.delai_avant_echeance_pour_signaler_les")}</p>
 <Label htmlFor="contract-reminder">{tr("hr:hr_contract_settings_card.rappel_avant_echeance_jours")}</Label><Input id="contract-reminder" type="number" min="0" step="1" value={value} disabled={!(access?.permissions??[]).includes("hr.payroll_settings")} onChange={e=>setEdited(e.target.value)}/>
 <Button disabled={current.isLoading||current.isError||save.isPending||!valid||!(access?.permissions??[]).includes("hr.payroll_settings")} onClick={()=>save.mutate(value===""?null:Number(value),{onSuccess:()=>setEdited(null)})}>{tr("hr:hr_contract_settings_card.enregistrer_le_rappel")}</Button>
 {current.isError&&<p role="alert">{tr("hr:hr_contract_settings_card.lecture_du_parametrage_impossible")}</p>}{save.isError&&<p role="alert">{save.error.message}</p>}
 </section>;
}
