import {useQuery,useMutation,useQueryClient} from "@tanstack/react-query";
import {useAuth} from "@/contexts/AuthContext";
import {useTenantId} from "@/hooks/use-tenant";
import {useMyAccess} from "@/hooks/use-my-access";
import {supabase} from "@/integrations/supabase/client";
import {apiGet,apiPost,apiPut,isApiEnabled} from "@/api/client";
export type HrContract={id:string;employee_id:string;contract_number:string;contract_type:string;starts_on:string;ends_on:string|null;revises_id:string|null;attachment_id:string|null;reason:string;is_current:boolean;deadline_status:string;reminder_on:string|null;recorded_at:string;matricule:string;first_name:string;last_name:string};
async function rpc<T>(name:string,args:Record<string,unknown>={}):Promise<T>{
 const {data,error}=await (supabase as any).rpc(name,args); if(error)throw error;return data as T;
}
export function useHrContracts(employeeId?:string){
 const {user}=useAuth();const {data:tenant}=useTenantId();const {data:access}=useMyAccess();const source=isApiEnabled()?"api":"supabase";
 return useQuery({queryKey:["hr-contracts",tenant,source,user?.id,employeeId??null],retry:false,
 enabled:!!user?.id&&!!tenant&&(access?.permissions??[]).includes("hr.view_sensitive")&&(access?.permissions??[]).includes("hr.view_employees"),
 queryFn:()=>isApiEnabled()?apiGet<HrContract[]>("/api/v1/hr/contracts"+(employeeId?"?employeeId="+encodeURIComponent(employeeId):"")):rpc<HrContract[]>("list_hr_employee_contracts",{_employee:employeeId??null})});
}
export function useHrContractSettings(){
 const {user}=useAuth();const {data:tenant}=useTenantId();const {data:access}=useMyAccess();
 return useQuery({queryKey:["hr-contract-settings",tenant,user?.id,isApiEnabled()],retry:false,enabled:!!tenant&&!!user?.id&&(access?.permissions??[]).includes("hr.view_employees"),
 queryFn:()=>isApiEnabled()?apiGet<{reminder_days:number|null}>("/api/v1/hr/contracts/settings"):rpc<{reminder_days:number|null}>("get_hr_contract_settings")});
}
export function useRecordHrContract(){
 const qc=useQueryClient();return useMutation({mutationFn:(input:{employee_id:string;starts_on:string;ends_on:string|null;revises_id?:string;attachment_id:string|null;reason:string})=>
 isApiEnabled()?apiPost("/api/v1/hr/contracts",input):rpc<string>("record_hr_employee_contract",{_input:input}),
 onSuccess:()=>qc.invalidateQueries({queryKey:["hr-contracts"]})});
}
export function useSaveHrContractSettings(){
 const qc=useQueryClient();return useMutation({mutationFn:(days:number|null)=>isApiEnabled()?apiPut("/api/v1/hr/contracts/settings",{reminder_days:days}):rpc("set_hr_contract_reminder_days",{_days:days}),
 onSuccess:async()=>{await qc.invalidateQueries({queryKey:["hr-contract-settings"]});await qc.invalidateQueries({queryKey:["hr-contracts"]});}});
}
