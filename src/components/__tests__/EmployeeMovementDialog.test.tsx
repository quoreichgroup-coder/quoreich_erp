import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { EmployeeMovementDialog } from "@/components/EmployeeMovementDialog";

const spies = vi.hoisted(() => ({ create: vi.fn().mockResolvedValue("new-movement") }));

const movement = {
  id: "m1", tenant_id: "t1", employee_id: "e1", movement_type: "promotion", effective_date: "2041-03-01", reason_code: "merite",
  reason: "Très bons résultats", status: "pending", before_values: { job_title: "comptable", base_salary: 250000 },
  after_values: { job_title: "chef-comptable", base_salary: 300000 }, decision_reason: null,
};

vi.mock("@/hooks/use-hr-data", () => ({
  useEmployeeMovements: () => ({ data: [movement], isLoading: false, isError: false }),
  useHrMovementReferences: () => ({ isLoading: false, isError: false, data: [
    { id: "r1", kind: "movement_type", code: "promotion", label: "Promotion", active: true },
    { id: "r2", kind: "reason_code", code: "merite", label: "Mérite", active: true },
    { id: "r3", kind: "job_title", code: "comptable", label: "Comptable", active: true },
    { id: "r4", kind: "job_title", code: "chef-comptable", label: "Chef comptable", active: true },
    { id: "r5", kind:"movement_type", code:"departure", label:"Départ", active:true, bulk_action_field:"status", bulk_action_options:[{value:"terminated",label:"Sorti"}] },
    { id:"r6",kind:"contract_type",code:"cdi",label:"CDI",active:true },
  ] }),
  useCreateEmployeeMovement: () => ({ mutateAsync: spies.create, isPending: false }),
  useDecideEmployeeMovement: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/Attachments", () => ({ Attachments: ({ docType, docId }: { docType: string; docId: string }) => <p>{`pièces ${docType} ${docId}`}</p> }));

afterEach(cleanup);

describe("EmployeeMovementDialog", () => {
  it("shows the history in French with reference labels, before → after, and the movement's attachments on demand", () => {
    render(<EmployeeMovementDialog employee={{ id: "e1", first_name: "Awa", last_name: "Diallo", currency: "XOF" } as never}
      open onOpenChange={() => {}} canCreate={false} canApprove={false} canViewHistory />);
    expect(screen.getByText("Promotion · effet le 01/03/2041")).toBeInTheDocument();
    expect(screen.getByText("En attente d’approbation")).toBeInTheDocument();
    expect(screen.queryByText("pending")).toBeNull();
    expect(screen.getByText("Mérite : Très bons résultats")).toBeInTheDocument();
    const changes = screen.getByLabelText("Changements du mouvement");
    expect(within(changes).getByText("Comptable → Chef comptable")).toBeInTheDocument();
    expect(within(changes).getByText(/250\s000 → 300\s000/)).toBeInTheDocument();
    expect(screen.queryByText("pièces employee_movement m1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Pièces jointes" }));
    expect(screen.getByText("pièces employee_movement m1")).toBeInTheDocument();
  });
});

describe("EmployeeMovementDialog departure dates", () => {
  function prepare() {
    spies.create.mockClear();
    render(<EmployeeMovementDialog employee={{ id: "e1", first_name: "Awa", last_name: "Diallo", currency: "XOF", end_date: "2041-03-31" } as never}
      open onOpenChange={() => {}} canCreate canApprove={false} canViewHistory={false} />);
    fireEvent.change(screen.getByLabelText("Type de mouvement *"), { target: { value: "promotion" } });
    fireEvent.change(screen.getByLabelText("Motif configuré *"), { target: { value: "merite" } });
    fireEvent.change(screen.getByLabelText("Motif détaillé *"), { target: { value: "Modification justifiée" } });
  }
  it("submits the explicit departure date for approval, then resets it", async () => {
    prepare();
    fireEvent.change(screen.getByLabelText("Nouvelle date de sortie"), { target: { value: "2041-04-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Soumettre pour approbation" }));
    await waitFor(() => expect(spies.create).toHaveBeenCalledWith(expect.objectContaining({employeeId:"e1", after_values: { end_date:"2041-04-30" }})));
    await waitFor(() => expect(screen.getByLabelText("Nouvelle date de sortie")).toHaveValue(""));
  });
  it("clears an existing departure date only after an explicit choice", async () => {
    prepare();
    expect(screen.getByRole("button", { name:"Soumettre pour approbation" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Retirer la date de sortie"));
    fireEvent.click(screen.getByRole("button", { name:"Soumettre pour approbation" }));
    await waitFor(() => expect(spies.create).toHaveBeenCalledWith(expect.objectContaining({after_values:{end_date:null}})));
  });
});

describe("configured individual movement choices",()=>{
 it("uses configured status choices and clears the status when the movement type changes",async()=>{
  spies.create.mockClear();
  render(<EmployeeMovementDialog employee={{id:"e1",first_name:"Awa",last_name:"Test",currency:"XOF"} as never} open onOpenChange={()=>{}} canCreate canApprove={false} canViewHistory={false}/>);
  const status=screen.getByLabelText("Nouveau statut (facultatif)");
  expect(status.tagName).toBe("SELECT");
  expect(status).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Type de mouvement *"),{target:{value:"departure"}});
  expect(status).not.toBeDisabled();
  expect(screen.getByRole("option",{name:"Sorti"})).toHaveValue("terminated");
  fireEvent.change(status,{target:{value:"terminated"}});
  fireEvent.change(screen.getByLabelText("Motif configuré *"),{target:{value:"merite"}});
  fireEvent.change(screen.getByLabelText("Motif détaillé *"),{target:{value:"Départ justifié"}});
  fireEvent.click(screen.getByRole("button",{name:"Soumettre pour approbation"}));
  await waitFor(()=>expect(spies.create).toHaveBeenCalledWith(expect.objectContaining({movement_type:"departure",after_values:{status:"terminated"}})));
  fireEvent.change(screen.getByLabelText("Type de mouvement *"),{target:{value:"departure"}});
  fireEvent.change(status,{target:{value:"terminated"}});
  fireEvent.change(screen.getByLabelText("Type de mouvement *"),{target:{value:"promotion"}});
  expect(status).toHaveValue("");
 });
 it("selects reference codes through readable job and contract labels",()=>{
  render(<EmployeeMovementDialog employee={{id:"e1",first_name:"Awa",last_name:"Test",currency:"XOF"} as never} open onOpenChange={()=>{}} canCreate canApprove={false} canViewHistory={false}/>);
  expect(screen.getByLabelText("Nouveau poste").tagName).toBe("SELECT");
  expect(screen.getByLabelText("Nouveau contrat").tagName).toBe("SELECT");
  expect(screen.getByRole("option",{name:"Chef comptable"})).toHaveValue("chef-comptable");
  expect(screen.getByRole("option",{name:"CDI"})).toHaveValue("cdi");
 });
});
