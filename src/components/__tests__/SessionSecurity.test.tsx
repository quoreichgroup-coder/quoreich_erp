import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DevicesSection } from "../DevicesSection";
import { IdleGuard } from "../IdleGuard";
import MfaScreen from "../MfaScreen";
import { SecuritySettingsPanel } from "../SecuritySettingsPanel";
import { ACTIVITY_KEY, idlePhase, readActivity, sessionId, writeActivity } from "@/lib/idle";
import { deviceName } from "@/lib/device";
import type { MfaStatus } from "@/lib/mfa";

const rpc = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ session: { access_token: "" }, signOut: vi.fn() }));
const probe = vi.hoisted(() => ({ signInWithPassword: vi.fn(), getSession: vi.fn(), mfa: { challengeAndVerify: vi.fn() } }));
const setSession = vi.hoisted(() => vi.fn());
const dialogs = vi.hoisted(() => ({ appConfirm: vi.fn(), appPrompt: vi.fn() }));
const access = vi.hoisted(() => ({ roles: [] as string[], permissions: [] as string[] }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: probe }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { setSession, mfa: {} } } }));
vi.mock("@/api/rpc", () => ({ moduleRpc: rpc }));
vi.mock("@/lib/app-dialogs", () => dialogs);
vi.mock("@/components/AuthShell", () => ({ AuthShell: ({ children }: { children: ReactNode }) => children }));
const user = { id: "u1", email: "awa@exemple.test" };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ ...auth, user }), useOptionalAuth: () => ({ user }) }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: access }) }));

const token = (sid: string) => `x.${btoa(JSON.stringify({ session_id: sid }))}.y`;
const MIN = 60_000;
let replies: Record<string, unknown>;
const calls = (name: string) => rpc.mock.calls.filter(c => c[1] === name).map(c => c[2]);
let client: QueryClient;
const wrap = (node: ReactNode) => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  replies = {};
  rpc.mockImplementation(async (_m: string, name: string) => ({ data: replies[name] ?? null, error: null }));
  auth.session = { access_token: token("s1") };
  Object.assign(access, { roles: ["admin"], permissions: ["security.settings", "security.manage_members", "security.audit"] });
  dialogs.appConfirm.mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); onlineManager.setOnline(true); });

describe("inactivité", () => {
  it("calcule le délai, et lit la session du jeton", () => {
    expect([idlePhase(0, 5, 3 * MIN), idlePhase(0, 5, 4 * MIN), idlePhase(0, 5, 5 * MIN)]).toEqual(["active", "warning", "locked"]);
    expect([sessionId(token("s1")), sessionId(undefined), sessionId("abc")]).toEqual(["s1", null, null]);
    localStorage.setItem(ACTIVITY_KEY, "{abîmé");
    expect(readActivity()).toBeNull();
  });

  it("avertit, se prolonge d'un clic, puis verrouille sans perdre la saisie et reprend avec une nouvelle session", async () => {
    vi.useFakeTimers();
    const view = wrap(<><input aria-label="Montant" /><IdleGuard minutes={5} /></>);
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "1500" } });
    await act(() => vi.advanceTimersByTimeAsync(4 * MIN + 1000));
    expect(screen.getByRole("alertdialog", { name: "Êtes-vous toujours là ?" })).toBeInTheDocument();
    // Bouger la souris ne suffit plus : il faut répondre.
    fireEvent.pointerDown(document.body);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Rester connecté" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await act(() => vi.advanceTimersByTimeAsync(5 * MIN + 1000));
    expect(screen.getByRole("alertdialog", { name: "Écran verrouillé" })).toBeInTheDocument();
    expect(onlineManager.isOnline()).toBe(false);
    // Une activité ne déverrouille pas.
    fireEvent.pointerDown(document.body);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole("alertdialog", { name: "Écran verrouillé" })).toBeInTheDocument();
    vi.useRealTimers();
    writeActivity("s1", Date.now() - 6 * MIN);

    probe.signInWithPassword.mockResolvedValueOnce({ data: {}, error: { code: "invalid_credentials" } });
    fireEvent.change(screen.getByLabelText("Mot de passe"), { target: { value: "faux" } });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/incorrect/i);
    probe.signInWithPassword.mockResolvedValue({ data: { user: { factors: [{ id: "f1", status: "verified" }] } }, error: null });
    probe.mfa.challengeAndVerify.mockResolvedValue({ error: null });
    probe.getSession.mockResolvedValue({ data: { session: { access_token: token("s2"), refresh_token: "r2" } } });
    setSession.mockResolvedValue({ error: null });
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    fireEvent.change(await screen.findByLabelText("Code à 6 chiffres"), { target: { value: "123456" } });
    expect(setSession).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Déverrouiller" }));
    await waitFor(() => expect(setSession).toHaveBeenCalledWith({ access_token: token("s2"), refresh_token: "r2" }));
    expect(probe.signInWithPassword).toHaveBeenLastCalledWith({ email: "awa@exemple.test", password: "faux" });
    await waitFor(() => expect(calls("account_close_sessions")).toEqual([{ _session_id: "s1" }]));

    auth.session = { access_token: token("s2") };
    view.rerender(<QueryClientProvider client={client}><input aria-label="Montant" /><IdleGuard minutes={5} /></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onlineManager.isOnline()).toBe(true);
    expect(readActivity()?.sid).toBe("s2");
  });

  it("rouvre verrouillé si la session était déjà inactive, et relit l'état quand le serveur la refuse", async () => {
    writeActivity("s1", Date.now() - 6 * MIN);
    const { unmount } = wrap(<IdleGuard minutes={5} />);
    expect(screen.getByRole("alertdialog", { name: "Écran verrouillé" })).toBeInTheDocument();
    expect(calls("session_touch")).toEqual([]);
    unmount();
    expect(onlineManager.isOnline()).toBe(true);

    writeActivity("s1");
    replies.session_touch = "suspended";
    wrap(<IdleGuard minutes={5} />);
    const spy = vi.spyOn(client, "invalidateQueries");
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["profile"] }));
  });

  it("dit pourquoi l'accès est refusé", () => {
    const status = (refusal: MfaStatus["refusal"]): MfaStatus => ({ enabled: true, enrolled: false, required: false, blocked: true, fresh: false, factor_id: null, codes_left: 0, refusal });
    const { unmount } = wrap(<MfaScreen status={status("suspended")} />);
    expect(screen.getByRole("heading", { name: "Votre accès est désactivé" })).toBeInTheDocument();
    unmount();
    wrap(<MfaScreen status={status("closed")} />);
    fireEvent.click(screen.getByRole("button"));
    expect(auth.signOut).toHaveBeenCalledWith("local");
  });
});

describe("appareils", () => {
  it("reconnaît les navigateurs courants", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("Edge · Windows");
    expect(deviceName("Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36")).toBe("Chrome · Android");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1")).toBe("Safari · iPhone");
    expect(deviceName("curl/8")).toBeNull();
  });

  it("déconnecte un autre appareil, jamais celui-ci", async () => {
    const s = { created_at: "2026-12-31T08:00:00Z", last_at: "2026-12-31T09:00:00Z", ip: "192.0.2.1", user_agent: null };
    replies.account_sessions = [{ ...s, id: "s1", current: true }, { ...s, id: "s9", current: false }];
    wrap(<DevicesSection />);
    expect(await screen.findAllByRole("listitem")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: /Déconnecter Appareil inconnu/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Déconnecter Appareil inconnu/ }));
    await waitFor(() => expect(calls("account_close_sessions")).toEqual([{ _session_id: "s9" }]));
    fireEvent.click(screen.getByRole("button", { name: "Déconnecter tous les autres appareils" }));
    await waitFor(() => expect(calls("account_close_sessions")).toHaveLength(2));
    expect(calls("account_close_sessions")[1]).toEqual({});
  });
});

describe("société", () => {
  const member = { user_id: "u2", full_name: "Issa", enrolled: false, required: false, suspended_at: null, suspended_reason: null, devices: 1, last_at: null };
  const settings = { enabled: true, mfa_policy: "privileged", idle_minutes: 30, alerts_enabled: true };

  it("désactive un membre avec un motif, le réactive, et lit le journal", async () => {
    replies.security_settings = { ...settings, members: [{ ...member, user_id: "u1", full_name: "Awa" }, member, { ...member, user_id: "u3", full_name: "Léa", suspended_at: "2026-12-30T10:00:00Z", suspended_reason: "Départ" }] };
    replies.security_log = { more: false, rows: [{ seq: 7, created_at: "2026-12-31T09:00:00Z", event: "member_suspended", user_id: "u3", user_name: "Léa", actor_id: "u1", actor_name: "Awa", ip: null, user_agent: null, detail: "Départ" }] };
    wrap(<SecuritySettingsPanel />);
    dialogs.appPrompt.mockResolvedValueOnce("  ");
    fireEvent.click(await screen.findByRole("button", { name: "Désactiver l’accès de Issa" }));
    await waitFor(() => expect(dialogs.appPrompt).toHaveBeenCalled());
    expect(calls("member_suspend")).toEqual([]);
    dialogs.appPrompt.mockResolvedValueOnce("Départ ");
    fireEvent.click(screen.getByRole("button", { name: "Désactiver l’accès de Issa" }));
    await waitFor(() => expect(calls("member_suspend")).toEqual([{ _user_id: "u2", _reason: "Départ" }]));
    expect(screen.queryByRole("button", { name: /accès de Awa/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Réactiver l’accès de Léa" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Réactiver l’accès de Léa" }));
    await waitFor(() => expect(calls("member_reactivate")).toEqual([{ _user_id: "u3" }]));
    expect(await screen.findByRole("table", { name: "Journal de sécurité" })).toHaveTextContent(/Accès désactivé.*Léa.*Awa.*Départ/);
  });

  it("un auditeur ne voit que le journal", async () => {
    Object.assign(access, { roles: [], permissions: ["security.audit"] });
    replies.security_log = { more: false, rows: [] };
    wrap(<SecuritySettingsPanel />);
    expect(await screen.findByText("Aucun événement.")).toBeInTheDocument();
    expect(calls("security_settings")).toEqual([]);
  });
});
