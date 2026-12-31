import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";

// Le lien est lu au chargement des modules : chaque cas recharge AuthContext avec l'adresse voulue.
const sb = vi.hoisted(() => ({ callback: null as ((event: string, session: Session | null) => void) | null, getSession: vi.fn(),
  signInWithPassword: vi.fn(), updateUser: vi.fn(), signOut: vi.fn(), refreshSession: vi.fn(), api: false }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { ...sb,
  onAuthStateChange: (cb: typeof sb.callback) => { sb.callback = cb; return { data: { subscription: { unsubscribe: vi.fn() } } }; } } } }));
const check = vi.hoisted(() => vi.fn());
vi.mock("@/lib/check-password", () => ({ checkPassword: check }));
vi.mock("@/api/client", () => ({ isApiEnabled: () => sb.api }));
const session = (token: string) => ({ user: { id: "u1", email: "awa@example.test" }, access_token: token }) as Session;

let change: (password: string, current?: string) => Promise<{ error: unknown }>;
async function show(hash: string, current: Session | null) {
  vi.resetModules();
  window.history.replaceState(null, "", `/reset-password${hash}`);
  sb.getSession.mockResolvedValue({ data: { session: current } });
  const { AuthProvider, useAuth } = await import("../AuthContext");
  function View() {
    const a = useAuth(); change = a.changePassword;
    return <output>{a.loading ? "loading" : a.recovery ? "recovery" : a.mustChangePassword ? "provisional" : "normal"}</output>;
  }
  render(<AuthProvider><View /></AuthProvider>);
}
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); sb.api = false;
  for (const f of [check, sb.signInWithPassword, sb.updateUser, sb.signOut, sb.refreshSession]) f.mockResolvedValue({ error: null }); });
afterEach(cleanup);

it("reconnaît le lien même quand Supabase a déjà émis son événement avant l’écran", async () => {
  await show("#access_token=jeton-du-lien&type=recovery", session("jeton-du-lien"));
  expect(await screen.findByText("recovery")).toBeInTheDocument();
  await act(async () => { expect((await change("mangue-baobab-7")).error).toBeNull(); });
  expect(sb.updateUser).toHaveBeenCalledWith({ password: "mangue-baobab-7" });
  expect(screen.getByText("normal")).toBeInTheDocument();
});

it("n’ouvre pas la réinitialisation sur une adresse bricolée dans une session ordinaire", async () => {
  await show("#type=recovery&access_token=invente", session("jeton-ordinaire"));
  expect(await screen.findByText("normal")).toBeInTheDocument();
});

it("garde la réinitialisation après un rechargement et l’oublie à la déconnexion", async () => {
  sessionStorage.setItem("qerp-password-recovery", "u1");
  await show("", session("jeton-suivant"));
  expect(await screen.findByText("recovery")).toBeInTheDocument();
  act(() => sb.callback!("SIGNED_OUT", null));
  expect(sessionStorage.getItem("qerp-password-recovery")).toBeNull();
});

it("nuage : vérifie le mot de passe actuel et ferme les autres appareils", async () => {
  await show("", session("jeton"));
  await screen.findByText("normal");
  check.mockResolvedValueOnce({ error: { code: "invalid_credentials" } });
  await act(async () => { expect((await change("mangue-baobab-7", "faux")).error).toEqual({ code: "current_password_invalid" }); });
  expect(sb.updateUser).not.toHaveBeenCalled();
  await act(async () => { await change("mangue-baobab-7", "actuel"); });
  expect(check).toHaveBeenLastCalledWith("awa@example.test", "actuel");
  // La session en cours garde son second facteur : on ne se reconnecte pas à sa place.
  expect(sb.signInWithPassword).not.toHaveBeenCalled();
  expect(sb.signOut).toHaveBeenCalledWith({ scope: "others" });
});

it("sur site : un jeton provisoire est reconnu, et renouvelé après le changement", async () => {
  sb.api = true;
  await show("", session(`e30.${btoa(JSON.stringify({ qerp_password_change: true }))}.x`));
  expect(await screen.findByText("provisional")).toBeInTheDocument();
  await act(async () => { await change("mangue-baobab-7", "provisoire"); });
  expect(sb.updateUser).toHaveBeenCalledWith({ password: "mangue-baobab-7", current_password: "provisoire" });
  expect(sb.refreshSession).toHaveBeenCalledOnce();
  expect(sb.signInWithPassword).not.toHaveBeenCalled();
});
