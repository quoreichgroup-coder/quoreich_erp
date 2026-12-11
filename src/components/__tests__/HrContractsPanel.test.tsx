import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
const state=vi.hoisted(()=>({record:vi.fn(),save:vi.fn(),permissions:["hr.manage_employees","hr.payroll_settings"],rows:[] as unknown[],days:null as number|null}));
vi.mock("@/hooks/use-my-access",()=>({useMyAccess:()=>({data:{permissions:state.permissions}})}));
vi.mock("@/hooks/use-attachments",()=>({useAttachments:()=>({data:[]}),openAttachment:vi.fn()}));
vi.mock("@/components/ExportButtons",()=>({ExportButtons:()=>null}));
vi.mock("@/hooks/use-hr-contracts",()=>({
 useHrContracts:()=>({data:state.rows,isError:false,isLoading:false}),
 useRecordHrContract:()=>({mutate:state.record,isPending:false}),
 useHrContractSettings:()=>({data:{reminder_days:state.days},isError:false,isLoading:false}),
 useSaveHrContractSettings:()=>({mutate:state.save,isPending:false}),
}));
import {HrContractsPanel} from "@/components/HrContractsPanel";
import {HrContractSettingsCard} from "@/components/HrContractSettingsCard";
afterEach(cleanup);
beforeEach(()=>{state.rows=[];state.record.mockClear();state.save.mockClear();state.days=null;state.permissions=["hr.manage_employees","hr.payroll_settings"];});
const employees=[{id:"e1",matricule:"M1",first_name:"Awa",last_name:"Test",hire_date:"2039-01-01"}] as never;
describe("documentary contracts",()=>{
 it("inherits the starting date and sends dates and evidence without overriding the approved type",()=>{
  render(<HrContractsPanel employees={employees}/>);
  fireEvent.change(screen.getByLabelText("Salarié du contrat"),{target:{value:"e1"}});
  expect(screen.getByLabelText("Début du contrat")).toHaveValue("2039-01-01");
  fireEvent.change(screen.getByLabelText("Échéance du contrat (facultative)"),{target:{value:"2040-12-31"}});
  fireEvent.click(screen.getByRole("button",{name:"Enregistrer le contrat"}));
  expect(state.record).toHaveBeenCalledWith(expect.objectContaining({employee_id:"e1",starts_on:"2039-01-01",ends_on:"2040-12-31",attachment_id:null}),expect.anything());
  expect(state.record.mock.calls[0][0]).not.toHaveProperty("contract_type");
 });
 it("requires a reason to revise the existing contract",()=>{
  state.rows=[{id:"c1",employee_id:"e1",contract_number:"CTR-1",starts_on:"2040-01-01",ends_on:"2040-12-31",is_current:true,deadline_status:"due"}];
  render(<HrContractsPanel employees={employees}/>);
  fireEvent.click(screen.getByRole("button",{name:"Réviser ce contrat"}));
  expect(screen.getByRole("button",{name:"Enregistrer le contrat"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Motif / commentaire"),{target:{value:"Avenant signé"}});
  fireEvent.click(screen.getByRole("button",{name:"Enregistrer le contrat"}));
  expect(state.record).toHaveBeenCalledWith(expect.objectContaining({revises_id:"c1",reason:"Avenant signé"}),expect.anything());
 });
 it("shows consultation only without management permission",()=>{
  state.permissions=[];
  render(<HrContractsPanel employees={employees}/>);
  fireEvent.change(screen.getByLabelText("Salarié du contrat"),{target:{value:"e1"}});
  expect(screen.queryByRole("button",{name:"Enregistrer le contrat"})).toBeNull();
 });
 it("keeps reminders unset unless configured, and can clear a configured delay",()=>{
  state.days=45;
  render(<HrContractSettingsCard/>);
  fireEvent.change(screen.getByLabelText("Rappel avant échéance (jours)"),{target:{value:""}});
  fireEvent.click(screen.getByRole("button",{name:"Enregistrer le rappel"}));
  expect(state.save).toHaveBeenCalledWith(null,expect.anything());
 });
});
