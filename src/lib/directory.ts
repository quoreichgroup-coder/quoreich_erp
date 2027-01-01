import { useQuery } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { useOptionalAuth } from "@/contexts/AuthContext";

/** Annuaire LDAP / Active Directory de l'entreprise (V740), sur site seulement. */
export interface LdapSettings {
  servers: string[]; base_dn: string; bind_dn: string; user_filter: string; id_attribute: string;
  required_group: string | null; ca_certificate: string | null; auto_create: boolean; default_role_id: string | null;
}
export interface EnterpriseConnection {
  id: string; kind: "ldap" | "oidc" | "saml"; label: string; enabled: boolean; members: number; tested: boolean; sso?: import("@/lib/sso").SsoSettings | null; kerberos_realm?: string | null; ldap: LdapSettings | null;
}
export interface EnterpriseMember { user_id: string; full_name: string | null; linked_at: string; checked_at: string | null; blocked_at: string | null }
export interface DirectoryTest {
  ok: boolean; reason?: "server" | "certificate" | "account" | "group" | "search" | "busy";
  person?: { name: string | null; email: string | null; active: boolean } | null;
}
export interface DirectoryPerson { id: string; name: string | null; email: string | null; active: boolean; linked: boolean }
export interface DirectorySearch { people: DirectoryPerson[]; members: { user_id: string; full_name: string | null; email: string }[] }
export interface OwnDirectory { has_password: boolean; connections: { id: string; label: string; linked: boolean }[] }

/** Filtre et identifiant permanent usuels. `{0}` est l'identifiant saisi, protégé par le serveur. */
export const LDAP_PRESETS = {
  ad: { user_filter: "(&(objectCategory=person)(objectClass=user)(|(sAMAccountName={0})(userPrincipalName={0})(mail={0})))", id_attribute: "objectGUID" },
  other: { user_filter: "(&(objectClass=inetOrgPerson)(|(uid={0})(mail={0})))", id_attribute: "entryUUID" },
} as const;

/** Syntaxe LDAP et nom de produit : identiques dans toutes les langues. */
export const LDAP_EXAMPLES = { ad: "Active Directory", base: "DC=entreprise,DC=local", group: "CN=QERP,OU=Groupes,DC=entreprise,DC=local", certificate: "-----BEGIN CERTIFICATE-----" } as const;

/** Attributs uniques que la personne ne peut pas modifier ; la base refuse tout autre. */
export const ID_ATTRIBUTES = ["objectGUID", "entryUUID", "nsUniqueId", "ipaUniqueID"];

/** Une adresse par ligne ; les lignes vides ne comptent pas. */
export const serverList = (text: string) => text.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);

async function action<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await moduleRpc("identity/security", name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const PATH = "/api/v1/identity/directory";
export const enterpriseConnections = () => action<EnterpriseConnection[]>("enterprise_connections");
export const createConnection = (kind: "ldap" | "oidc" | "saml", label: string) => action<string>("enterprise_connection_create", { _kind: kind, _label: label });
export const createDirectory = (label: string) => createConnection("ldap", label);
export const deleteConnection = (id: string) => action<null>("enterprise_connection_delete", { _connection_id: id });
export const enableConnection = (id: string, enabled: boolean) => action<null>("enterprise_connection_enable", { _connection_id: id, _enabled: enabled });
export const enterpriseMembers = (id: string) => action<EnterpriseMember[]>("enterprise_members", { _connection_id: id });
export const directoryHosts = () => apiGet<string[]>(`${PATH}/hosts`);
/** `bind_secret` absent : mot de passe du compte de lecture inchangé. */
export const saveDirectory = (id: string, settings: LdapSettings & { bind_secret?: string }) => apiPut<unknown>(`${PATH}/connections/${id}`, settings);
export const testDirectory = (id: string, identifier?: string) => apiPost<DirectoryTest>(`${PATH}/connections/${id}/test`, identifier ? { identifier } : {});
/** Mot de passe provisoire, seulement si le membre n'en avait plus. Dans le nuage, il en choisit un avec « Mot de passe oublié ». */
export const releaseMember = async (id: string, userId: string): Promise<{ password?: string }> => !isApiEnabled()
  ? (await action<null>("enterprise_member_release", { _connection_id: id, _user_id: userId }), {}) : apiPost<{ password?: string }>(`${PATH}/connections/${id}/members/${userId}/release`, {});
/** Domaines dont la session d'ordinateur peut ouvrir QERP ; vide : l'exploitant ne l'a pas installé. */
export const directoryRealms = () => apiGet<string[]>(`${PATH}/realms`);
export const saveRealm = (id: string, realm: string | null) => apiPut<unknown>(`${PATH}/connections/${id}/realm`, { realm });
export const searchPeople = (id: string, query: string) => apiPost<DirectorySearch>(`${PATH}/connections/${id}/people`, { query });
/** Associer à un membre (`user_id`) ou créer le membre (`role_id`) ; l'administrateur confirme avec son mot de passe. */
export const assignPerson = (id: string, b: { person: string; current_password: string } & ({ user_id: string } | { role_id: string })) =>
  apiPost<unknown>(`${PATH}/connections/${id}/people/assign`, b);
export const linkDirectory = (b: { connection: string; identifier: string; password: string; current_password: string }) =>
  apiPost<{ password_removed: boolean }>(`${PATH}/link`, b);

export function useOwnDirectory() {
  const userId = useOptionalAuth()?.user?.id;
  return useQuery({ queryKey: ["own-directory", userId], enabled: isApiEnabled() && Boolean(userId), retry: false, queryFn: () => apiGet<OwnDirectory>(PATH) });
}
