import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { parsePayrollVariableFile } from "@/lib/payroll-preparation";
import { buildXlsx } from "@/lib/xlsx";
const m = vi.hoisted(() => ({ variables: [] as Record<string, unknown>[], canCreate: true, canApprove: false, error: false, api: false, tenant: "tenant-a", rpc: vi.fn(), get: vi.fn(), post: vi.fn(), create: vi.fn(), decide: vi.fn(), preview: vi.fn(), confirm: vi.fn() }));
const employees = [{ id: "e1", first_name: "Awa", last_name: "Test", matricule: "RH-1", status: "inactive" }];
const components = [{ id: "c1", code: "BONUS", label: "Prime", calculation_method: "fixed" }, { id: "c2", code: "HOURS", label: "Heures", calculation_method: "quantity_rate" }];
vi.mock("@/hooks/use-hr-data", () => ({ useMyHrRoles: () => ({ canCreatePayrollRun: m.canCreate, canApprovePayrollRun: m.canApprove }), usePayrollRunVariables: () => ({ data: m.variables, isError: false }), useEmployees: () => ({ data: [] }), useHrPayrollComponents: () => ({ data: components }), useCreatePayrollRunVariable: () => ({ mutate: m.create }), useDecidePayrollRunVariable: () => ({ mutate: m.decide }) }));
vi.mock("@/hooks/use-payroll-preparation", () => ({ usePayrollPreparation: () => ({ data: { run_id: "r1", period: "2038-05", status: "draft", employees, components, anomalies: [{ code: "pending", message: "1 variable à décider", action: "Approuver ou rejeter les variables." }] }, isError: m.error, refetch: vi.fn() }), usePreviewPayrollVariables: () => ({ mutateAsync: m.preview }), useConfirmPayrollVariables: () => ({ mutateAsync: m.confirm }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: m.tenant }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => m.api, apiGet: m.get, apiPost: m.post }));
import { PayrollVariablesPanel } from "@/components/PayrollVariablesPanel";
beforeEach(() => { m.variables = []; m.canCreate = true; m.canApprove = false; m.error = false; m.api = false; m.tenant = "tenant-a"; vi.resetAllMocks(); m.preview.mockResolvedValue({ valid: 1, invalid: 0, rows: [{ line: 1, source_key: "prep:e1:c1", amount: 25000, value_kind: "amount", errors: [] }] }); m.confirm.mockResolvedValue({ created: 1, existing: 0, invalid: 0, rows: [] }); });
const panel = (status = "draft") => render(<QueryClientProvider client={new QueryClient()}><PayrollVariablesPanel runId="r1" status={status} /></QueryClientProvider>);
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (component = "c1") => { change("Salarié de la variable", "e1"); change("Rubrique variable", component); };
const collective = async () => { fireEvent.click(screen.getByRole("button", { name: "Collectif" })); change("Rubrique collective", "c1"); change("Montant · RH-1", "25000"); change("Motif collectif", "Prime"); fireEvent.click(screen.getByRole("button", { name: "Simuler le lot" })); await screen.findByText("prep:e1:c1"); };
describe("PayrollVariablesPanel", () => {
  it("uses server period eligibility including departures and server numbering", () => { panel(); choose(); expect(screen.getByRole("option", { name: /Awa Test/ })).toBeTruthy(); change("Montant", "25000"); change("Motif", "Prime"); fireEvent.click(screen.getByRole("button", { name: "Soumettre la variable" })); expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ employee_id: "e1", amount: 25000, source_key: "" }), expect.any(Object)); });
  it("labels quantity explicitly for quantity_rate with the existing individual RPC", () => { panel(); choose("c2"); expect(screen.queryByLabelText("Montant")).toBeNull(); change("Quantité", "12.5"); change("Motif", "Heures"); fireEvent.click(screen.getByRole("button", { name: "Soumettre la variable" })); expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ component_id: "c2", amount: 12.5 }), expect.any(Object)); });
  it("simulates then confirms the whole collective lot", async () => { panel(); expect(screen.queryByRole("button", { name: "Confirmer le lot" })).toBeNull(); await collective(); expect(m.confirm).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "Confirmer le lot" })); await waitFor(() => expect(m.confirm).toHaveBeenCalledWith({ runId: "r1", rows: [expect.objectContaining({ employee_id: "e1", amount: 25000, reason: "Prime" })] })); expect(await screen.findByText(/1 créée.*0 existante/)).toBeTruthy(); });
  it("invalidates simulation when the grid changes", async () => { panel(); await collective(); change("Montant · RH-1", "26"); expect(screen.queryByRole("button", { name: "Confirmer le lot" })).toBeNull(); });
  it("shows CSV row errors and prevents confirmation", async () => { m.preview.mockResolvedValue({ valid: 0, invalid: 1, rows: [{ line: 2, errors: ["Référence source en conflit"], source_key: "SRC-1" }] }); panel(); fireEvent.click(screen.getByRole("button", { name: "Import Excel/CSV" })); fireEvent.change(screen.getByLabelText("Fichier de variables"), { target: { files: [new File(["matricule;component_code;amount;reason\nRH-1;BONUS;25;Prime"], "v.csv")] } }); await waitFor(() => expect(screen.getByRole("button", { name: "Simuler le lot" })).not.toBeDisabled()); fireEvent.click(screen.getByRole("button", { name: "Simuler le lot" })); expect(await screen.findByText(/Référence source en conflit/)).toBeTruthy(); expect(screen.getByRole("button", { name: "Confirmer le lot" })).toBeDisabled(); });
  it("exposes anomalies and corrective actions", () => { panel(); expect(screen.getByText("1 variable à décider")).toBeTruthy(); expect(screen.getByText("Approuver ou rejeter les variables.")).toBeTruthy(); });
  it("blocks input on eligibility failure", () => { m.error = true; panel(); choose(); change("Montant", "25"); change("Motif", "Prime"); expect(screen.getByRole("button", { name: "Soumettre la variable" })).toBeDisabled(); expect(screen.getByRole("button", { name: "Réessayer la préparation" })).toBeTruthy(); });
  it("preserves read-only cycles and labels stored quantities", () => { m.canApprove = true; m.variables = [{ id: "v1", employee_id: "e1", component_id: "c2", value_kind: "quantity", amount: 12.5, source_key: "H1", reason: "Heures", status: "pending" }]; panel("approved"); expect(screen.queryByRole("button", { name: "Soumettre la variable" })).toBeNull(); expect(screen.queryByRole("button", { name: "Approuver" })).toBeNull(); expect(screen.getByText(/12,5.*Quantité/)).toBeTruthy(); });
  it("requires creation permission", () => { m.canCreate = false; panel(); expect(screen.queryByRole("button", { name: "Soumettre la variable" })).toBeNull(); });
});
describe("QERP CSV and Excel files", () => {
  it("preserves quoted values, quantity and leading-zero references", async () => { expect(await parsePayrollVariableFile(new File(['matricule;component_code;quantity;reason;source_key\n0012;HOURS;"12,5";"Heures; mai";H-001'], "v.csv"))).toEqual([{ line: 2, matricule: "0012", component_code: "HOURS", quantity: "12,5", reason: "Heures; mai", source_key: "H-001" }]); });
  it("reads Excel with the same columns", async () => { const bytes = buildXlsx([{ matricule: "0012", component_code: "PRIME", amount: 25000, reason: "Prime" }], [{ key: "matricule", header: "matricule" }, { key: "component_code", header: "component_code" }, { key: "amount", header: "amount" }, { key: "reason", header: "reason" }]); expect(await parsePayrollVariableFile(new File([bytes as BlobPart], "v.xlsx"))).toEqual([expect.objectContaining({ line: 2, matricule: "0012", amount: "25000" })]); });
  it("rejects duplicate headers and malformed CSV", async () => { await expect(parsePayrollVariableFile(new File(["matricule;matricule\nA;B"], "v.csv"))).rejects.toThrow(/en-têtes/i); await expect(parsePayrollVariableFile(new File(['matricule;component_code;amount;reason\nA;BONUS;25;"unfinished'], "v.csv"))).rejects.toThrow(/CSV/i); });
});

describe("preparation transport contract and cache scope", () => {
  const wrapperFor = (client: QueryClient) => function Wrapper({ children }: { children: React.ReactNode }) { return <QueryClientProvider client={client}>{children}</QueryClientProvider>; };
  const actual = () => vi.importActual<typeof import("@/hooks/use-payroll-preparation")>("@/hooks/use-payroll-preparation");
  it("isolates preparation by tenant, run and transport", async () => {
    const hooks = await actual();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    m.rpc.mockResolvedValue({ data: { run_id: "r1", period: "2038-05" }, error: null });
    const { result, rerender } = renderHook(() => hooks.usePayrollPreparation("r1"), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(m.rpc).toHaveBeenCalledWith("payroll_preparation", { _run: "r1" });
    m.tenant = "tenant-b"; rerender();
    await waitFor(() => expect(m.rpc).toHaveBeenCalledTimes(2));
    expect(client.getQueryData(["hr-payroll-preparation", "tenant-a", "supabase", "r1"])).toEqual({ run_id: "r1", period: "2038-05" });
    m.api = true; m.get.mockResolvedValue({ run_id: "r1", period: "2038-06" }); rerender();
    await waitFor(() => expect(result.current.data?.period).toBe("2038-06"));
    expect(m.get).toHaveBeenCalledWith("/api/v1/hr/payroll/runs/r1/preparation");
    client.clear();
  });
  it("exposes SQL read failure without automatic retries", async () => {
    const hooks = await actual(); const client = new QueryClient();
    m.rpc.mockResolvedValue({ data: null, error: new Error("Droit sensible requis") });
    const { result } = renderHook(() => hooks.usePayrollPreparation("r1"), { wrapper: wrapperFor(client) });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("Droit sensible requis"); expect(m.rpc).toHaveBeenCalledTimes(1);
    client.clear();
  });
  it("uses separate preview and confirmation routes and invalidates payroll only after confirmation", async () => {
    const hooks = await actual(); const client = new QueryClient(); m.api = true;
    const key = ["hr-payroll-variables", "tenant-a", "api", "r1"];
    client.setQueryData(key, []); m.post.mockResolvedValue({ valid: 1, invalid: 0, rows: [], created: 0, existing: 0 });
    const { result } = renderHook(() => ({ preview: hooks.usePreviewPayrollVariables(), confirm: hooks.useConfirmPayrollVariables() }), { wrapper: wrapperFor(client) });
    const input = { runId: "r1", rows: [{ employee_id: "e1", component_id: "c2", quantity: 12.5, reason: "Heures" }] };
    await act(() => result.current.preview.mutateAsync(input));
    expect(m.post).toHaveBeenLastCalledWith("/api/v1/hr/payroll/runs/r1/variables/preview", { rows: input.rows });
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    await act(() => result.current.confirm.mutateAsync(input));
    expect(m.post).toHaveBeenLastCalledWith("/api/v1/hr/payroll/runs/r1/variables/batch", { rows: input.rows });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true); expect(m.rpc).not.toHaveBeenCalled(); client.clear();
  });
  it("uses the same SQL batch operation with an explicit confirmation flag", async () => {
    const hooks = await actual(); const client = new QueryClient(); m.rpc.mockResolvedValue({ data: { rows: [], invalid: 0 }, error: null });
    const { result } = renderHook(() => hooks.useConfirmPayrollVariables(), { wrapper: wrapperFor(client) });
    const rows = [{ matricule: "0012", component_code: "BONUS", amount: "25,50", reason: "Prime" }];
    await act(() => result.current.mutateAsync({ runId: "r1", rows }));
    expect(m.rpc).toHaveBeenCalledWith("prepare_payroll_variables", { _run: "r1", _rows: rows, _confirm: true }); client.clear();
  });
  it("does not query or submit without an active tenant", async () => {
    const hooks = await actual(); const client = new QueryClient(); m.tenant = "";
    const { result } = renderHook(() => ({ query: hooks.usePayrollPreparation("r1"), batch: hooks.useConfirmPayrollVariables() }), { wrapper: wrapperFor(client) });
    expect(result.current.query.fetchStatus).toBe("idle");
    await act(async () => { await expect(result.current.batch.mutateAsync({ runId: "r1", rows: [] })).rejects.toThrow("Aucune société active"); });
    expect(m.rpc).not.toHaveBeenCalled(); expect(m.post).not.toHaveBeenCalled(); client.clear();
  });
});