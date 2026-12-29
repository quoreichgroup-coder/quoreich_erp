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
// Absent de jsdom, lu par la case à cocher dans un formulaire.
vi.setConfig({ testTimeout: 20_000 }); // parcours complets, lents sur un poste chargé
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
import { SmartNotesMount } from "@/components/notes/SmartNotesMount";
import { SmartNotesLauncher } from "@/components/notes/SmartNotesLauncher";
import { setNotesOpen, setPanelPrefs } from "@/lib/smart-notes-panel";

const note = { id: "n1", version: 1, title: "Relancer Awa", body: "", checklist: [{ text: "a", done: true }, { text: "b", done: false }], pinned: true, created_at: "2026-12-28T08:00:00Z", updated_at: "2026-12-28T08:00:00Z" };
function Go({ to }: { to: string }) { const go = useNavigate(); return <button onClick={() => go(to)}>{`vers ${to}`}</button>; }
const show = (url = "/journal") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[url]}><SmartNotesLauncher /><Go to="/inventory" /><Go to="/journal" /><SmartNotesMount /></MemoryRouter>
  </QueryClientProvider>);
const called = (fn: string) => m.rpc.mock.calls.filter(([name]) => name === fn);

describe("Smart Notes : bouton et panneau", () => {
  beforeEach(() => {
    act(() => setNotesOpen(false));
    m.permissions = ["notes.use"]; m.user = { id: "u1" }; m.rpc.mockReset();
    m.rpc.mockImplementation(async (fn: string) => ({ error: null, data: fn === "smart_calculations_list" ? [{ id: "c1", mode: "standard", expression: "12*14500", result: "174000", rounded: false, unit: null, created_at: "2026-12-28T08:00:00Z" }] : fn === "my_capabilities" ? [{ capability: "smart_notes", module: "GL" }] : { total: 1, rows: [note] } }));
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

  it("page où les notes sont éteintes : un texte non enregistré est gardé, puis le panneau s'efface une fois enregistré", async () => {
    let save: () => Promise<unknown> = async () => ({ data: null, error: { code: "40001", message: "modifiée ailleurs" } });
    const read = m.rpc.getMockImplementation()!;
    m.rpc.mockImplementation((fn: string) => (fn === "smart_note_save" ? save() : read(fn)));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Mes notes" }));
    fireEvent.click(await screen.findByText("Relancer Awa", {}, { timeout: 5000 }));
    fireEvent.change(screen.getByLabelText("Votre note"), { target: { value: "à ne pas perdre" } });
    fireEvent.click(screen.getByText("vers /inventory"));
    await waitFor(() => expect(called("smart_note_save")).toHaveLength(1));
    expect(screen.getByTestId("smart-notes-panel").closest(".hidden")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Mes notes" })).toBeNull();
    fireEvent.click(screen.getByText("vers /journal"));
    expect(screen.getByLabelText("Votre note")).toHaveValue("à ne pas perdre");
    expect(screen.getByTestId("smart-notes-panel").closest(".hidden")).toBeNull();

    save = async () => ({ data: { ...note, id: "n2" }, error: null });
    fireEvent.click(screen.getByRole("button", { name: "Garder mon texte dans une nouvelle note" }));
    await waitFor(() => expect(screen.getByTestId("note-save-state")).toHaveTextContent("Enregistré"));
    fireEvent.change(screen.getByLabelText("Votre note"), { target: { value: "suite" } });
    fireEvent.click(screen.getByText("vers /inventory"));
    await waitFor(() => expect(screen.queryByTestId("smart-notes-panel")).toBeNull());
    expect(called("smart_note_save")).toHaveLength(3);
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

  /** Les espaces insécables des nombres deviennent des espaces simples. */
  const text = (id: string) => screen.getByTestId(id).textContent!.replace(/\s/g, " ");
  const openCalculator = async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Mes notes" }));
    const tab = await screen.findByRole("tab", { name: "Calculatrice" }, { timeout: 5000 });
    expect(called("smart_calculations_list")).toHaveLength(0);
    fireEvent.mouseDown(tab, { button: 0 });
    await screen.findByRole("button", { name: /^Reprendre/ }, { timeout: 5000 });
  };
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const compute = () => fireEvent.click(screen.getByRole("button", { name: "Calculer" }));

  it("calcule, garde la forme normalisée, et efface le résultat à la moindre modification", async () => {
    await openCalculator();
    type("Calcul", "0,1 + 0,2");
    compute();
    expect(text("calculator-result")).toContain("= 0,3");
    await waitFor(() => expect(called("smart_calculation_add")[0]?.[1]).toEqual({ _module: "GL", _entry: { mode: "standard", expression: "0.1+0.2", result: "0.3", rounded: false, unit: null } }));
    type("Calcul", "0,1 + 0,25");
    expect(text("calculator-result")).toBe("");
    type("Calcul", "1 / 0");
    compute();
    expect(text("calculator-result")).toBe("Division par zéro impossible.");
    expect(called("smart_calculation_add")).toHaveLength(1);
  });

  it("reprend un calcul de l'historique, et les modes guidés n'inventent aucun taux", async () => {
    await openCalculator();
    fireEvent.click(screen.getByRole("button", { name: /^Reprendre/ }));
    compute();
    expect(text("calculator-result")).toContain("= 174 000");
    fireEvent.click(screen.getByRole("button", { name: "Commercial" }));
    expect(screen.getByLabelText("Taux de taxe (%)")).toHaveValue("");
    type("Quantité", "12"); type("Prix unitaire", "14 500"); type("Taux de taxe (%)", "18");
    compute();
    expect(text("calculator-result")).toMatch(/Hors taxe174 000Taxe31 320TTC205 320/);
    fireEvent.click(screen.getByRole("button", { name: "Temps" }));
    type("Début", "22:00"); type("Fin", "06:00");
    compute();
    expect(text("calculator-result")).toContain("cochez « lendemain »");
    fireEvent.click(screen.getByLabelText("La fin est le lendemain"));
    compute();
    expect(text("calculator-result")).toContain("8 h 0 min");
  });

  it("calcule dans une note sur demande, sans écrire tant qu'on ne l'accepte pas", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Mes notes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Nouvelle" }, { timeout: 5000 }));
    const body = screen.getByLabelText<HTMLTextAreaElement>("Votre note");
    fireEvent.change(body, { target: { value: "Devis\n8 × 24" } });
    body.setSelectionRange(8, 8);
    fireEvent.click(screen.getByRole("button", { name: "Calculer la ligne" }));
    expect(text("note-calculation")).toContain("8 × 24 = 192");
    expect(body).toHaveValue("Devis\n8 × 24");
    fireEvent.click(screen.getByRole("button", { name: "Écrire le résultat dans la note" }));
    expect(body).toHaveValue("Devis\n8 × 24 = 192");
    expect(text("note-calculation")).toBe("");
  });

  it("réduit puis déplié : la saisie en cours est intacte", async () => {
    show();
    const launcher = await screen.findByRole("button", { name: "Mes notes" });
    fireEvent.click(launcher);
    fireEvent.click(await screen.findByRole("button", { name: "Nouvelle" }, { timeout: 5000 }));
    fireEvent.change(screen.getByLabelText("Votre note"), { target: { value: "en cours" } });
    fireEvent.click(screen.getByRole("button", { name: "Réduire" }));
    expect(screen.getByLabelText("Votre note").closest(".hidden")).not.toBeNull();
    fireEvent.click(launcher); // le bouton déplie, il ne ferme pas
    expect(screen.getByLabelText("Votre note")).toHaveValue("en cours");
    expect(screen.getByLabelText("Votre note").closest(".hidden")).toBeNull();
  });

  it("raccourci : ouvre, donne le focus, ferme ; sans effet dans un module éteint, avec Ctrl ou une fois coupé", async () => {
    show();
    await screen.findByRole("button", { name: "Mes notes" });
    const alt = (init = {}) => fireEvent.keyDown(window, { code: "KeyN", key: "n", altKey: true, ...init });
    alt({ ctrlKey: true });
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    alt();
    const panel = await screen.findByTestId("smart-notes-panel", {}, { timeout: 5000 });
    act(() => (document.activeElement as HTMLElement).blur());
    alt();
    expect(panel).toHaveFocus();
    alt();
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    fireEvent.click(screen.getByText("vers /inventory"));
    alt();
    fireEvent.click(screen.getByText("vers /journal"));
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    act(() => setPanelPrefs({ shortcut: "off" }));
    alt();
    expect(screen.queryByTestId("smart-notes-panel")).toBeNull();
    act(() => setPanelPrefs({ shortcut: "n" }));
  });
});
