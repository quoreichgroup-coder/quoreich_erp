import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useNavigate } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ rpc: vi.fn(), permissions: [] as string[], user: { id: "u1" } as { id: string } | null }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: m.rpc, auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: m.user }) }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t1" }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: ["admin"], permissions: m.permissions } }) }));
import { SmartNotesHost } from "@/components/notes/SmartNotesHost";
import { SmartNotesLauncher } from "@/components/notes/SmartNotesLauncher";
import { setNotesOpen } from "@/lib/smart-notes-panel";

const note = { id: "n1", version: 1, title: "Relancer Awa", body: "", checklist: [{ text: "a", done: true }, { text: "b", done: false }], pinned: true, created_at: "2026-12-28T08:00:00Z", updated_at: "2026-12-28T08:00:00Z" };
function Go({ to }: { to: string }) { const go = useNavigate(); return <button onClick={() => go(to)}>{`vers ${to}`}</button>; }
const show = (url = "/journal") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[url]}><SmartNotesLauncher /><Go to="/inventory" /><Go to="/journal" /><SmartNotesHost /></MemoryRouter>
  </QueryClientProvider>);
const called = (fn: string) => m.rpc.mock.calls.filter(([name]) => name === fn);

describe("Smart Notes : bouton et panneau", () => {
  beforeEach(() => {
    act(() => setNotesOpen(false));
    m.permissions = ["notes.use"]; m.user = { id: "u1" }; m.rpc.mockReset();
    m.rpc.mockImplementation(async (fn: string) => ({ error: null, data: fn === "my_capabilities" ? [{ capability: "smart_notes", module: "GL" }] : { total: 1, rows: [note] } }));
  });

  it("sans le droit : aucun bouton et aucun appel", () => {
    m.permissions = [];
    show();
    expect(screen.queryByRole("button", { name: "Mes notes" })).toBeNull();
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("module éteint : aucun bouton, aucune lecture de notes", async () => {
    show("/inventory");
    await waitFor(() => expect(called("my_capabilities")).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Mes notes" })).toBeNull();
    expect(called("smart_notes_list")).toHaveLength(0);
  });

  it("ouvre la liste, se masque dans un module éteint, revient, et Échap rend le focus au bouton", async () => {
    show();
    const launcher = await screen.findByRole("button", { name: "Mes notes" });
    expect(called("smart_notes_list")).toHaveLength(0);
    fireEvent.click(launcher);
    expect(await screen.findByText("Relancer Awa", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText("1 sur 2")).toBeInTheDocument();
    fireEvent.click(screen.getByText("vers /inventory"));
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    fireEvent.click(screen.getByText("vers /journal"));
    fireEvent.keyDown(await screen.findByTestId("smart-notes-panel"), { key: "Escape" });
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    expect(screen.getByRole("button", { name: "Mes notes" })).toHaveFocus();
  });

  it("déconnexion : le panneau et son contenu disparaissent", async () => {
    const view = show();
    fireEvent.click(await screen.findByRole("button", { name: "Mes notes" }));
    await screen.findByText("Relancer Awa", {}, { timeout: 5000 });
    m.user = null;
    fireEvent.click(screen.getByText("vers /journal"));
    await waitFor(() => expect(screen.queryByText("Relancer Awa")).toBeNull());
    view.unmount();
  });
});
