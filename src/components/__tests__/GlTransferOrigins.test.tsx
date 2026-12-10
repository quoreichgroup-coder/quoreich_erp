import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { GlTransferOrigins } from "@/components/GlTransferOrigins";
const mocks=vi.hoisted(()=>({data:[{id:"origin",piece_number:"ATT-BQ-1",entry_date:"2026-11-29",source:"treasury",status:"consolidated",description:"Virement original",reversal_entry_id:null,
  lines:[{account_code:"521",account_name:"Banque",debit:100.25,credit:0},{account_code:"571",account_name:"Caisse",debit:0,credit:100.25}]}],error:null as unknown,refetch:vi.fn()}));
vi.mock("@/hooks/use-gl-transfer",()=>({useGlTransferOrigins:()=>mocks}));
describe("Exploration d'un regroupement",()=>{
 it("ouvre les lignes d'origine avec leurs centimes",async()=>{
  render(<GlTransferOrigins entryId="group"/>);
  fireEvent.click(screen.getByRole("button",{name:/ATT-BQ-1/}));
  expect(await screen.findByText("Virement original")).toBeVisible();
  expect(screen.getAllByText(/100,25/).length).toBeGreaterThan(0);
 });
 it("permet la reprise d'une lecture échouée",()=>{
  mocks.error={message:"Lecture indisponible"}; render(<GlTransferOrigins entryId="group"/>);
  fireEvent.click(screen.getByRole("button",{name:"Réessayer"}));
  expect(mocks.refetch).toHaveBeenCalled(); mocks.error=null;
 });
});
