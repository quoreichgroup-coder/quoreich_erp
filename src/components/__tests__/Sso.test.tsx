import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AuthSettings } from "@/hooks/use-auth-settings";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), setSession: vi.fn() }));
const apart = vi.hoisted(() => ({ setSession: vi.fn(), getSession: vi.fn(), signOut: vi.fn() }));
const mode = vi.hoisted(() => ({ api: true }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth, rpc: vi.fn() } }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ auth: apart }) }));
vi.mock("@/api/client", async original => ({ ...await original<object>(), isApiEnabled: () => mode.api, apiBaseUrl: () => "https://api.test" }));
vi.mock("@/components/AuthShell", () => ({ AuthShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

import SsoLogin from "@/components/SsoLogin";
import { SsoResume } from "@/components/SsoResume";
import { finishSso, lastCompany, rememberCompany, resumeWithCompany, signInWithCompany, takePending } from "@/lib/sso";
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, session: { access_token: "a.b.c" } }) }));

const choice = { id: "c-1", code: "ABCDE12345", label: "Microsoft", provider: "microsoft" as const };
const settings = (sso: AuthSettings["sso"]): AuthSettings => ({ openSignup: false, emailRecovery: false, passwordMinLength: 12, sso });
const assign = vi.fn();
const reply = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const show = (ui: React.ReactNode, client = new QueryClient(), at = "/login") => render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter></QueryClientProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear(); sessionStorage.clear();
  mode.api = true;
  auth.getSession.mockResolvedValue({ data: { session: null } });
  vi.stubGlobal("location", { ...window.location, origin: "https://erp.test", assign });
});

describe("connexion avec le compte de l'entreprise", () => {
  it("propose la connexion de la société, et garde la preuve dans l'onglet avant de partir", async () => {
    const fetched = reply({ url: "https://idp.test/a?state=etat", connection: choice });
    vi.stubGlobal("fetch", fetched);
    show(<SsoLogin settings={settings({ by_code: false, choices: [choice] })} from="/sales" />);
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec Microsoft" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://idp.test/a?state=etat"));
    const body = JSON.parse(String((fetched.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toMatchObject({ code: choice.code, challenge: expect.stringMatching(/^[\w-]{43}$/) });
    expect(takePending()).toMatchObject({ state: "etat", from: "/sales", connection: choice, resume: false });
    expect(takePending()).toBeNull();
  });
  it("demande le code quand plusieurs sociétés partagent le service, le lit dans le lien reçu et oublie une connexion disparue", async () => {
    rememberCompany(choice);
    vi.stubGlobal("fetch", reply({ error_code: "sso_unknown" }, 404));
    show(<SsoLogin settings={settings({ by_code: true, choices: [] })} from="/" />, undefined, "/login?entreprise=ABCDE-12345");
    expect(screen.getByLabelText("Code de connexion")).toHaveValue("ABCDE-12345");
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec Microsoft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ce code ne correspond à aucune connexion active");
    expect(screen.queryByRole("button", { name: "Se connecter avec Microsoft" })).toBeNull();
    expect(lastCompany()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });
  it("ne montre rien si l'installation n'a pas de connexion d'entreprise", () => {
    const { container } = show(<SsoLogin settings={settings({ by_code: false, choices: [] })} from="/" />);
    expect(container).toBeEmptyDOMElement();
  });
  it("écran verrouillé : le fournisseur s'ouvre à part, et une fenêtre bloquée est signalée", () => {
    const client = new QueryClient();
    client.setQueryData(["profile", "u1"], { tenant_id: "t", mfa: { sso: { ...choice, required: true } } });
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    show(<SsoResume />, client);
    fireEvent.click(screen.getByRole("button", { name: "Se connecter avec Microsoft" }));
    expect(open).toHaveBeenCalledWith("/sso?reprise=ABCDE12345", "qerp-sso", expect.any(String));
    expect(screen.getByRole("alert")).toHaveTextContent("bloquée");
  });
});

describe("retour du fournisseur", () => {
  const pending = { state: "etat", verifier: "preuve", from: "/", connection: choice, resume: false };
  const answer = new URLSearchParams("code=c&state=etat");
  it("refuse une réponse qui n'est pas celle de la demande, sans rien envoyer", async () => {
    const fetched = reply({});
    vi.stubGlobal("fetch", fetched);
    await expect(finishSso(pending, new URLSearchParams("code=c&state=autre"), "c-1")).rejects.toMatchObject({ code: "sso_state" });
    await expect(finishSso(pending, new URLSearchParams("error=access_denied&state=etat"), "c-1")).rejects.toMatchObject({ code: "sso_cancelled" });
    // Réponse arrivée à l'adresse d'une autre connexion.
    await expect(finishSso(pending, answer, "c-2")).rejects.toMatchObject({ code: "sso_state" });
    expect(fetched).not.toHaveBeenCalled();
  });
  it("SAML : la demande chiffrée reste dans l'onglet, la réponse reprend son numéro, et le motif de notre serveur est gardé", async () => {
    const fetched = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ url: "https://idp.test/a?SAMLRequest=x&RelayState=_d1", state: "chiffre", connection: { ...choice, provider: "saml" } })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ purpose: "link" })));
    vi.stubGlobal("fetch", fetched);
    await signInWithCompany("ABCDE12345");
    const waiting = takePending()!;
    expect(waiting).toMatchObject({ state: "_d1", sealed: "chiffre" });
    await expect(finishSso(waiting, new URLSearchParams("state=_d1&error=identifier"), "c-1")).rejects.toMatchObject({ code: "sso_identifier" });
    await expect(finishSso(waiting, new URLSearchParams("state=_d1&error=invente"), "c-1")).rejects.toMatchObject({ code: "sso_refused" });
    await finishSso(waiting, new URLSearchParams("state=_d1&code=c"), "c-1");
    expect(JSON.parse(fetched.mock.calls[1][1].body)).toMatchObject({ state: "chiffre", code: "c", connection: "c-1" });
  });
  it("un lien fabriqué n'ouvre aucune connexion tout seul", async () => {
    const fetched = reply({});
    vi.stubGlobal("fetch", fetched);
    await expect(resumeWithCompany("ABCDE12345")).rejects.toMatchObject({ code: "sso_state" });
    expect(fetched).not.toHaveBeenCalled();
  });
  it("ouvre la session du serveur à part : la page garde la sienne jusqu'au bout", async () => {
    mode.api = false;
    vi.stubGlobal("fetch", reply({ purpose: "login", user_id: "u1", session: { access_token: "a", refresh_token: "r" } }));
    apart.setSession.mockResolvedValue({ data: { session: { access_token: "a", user: { factors: [{ id: "f", status: "verified" }] } } }, error: null });
    expect(await finishSso(pending, answer, "c-1")).toMatchObject({ purpose: "login", factorId: "f" });
    expect(apart.setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
    expect(auth.setSession).not.toHaveBeenCalled();
  });
  it("écran verrouillé : un autre compte n'ouvre pas la page, et sa session est refermée", async () => {
    auth.getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
    mode.api = false;
    vi.stubGlobal("fetch", reply({ purpose: "login", user_id: "u2", session: { access_token: "a", refresh_token: "r" } }));
    apart.setSession.mockResolvedValue({ data: { session: { access_token: "a", user: {} } }, error: null });
    await expect(finishSso({ ...pending, resume: true }, answer, "c-1")).rejects.toMatchObject({ code: "sso_other_account" });
    expect(apart.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(auth.setSession).not.toHaveBeenCalled();
  });
});
