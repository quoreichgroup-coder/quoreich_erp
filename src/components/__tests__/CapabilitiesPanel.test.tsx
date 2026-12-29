import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn(), overview: {} as Record<string, unknown> }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t1" }) }));
import { CapabilitiesPanel } from "@/components/CapabilitiesPanel";

const all = { request: true, decide: true, configure: true, audit: true };
const state = (v = {}) => ({ capability: "smart_notes", label: "Smart Notes", module: "GL", module_active: true, enabled: false, version: 0, changed_at: null, ...v });
const request = (v = {}) => ({ id: "r1", capability: "smart_notes", module: "GL", status: "pending", reason: "Besoin", mine: false, requested_by_name: "Awa", requested_at: "2026-12-28T08:00:00Z", decided_by_name: null, decided_at: null, decision_comment: null, ...v });
const show = async (v: Record<string, unknown>) => {
  m.overview = { can: all, states: [state()], requests: [], events: [], ...v };
  render(<QueryClientProvider client={new QueryClient()}><CapabilitiesPanel /></QueryClientProvider>);
  return within(await screen.findByTestId("capability-GL"));
};
const button = (name: string) => ({ name: new RegExp(`^${name} —`) });

describe("Fonctionnalités par module", () => {
  beforeEach(() => { m.rpc.mockReset(); m.rpc.mockImplementation(async (fn: string) => ({ data: fn === "capability_overview" ? m.overview : null, error: null })); });

  it("une demande exige un motif", async () => {
    const row = await show({});
    fireEvent.click(row.getByRole("button", button("Demander")));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Demander" })).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("Motif *"), { target: { value: "Clôture" } });
    fireEvent.click(dialog.getByRole("button", { name: "Demander" }));
    await waitFor(() => expect(m.rpc).toHaveBeenCalledWith("request_capability_activation", { _capability: "smart_notes", _module: "GL", _reason: "Clôture" }));
  });

  it("le demandeur ne décide pas ; une autre personne approuve", async () => {
    const row = await show({ requests: [request({ mine: true })] });
    expect(row.queryByRole("button", button("Approuver"))).toBeNull();
    expect(row.getByRole("button", button("Retirer la demande"))).toBeEnabled();
    expect(row.getByText("Une autre personne doit décider.")).toBeInTheDocument();
  });

  it("approuvée : la mise en service part avec la version lue", async () => {
    const row = await show({ states: [state({ version: 2 })], requests: [request({ status: "approved" })] });
    fireEvent.click(row.getByRole("button", button("Mettre en service")));
    await waitFor(() => expect(m.rpc).toHaveBeenCalledWith("set_capability_state", { _capability: "smart_notes", _module: "GL", _enabled: true, _expected_version: 2, _reason: "" }));
  });

  it("module non actif ou sans droit : aucune action, et pas de journal sans le droit d'audit", async () => {
    const row = await show({ can: { request: false, decide: false, configure: false, audit: false }, states: [state({ enabled: true })] });
    expect(row.getByText("En service")).toBeInTheDocument();
    expect(row.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Journal des fonctionnalités")).toBeNull();
  });
});
