import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { ApiHttpError } from "@/api/client";
import { DirectorySection } from "../DirectorySection";
import { EnterpriseLoginPanel } from "../EnterpriseLoginPanel";
import { serverList } from "@/lib/directory";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn() }));
const dialogs = vi.hoisted(() => ({ appConfirm: vi.fn(), appPrompt: vi.fn() }));
vi.mock("@/api/client", async importOriginal => ({ ...await importOriginal<typeof import("@/api/client")>(), isApiEnabled: () => true, apiGet: api.get, apiPost: api.post, apiPut: api.put }));
vi.mock("@/lib/app-dialogs", () => dialogs);
vi.mock("@/hooks/use-authorizations", () => ({ useAuthorizations: () => ({ data: { roles: [{ id: "r1", name: "Lecteur", code: "viewer" }, { id: "r2", name: "Administrateur", code: "admin" }] } }) }));

const ldap = { servers: ["ldaps://ad1.exemple.test:636"], base_dn: "DC=exemple", bind_dn: "lecteur", user_filter: "(uid={0})", id_attribute: "uid", required_group: null, ca_certificate: null, auto_create: false, default_role_id: null };
const connection = { id: "c1", kind: "ldap", label: "Siège", enabled: false, members: 0, tested: false, ldap: null as typeof ldap | null };
let rows: (typeof connection)[];
let hosts: string[];
const actions = (name: string) => api.post.mock.calls.filter(c => c[0] === `/api/v1/identity/security/actions/${name}`).map(c => c[1]);
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

beforeEach(() => {
  rows = [connection];
  hosts = ["ad1.exemple.test"];
  api.get.mockReset().mockImplementation(async () => hosts);
  api.put.mockReset().mockResolvedValue({ saved: true });
  api.post.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith("enterprise_connections")) return rows;
    if (path.endsWith("/test")) return { ok: false, reason: "certificate" };
    if (path.endsWith("enterprise_members")) return [{ user_id: "u2", full_name: "Issa", linked_at: "2026-12-01T10:00:00Z", checked_at: null, blocked_at: "2026-12-30T10:00:00Z" }];
    if (path.endsWith("/release")) return { password: "provisoire-1234" };
    return null;
  });
  dialogs.appConfirm.mockReset().mockResolvedValue(true);
});

it("liste les serveurs saisis, un par ligne", () => {
  expect(serverList(" ldaps://a:636 \n\nldaps://b:636,")).toEqual(["ldaps://a:636", "ldaps://b:636"]);
});

it("sans serveur autorisé par l'exploitant, dit quoi demander et ne propose pas de réglage", async () => {
  hosts = [];
  wrap(<EnterpriseLoginPanel />);
  expect(await screen.findByRole("note")).toHaveTextContent("QERP_IDENTITY_LDAP_HOSTS");
  expect(await screen.findByRole("button", { name: "Ajouter un annuaire" })).toBeDisabled();
});

it("enregistre puis essaie les réglages, et explique l'échec ; rien ne s'active sans essai réussi", async () => {
  wrap(<EnterpriseLoginPanel />);
  const section = await screen.findByRole("region", { name: "Siège" });
  expect(section).toHaveTextContent("Réglages à remplir");
  expect(within(section).queryByRole("button", { name: "Activer" })).toBeNull();
  await waitFor(() => expect(within(section).getByRole("button", { name: "Réglages" })).toBeEnabled());
  fireEvent.click(within(section).getByRole("button", { name: "Réglages" }));
  fireEvent.change(screen.getByLabelText("Serveurs"), { target: { value: "ldaps://ad1.exemple.test:636" } });
  fireEvent.change(screen.getByLabelText("Base de recherche"), { target: { value: "DC=exemple" } });
  fireEvent.change(screen.getByLabelText("Compte de lecture"), { target: { value: "lecteur" } });
  fireEvent.change(screen.getByLabelText("Mot de passe du compte de lecture"), { target: { value: "secret" } });
  fireEvent.submit(screen.getByRole("form", { name: "Réglages" }));
  expect(await screen.findByText(/certificat du serveur n’est pas reconnu/)).toBeInTheDocument();
  expect(api.put).toHaveBeenCalledWith("/api/v1/identity/directory/connections/c1", expect.objectContaining({
    servers: ["ldaps://ad1.exemple.test:636"], bind_secret: "secret", id_attribute: "objectGUID", auto_create: false, required_group: null }));
  expect(screen.getByLabelText("Mot de passe du compte de lecture")).toHaveValue("");
});

it("active un annuaire essayé, et garde le secret enregistré quand le champ reste vide", async () => {
  rows = [{ ...connection, tested: true, ldap }];
  wrap(<EnterpriseLoginPanel />);
  const settings = await screen.findByRole("button", { name: "Réglages" });
  await waitFor(() => expect(settings).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Activer" }));
  await waitFor(() => expect(actions("enterprise_connection_enable")).toEqual([{ _connection_id: "c1", _enabled: true }]));
  await waitFor(() => expect(settings).toBeEnabled());
  fireEvent.click(settings);
  fireEvent.submit(await screen.findByRole("form", { name: "Réglages" }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  expect(api.put.mock.calls[0][1]).not.toHaveProperty("bind_secret");
});

it("détache un membre et montre son mot de passe provisoire une seule fois", async () => {
  rows = [{ ...connection, enabled: true, tested: true, members: 1, ldap }];
  wrap(<EnterpriseLoginPanel />);
  fireEvent.click(await screen.findByRole("button", { name: "Voir les membres" }));
  expect(await screen.findByText(/Accès coupé par l’annuaire/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Détacher Issa" }));
  expect(await screen.findByText("provisoire-1234")).toBeInTheDocument();
});

it("le titulaire rattache son compte avec ses deux mots de passe ; un refus est traduit par son code", async () => {
  api.post.mockRejectedValueOnce(new ApiHttpError(400, "technique", "directory_refused"));
  wrap(<DirectorySection own={{ has_password: true, connections: [{ id: "c1", label: "Siège", linked: false }] }} />);
  const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill("Identifiant d’entreprise", "agent");
  fill("Mot de passe d’entreprise", "a");
  fill("Mot de passe QERP actuel", "b");
  fireEvent.submit(screen.getByRole("form", { name: "Siège" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("refusé par l’annuaire de votre entreprise");
  expect(api.post).toHaveBeenLastCalledWith("/api/v1/identity/directory/link", { connection: "c1", identifier: "agent", password: "a", current_password: "b" });
});

it("un compte sans mot de passe QERP sait où le changer", () => {
  wrap(<DirectorySection own={{ has_password: false, connections: [{ id: "c1", label: "Siège", linked: true }] }} />);
  expect(screen.getByText("Rattaché à « Siège »")).toBeInTheDocument();
  expect(screen.getByText(/se change dans l’annuaire/)).toBeInTheDocument();
  expect(screen.queryByRole("form")).toBeNull();
});
