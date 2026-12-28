import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const m = vi.hoisted(() => ({
  permissions: [] as string[], codes: { code_length: 8 as number | null, allow_letters: false }, completions: [] as unknown[], calls: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
const call = (name: string) => (m.calls[name] ??= vi.fn());

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "awa" } }), useOptionalAuth: () => ({ user: { id: "awa" } }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: m.permissions } }) }));
vi.mock("@/hooks/use-chart-import", () => ({ useImportSettings: () => ({ data: { migration_second_person: true } }) }));
vi.mock("@/hooks/use-chart-frameworks", () => ({ useCodePattern: () => (m.codes.allow_letters ? /^[1-9][0-9A-Z]{0,12}$/ : /^[1-9][0-9]{0,12}$/) }));
vi.mock("@/hooks/use-tax-codes", () => ({ useTaxCodes: () => ({ data: [] }) }));
vi.mock("@tanstack/react-query", async (original) => ({ ...(await original<object>()), useQuery: () => ({ data: [] }), useQueryClient: () => ({}) }));
vi.mock("@/hooks/use-account-codes", () => ({
  useCodeSettings: () => ({ data: m.codes, isPending: false, isError: false }),
  useSaveCodeSettings: () => ({ mutate: call("save"), isPending: false }),
  useCodeCompletions: () => ({ data: m.completions }),
  useCompletionAction: (name: string) => ({ mutate: call(name), isPending: false }),
}));

import { AccountNumbering } from "../AccountNumbering";
import { GLAccountFormDialog } from "../GLAccountForm";

const completion = (over: object = {}) => ({
  id: "s1", target_length: 8, reason: "Passage à 8 chiffres", status: "simulated", blocking: 0, simulated_by: "issa", simulated_at: "2026-12-27T10:00:00Z", applied_by: null, applied_at: null,
  plan: [{ account_id: "1", old_code: "2442", new_code: "24420000", name: "Matériel informatique", action: "complete", problem: null }], ...over,
});

beforeEach(() => {
  m.permissions = ["accounting.chart_admin", "accounting.reclassify"];
  m.codes = { code_length: 8, allow_letters: false };
  m.completions = [];
  Object.values(m.calls).forEach((f) => f.mockReset());
});
afterEach(cleanup);

describe("numérotation de la société", () => {
  it("montre l'effet de la longueur et enregistre le choix", () => {
    render(<AccountNumbering />);
    expect(screen.getByTestId("code-example")).toHaveTextContent("2442 devient 24420000");
    expect(screen.getByRole("button", { name: "Enregistrer la longueur" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Longueur des numéros"), { target: { value: "6" } });
    expect(screen.getByTestId("code-example")).toHaveTextContent("2442 devient 244200");
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la longueur" }));
    expect(call("save")).toHaveBeenCalledWith({ code_length: 6, allow_letters: false });
  });

  it("sans droit : consultation seule, aucune simulation", () => {
    m.permissions = [];
    render(<AccountNumbering />);
    expect(screen.getByLabelText("Longueur des numéros")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Simuler" })).toBeNull();
  });

  it("une anomalie ou l'auteur de la simulation bloque l'application ; une autre personne applique", () => {
    m.completions = [completion({ blocking: 1 })];
    const { unmount } = render(<AccountNumbering />);
    expect(screen.getByRole("button", { name: "Appliquer" })).toBeDisabled();
    unmount();
    m.completions = [completion({ simulated_by: "awa" })];
    const second = render(<AccountNumbering />);
    expect(screen.getByRole("button", { name: "Appliquer" })).toBeDisabled();
    expect(screen.getByText(/une autre personne doit l'appliquer/)).toBeInTheDocument();
    second.unmount();
    m.completions = [completion()];
    render(<AccountNumbering />);
    fireEvent.click(screen.getByRole("button", { name: "Appliquer" }));
    expect(call("apply_gl_code_completion")).toHaveBeenCalledWith("s1");
  });
});

describe("fiche de compte", () => {
  const create = { mutate: vi.fn() };
  const parent = { id: "p", code: "24420000", name: "Matériel informatique", account_type: "asset", normal_balance: "debit", posting_mode: "manual" };
  const show = (props: object = {}) => render(<GLAccountFormDialog open onClose={() => {}} account={null} accounts={[parent, { ...parent, id: "q", code: "60510000", name: "Eau" }]} mode="create" onCreate={create} onUpdate={create} {...props} />);
  beforeEach(() => create.mutate.mockReset());

  it("montre puis envoie le numéro complété ; un regroupement garde son numéro ; trop long est refusé", () => {
    show();
    fireEvent.change(screen.getByLabelText("Intitulé *"), { target: { value: "Matériel" } });
    fireEvent.change(screen.getByLabelText("Code *"), { target: { value: "2443" } });
    expect(screen.getByTestId("stored-code")).toHaveTextContent("24430000");
    fireEvent.click(screen.getByRole("switch", { name: /regroupement/i }));
    expect(screen.queryByTestId("stored-code")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: /regroupement/i }));
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ code: "24430000", name: "Matériel" });
    fireEvent.change(screen.getByLabelText("Code *"), { target: { value: "244300001" } });
    expect(screen.getByRole("alert")).toHaveTextContent("8 caractères au plus");
  });

  it("sous-compte : numéro proposé, parent et type repris, seuls les parents possibles listés", () => {
    show({ subAccountOf: { parent, code: "24420001" } });
    expect(screen.getByLabelText("Code *")).toHaveValue("24420001");
    expect(screen.getByLabelText("Compte parent")).toHaveValue("p");
    expect(screen.queryByRole("option", { name: /60510000/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Intitulé *"), { target: { value: "Ordinateur portable" } });
    fireEvent.click(screen.getByRole("button", { name: "Créer" }));
    expect(create.mutate.mock.calls[0][0]).toMatchObject({ code: "24420001", parent_id: "p", account_type: "asset" });
  });
});
