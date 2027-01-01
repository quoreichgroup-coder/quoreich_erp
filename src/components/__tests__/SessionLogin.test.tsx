import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiHttpError } from "@/api/client";
import { computerKind } from "@/lib/session-login";
import { DirectoryPeople } from "../DirectoryPeople";
import { SessionLoginButton } from "../SessionLoginButton";

const api = vi.hoisted(() => ({ post: vi.fn(), setSession: vi.fn() }));
vi.mock("@/api/client", async importOriginal => ({ ...await importOriginal<typeof import("@/api/client")>(), isApiEnabled: () => true, apiBaseUrl: () => window.location.origin, apiPost: api.post }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { setSession: api.setSession } } }));
vi.mock("@/hooks/use-authorizations", () => ({ useAuthorizations: () => ({ data: { roles: [{ id: "r1", name: "Lecteur", code: "viewer" }, { id: "r2", name: "Administrateur", code: "admin" }] } }) }));
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => body }));

beforeEach(() => { api.post.mockReset(); api.setSession.mockReset().mockResolvedValue({ error: null }); });

it("nomme la session selon l'ordinateur, et ne la propose pas sur un téléphone", () => {
  expect(computerKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  expect(computerKind("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other");
  expect(computerKind("Mozilla/5.0 (Linux; Android 15) Mobile")).toBeNull();
});

it("ouvre la session d'un clic, sans rien saisir", async () => {
  answer(200, { access_token: "a", refresh_token: "r" });
  const onError = vi.fn();
  render(<SessionLoginButton onError={onError} />);
  fireEvent.click(screen.getByRole("button", { name: /Se connecter avec/ }));
  await waitFor(() => expect(api.setSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" }));
  expect(fetch).toHaveBeenCalledWith(`${window.location.origin}/auth/v1/session-login`, { method: "POST", headers: { "X-QERP-Login": "1" } });
  expect(onError.mock.calls).toEqual([[null]]);
});

it("explique un ordinateur hors du domaine et renvoie au compte QERP", async () => {
  answer(401, { error_code: "session_login_no_ticket", msg: "technique" });
  const onError = vi.fn();
  render(<SessionLoginButton onError={onError} />);
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(onError).toHaveBeenLastCalledWith(expect.stringContaining("Utilisez votre compte QERP")));
  expect(api.setSession).not.toHaveBeenCalled();
});

it("l'administrateur associe la personne au membre proposé, en confirmant avec son mot de passe", async () => {
  api.post.mockImplementation(async (path: string) => path.endsWith("/people")
    ? { people: [{ id: "g1", name: "Awa Diallo", email: "Awa@example.test", active: true, linked: false }, { id: "g2", name: "Issa", email: null, active: false, linked: false }], members: [{ user_id: "u1", full_name: "Awa D.", email: "awa@example.test" }] }
    : Promise.reject(new ApiHttpError(400, "technique", "current_password_invalid")));
  render(<QueryClientProvider client={new QueryClient()}><DirectoryPeople connection={{ id: "c1", kind: "ldap", label: "Siège", enabled: true, members: 0, tested: true, ldap: null }} onChange={vi.fn()} /></QueryClientProvider>);
  fireEvent.change(screen.getByLabelText(/Nom, identifiant ou email/), { target: { value: "awa" } });
  fireEvent.submit(screen.getByRole("form", { name: "Chercher" }));
  fireEvent.click(await screen.findByRole("button", { name: "Associer Awa Diallo" }));
  expect(screen.queryByRole("button", { name: "Associer Issa" })).toBeNull();
  expect(screen.getByText(/garde son mot de passe QERP/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Votre mot de passe, pour confirmer"), { target: { value: "x" } });
  fireEvent.submit(screen.getByRole("form", { name: "Associer Awa Diallo" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Le mot de passe actuel est incorrect");
  expect(api.post).toHaveBeenLastCalledWith("/api/v1/identity/directory/connections/c1/people/assign", { person: "g1", user_id: "u1", current_password: "x" });
});
