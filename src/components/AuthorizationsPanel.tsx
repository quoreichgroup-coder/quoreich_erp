import { useTranslation } from "react-i18next";
import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { Copy, History, KeyRound, Loader2, Lock, MailPlus, Pencil, Plus, ShieldCheck, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { apiPost, isApiEnabled } from "@/api/client";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import { getFormatLocale } from "@/lib/locale-format";
import {
  useAssignRole, useAuthorizationAudit, useAuthorizations, useCreateRole, useDeleteRole,
  useRenameMember, useRevokeRole, useSetRolePermissions, useUpdateRole,
} from "@/hooks/use-authorizations";
import { AUDIT_LABELS, MODULE_LABELS, catalogByModule, isLastAdmin, type Authorizations, type Role } from "@/lib/authorizations";
import { useOwnDirectory } from "@/lib/directory";
import { useCreateInvitation, useInvitations, useRevokeInvitation } from "@/hooks/use-invitations";
import { INVITATION_STATUS_LABELS, invitationStatus, sortInvitations } from "@/lib/invitations";

const timestamp = (value: string) => new Intl.DateTimeFormat(getFormatLocale(), {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
}).format(new Date(value));

type Tab = "roles" | "users" | "invitations" | "audit";

/**
 * Rôles et autorisations de la société : le seul endroit où se décident les droits. La base les
 * applique à chaque opération (has_permission, has_role) et journalise chaque changement.
 * Tous les droits sont personnalisables sauf ceux du rôle Administrateur. L'identité des rôles
 * standard reste protégée. Seul l'administrateur de la société modifie.
 */
export function AuthorizationsPanel({ permissionsOnly = false }: { permissionsOnly?: boolean } = {}) {
  const { t } = useTranslation("platform");
  const query = useAuthorizations();
  const [selectedTab, setTab] = useState<Tab>("roles");
  const tab = permissionsOnly ? "roles" : selectedTab;

  if (query.isLoading) {
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> {t("authorizations.loading")}</p>;
  }
  if (query.isError || !query.data) {
    return (
      <div className="bg-card border border-destructive/40 rounded-lg p-4 space-y-2" role="alert">
        <p className="text-sm text-destructive">{t("authorizations.load_error", { message: (query.error as Error)?.message ?? t("common.unknown_error") })}</p>
        <Button size="sm" variant="outline" onClick={() => query.refetch()}>{t("common:actions.retry")}</Button>
      </div>
    );
  }
  const view = query.data;
  const tabs: { id: Tab; label: string; icon: typeof KeyRound }[] = [
    { id: "roles", label: t("authorizations.roles"), icon: KeyRound },
    ...(!permissionsOnly ? [{ id: "users" as Tab, label: t("authorizations.users"), icon: Users }] : []),
    ...(view.canManage && !permissionsOnly ? [
      { id: "invitations" as Tab, label: t("authorizations.invitations"), icon: MailPlus },
      { id: "audit" as Tab, label: t("authorizations.audit"), icon: History },
    ] : []),
  ];

  return (
    <div className="space-y-4" data-testid="authorizations-panel">
      <div className="bg-card border border-border rounded-lg p-5 space-y-2">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><ShieldCheck className="w-4 h-4" /> {t("authorizations.title")}</h3>
        <p className="text-xs text-muted-foreground max-w-3xl">
          {t("authorizations.description")}
        </p>
        {!view.canManage && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="authorizations-readonly">
            <Lock className="w-3.5 h-3.5" /> {t("authorizations.readonly")}
          </p>
        )}
      </div>

      <div className="flex gap-1 border-b border-border" role="tablist">
        {tabs.map((item) => (
          <Button variant="ghost" key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} data-testid={`authz-tab-${item.id}`}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
              tab === item.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <item.icon className="w-3.5 h-3.5" />{item.label}
          </Button>
        ))}
      </div>

      {tab === "roles" && <RolesTab view={view} />}
      {tab === "users" && <UsersTab view={view} />}
      {tab === "invitations" && view.canManage && <InvitationsTab view={view} />}
      {tab === "audit" && view.canManage && <AuditTab />}
    </div>
  );
}

function RolesTab({ view }: { view: Authorizations }) {
  const { t } = useTranslation("platform");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = view.roles.find((r) => r.id === selectedId) ?? view.roles.find((r) => !r.system) ?? view.roles[0];
  const custom = view.roles.filter((r) => !r.system);
  const system = view.roles.filter((r) => r.system);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] gap-4">
      <div className="bg-card border border-border rounded-lg p-3 space-y-3 lg:max-h-[36rem] lg:overflow-y-auto" data-testid="roles-list">
        <RoleGroup title={t("authorizations.custom_roles")} roles={custom} selectedId={selected?.id} onSelect={setSelectedId}
          empty={t("authorizations.no_custom_role")} />
        <RoleGroup title={t("authorizations.standard_roles")} roles={system} selectedId={selected?.id} onSelect={setSelectedId} />
      </div>
      <div className="space-y-4 min-w-0">
        {selected && <RoleDetail key={selected.id} role={selected} view={view} onDeleted={() => setSelectedId(null)} />}
        {view.canManage && <NewRoleForm view={view} onCreated={setSelectedId} />}
      </div>
    </div>
  );
}

function RoleGroup({ title, roles, selectedId, onSelect, empty }: {
  title: string; roles: Role[]; selectedId?: string; onSelect: (id: string) => void; empty?: string;
}) {
  const { t } = useTranslation("platform");
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground px-1">{title}</p>
      {roles.length === 0 && empty && <p className="text-xs text-muted-foreground px-1">{empty}</p>}
      {roles.map((r) => (
        <Button variant="ghost" key={r.id} onClick={() => onSelect(r.id)} data-testid={`role-item-${r.code ?? r.name}`}
          className={cn("w-full text-left px-2 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 flex-wrap gap-3",
            r.id === selectedId ? "bg-primary/10 text-primary" : "hover:bg-muted text-foreground")}>
          <span className="truncate">{r.name}{r.needsReview && <span className="ml-1 text-destructive">{t("authorizations.needs_review_mark")}</span>}</span>
          <span className="text-muted-foreground tabular-nums shrink-0">{r.memberCount}</span>
        </Button>
      ))}
    </div>
  );
}

function RoleDetail({ role, view, onDeleted }: { role: Role; view: Authorizations; onDeleted: () => void }) {
  const { t } = useTranslation("platform");
  const update = useUpdateRole();
  const setPerms = useSetRolePermissions();
  const remove = useDeleteRole();
  const editable = view.canManage && !role.system;
  const protectedAdmin = role.code === "admin";
  const permissionsEditable = view.canManage && !protectedAdmin;
  const [name, setName] = useState(role.name);
  const [description, setDescription] = useState(role.description ?? "");
  const [checked, setChecked] = useState<Set<string>>(new Set(role.permissions));
  useEffect(() => setChecked(new Set(role.permissions)), [role.permissions]);
  const dirty = checked.size !== role.permissions.length || role.permissions.some((p) => !checked.has(p));
  const groups = useMemo(() => catalogByModule(view.catalog), [view.catalog, t]);
  const toggle = (code: string) => setChecked((c) => { const n = new Set(c); if (n.has(code)) n.delete(code); else n.add(code); return n; });

  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-4" data-testid="role-detail">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <h4 className="text-sm font-semibold text-foreground">{role.name}</h4>
          <div className="flex flex-wrap gap-1.5">
            <StatusBadge status="info" label={role.system ? t("authorizations.standard_role") : t("authorizations.custom_role")} />
            {role.needsReview && <StatusBadge status="error" label={t("authorizations.needs_review_status")} />}
            <StatusBadge status="info" label={t("authorizations.member_count", { memberCount: role.memberCount })} />
          </div>
          {role.description && <p className="text-xs text-muted-foreground">{role.description}</p>}
        </div>
        {editable && (
          <Button size="sm" variant="ghost" className="text-xs gap-1 text-destructive" data-testid="btn-delete-role"
            disabled={role.memberCount > 0 || remove.isPending}
            title={role.memberCount > 0 ? t("authorizations.delete_blocked") : undefined}
            onClick={() => remove.mutate(role.id, { onSuccess: onDeleted })}>
            <Trash2 className="w-3.5 h-3.5" /> {t("authorizations.delete")}
          </Button>
        )}
      </div>

      {role.needsReview && (
        <p className="text-xs text-destructive" role="status" data-testid="role-needs-review">
          {t("authorizations.needs_review_help")}
        </p>
      )}

      {editable && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1"><span className="text-muted-foreground">{t("authorizations.name")}</span>
            <Input id="role-name" value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-52 text-xs" /></label>
          <label className="text-xs space-y-1"><span className="text-muted-foreground">{t("authorizations.role_description")}</span>
            <Input id="role-description" value={description} onChange={(e) => setDescription(e.target.value)} className="h-8 w-64 text-xs" /></label>
          <Button size="sm" variant="outline" className="text-xs" disabled={!name.trim() || update.isPending}
            onClick={() => update.mutate({ id: role.id, name, description, active: false })}>{t("common:actions.save")}</Button>
          {role.needsReview && (
            <Button size="sm" className="text-xs" data-testid="btn-activate-role" disabled={update.isPending}
              onClick={() => update.mutate({ id: role.id, name, description, active: true })}>{t("authorizations.activate_role")}</Button>
          )}
        </div>
      )}

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap gap-3">
          <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("authorizations.rights_count", { n: checked.size })}</h5>
          {permissionsEditable && dirty && (
            <Button size="sm" className="text-xs" data-testid="btn-save-permissions" disabled={setPerms.isPending}
              onClick={() => setPerms.mutate({ id: role.id, permissions: [...checked], current: role.permissions })}>
              {t("authorizations.save_rights")}
            </Button>
          )}
        </div>
        {protectedAdmin ? (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Lock className="w-3.5 h-3.5 shrink-0" />
            {t("authorizations.admin_protected")}
          </p>
        ) : permissionsEditable && (
          <p className="text-xs text-muted-foreground">
            {t("authorizations.rights_help")}
          </p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {groups.map((g) => (
            <fieldset key={g.module} className="border border-border rounded-md p-3 space-y-1.5 min-w-0">
              <legend className="text-xs font-medium text-foreground px-1">{g.label}</legend>
              {g.permissions.map((p) => (
                <label key={p.code} className="flex items-start gap-2 text-xs">
                  <input type="checkbox" checked={checked.has(p.code)} disabled={!permissionsEditable || setPerms.isPending} onChange={() => toggle(p.code)}
                    aria-label={p.label} data-testid={`perm-${p.code}`} className="mt-0.5" />
                  <span className="min-w-0"><span className="text-foreground">{p.label}</span> <span className="break-all font-mono text-muted-foreground">{p.code}</span></span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </div>
    </div>
  );
}

function NewRoleForm({ view, onCreated }: { view: Authorizations; onCreated: (id: string) => void }) {
  const { t } = useTranslation("platform");
  const create = useCreateRole();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const taken = view.roles.some((r) => r.name.toLowerCase() === name.trim().toLowerCase());
  return (
    <form className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-end gap-2" data-testid="new-role-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim() || taken) return;
        create.mutate({ name, description, copyFromRoleId: copyFrom || undefined }, {
          onSuccess: (r: any) => { setName(""); setDescription(""); setCopyFrom(""); if (r?.id) onCreated(r.id); },
        });
      }}>
      <label className="text-xs space-y-1"><span className="text-muted-foreground">{t("authorizations.new_role")}</span>
        <Input id="new-role-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("authorizations.new_role_placeholder")} className="h-8 w-44 text-xs" /></label>
      <label className="text-xs space-y-1"><span className="text-muted-foreground">{t("authorizations.role_description")}</span>
        <Input id="new-role-description" value={description} onChange={(e) => setDescription(e.target.value)} className="h-8 w-56 text-xs" /></label>
      <label className="text-xs space-y-1"><span className="text-muted-foreground">{t("authorizations.copy_rights_from")}</span>
        <select id="new-role-copy" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className="h-8 w-56 rounded-md border border-input bg-background px-2 text-xs">
          <option value="">{t("authorizations.no_copy")}</option>
          {view.roles.map((r) => <option key={r.id} value={r.id}>{r.name}{r.system && r.code ? ` (${MODULE_LABELS[moduleOfCode(r.code)] ?? t("authorizations.system")})` : ""}</option>)}
        </select></label>
      <Button type="submit" size="sm" className="text-xs gap-1" disabled={!name.trim() || taken || create.isPending} data-testid="btn-create-role">
        <Plus className="w-3.5 h-3.5" /> {t("authorizations.create_role")}
      </Button>
      {taken && <p className="text-xs text-destructive w-full">{t("authorizations.name_taken")}</p>}
    </form>
  );
}

/** Module d'un rôle système, déduit de son code (préfixe), pour l'affichage seulement. */
function moduleOfCode(code: string): string {
  const prefix = code.split("_")[0];
  const map: Record<string, string> = {
    procurement: "procurement", sales: "sales", inventory: "inventory", treasury: "treasury", cash: "treasury",
    asset: "assets", budget: "budget", project: "projects", expense: "expenses", compliance: "compliance",
    risk: "risk", hr: "hr", payroll: "hr", crm: "crm",
  };
  return map[prefix] ?? "general";
}

/**
 * Sur site, sans messagerie : un administrateur fixe un mot de passe provisoire à un membre de sa société (oubli).
 * Le mot de passe n'est affiché qu'une fois ; les sessions du membre sont fermées. Refusé pour soi-même.
 */
function TemporaryPassword({ userId, name }: { userId: string; name: string }) {
  const { t } = useTranslation("platform");
  const [password, setPassword] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async () => {
    if (!await appConfirm(t("authorizations.temporary_password_confirm", { name }))) return;
    setPending(true);
    try {
      const r = await apiPost<{ password: string }>(`/api/v1/identity/members/${userId}/temporary-password`, {});
      setPassword(r.password);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };
  if (password) {
    return (
      <div className="mt-2 rounded border border-border bg-muted/40 p-2 text-[11px]" data-testid={`temporary-password-${userId}`}>
        <div className="text-muted-foreground">{t("authorizations.temporary_password_shown_once")}</div>
        <div className="flex items-center gap-2 mt-1">
          <code className="font-mono text-foreground">{password}</code>
          <Button variant="ghost" aria-label={t("authorizations.copy_temporary_password")} onClick={() => navigator.clipboard?.writeText(password)} className="hover:text-primary"><Copy className="w-3 h-3" /></Button>
        </div>
      </div>
    );
  }
  return (
    <Button variant="outline" size="sm" className="mt-2 h-7 text-[11px]" disabled={pending} onClick={run} aria-label={t("authorizations.temporary_password_for", { name })}>
      <KeyRound className="w-3 h-3 mr-1" /> {t("authorizations.temporary_password")}
    </Button>
  );
}

function UsersTab({ view }: { view: Authorizations }) {
  const { t } = useTranslation("platform");
  const assign = useAssignRole();
  const revoke = useRevokeRole();
  const rename = useRenameMember();
  const nameOf = (u: Authorizations["users"][number]) => u.fullName || t("authorizations.unnamed_user");
  const editName = async (u: Authorizations["users"][number]) => {
    const next = (await appPrompt(t("settings:members.prompt", { who: u.email ?? nameOf(u) }), u.fullName))?.trim();
    if (next && next !== u.fullName) rename.mutate({ userId: u.id, fullName: next });
  };
  const roleById = new Map(view.roles.map((r) => [r.id, r]));
  return (
    <div className="bg-card border border-border rounded-lg overflow-x-auto" data-testid="users-tab">
      <Table aria-label={t("authorizations.users_table")} className="w-full text-xs">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th className="py-2 px-4 font-medium">{t("authorizations.user")}</th>
            <th className="py-2 px-4 font-medium">{t("authorizations.roles")}</th>
            {view.canManage && <th className="py-2 px-4 font-medium">{t("authorizations.assign")}</th>}
          </tr>
        </thead>
        <tbody>
          {view.users.length === 0 && <tr><td colSpan={3} className="py-4 px-4 text-muted-foreground">{t("authorizations.no_user")}</td></tr>}
          {view.users.map((u) => {
            const assignable = view.roles.filter((r) => !u.roleIds.includes(r.id) && !r.needsReview);
            return (
              <tr key={u.id} className="border-b border-border last:border-0 align-top" data-testid={`user-row-${u.id}`}>
                <td className="py-2 px-4 text-foreground font-medium">
                  <div className="flex items-center gap-1">
                    <span>{nameOf(u)}</span>
                    {view.canManage && (
                      <Button variant="ghost" size="sm" className="h-7 w-7 p-0" disabled={rename.isPending} onClick={() => void editName(u)}
                        title={t("settings:members.edit")} aria-label={t("settings:members.edit_for", { who: u.email ?? nameOf(u) })}><Pencil className="w-3 h-3" /></Button>
                    )}
                  </div>
                  {u.email && <div className="font-normal text-muted-foreground break-all">{u.email}</div>}
                </td>
                <td className="py-2 px-4">
                  <div className="flex flex-wrap gap-1">
                    {u.roleIds.length === 0 && <span className="text-muted-foreground">{t("authorizations.no_role")}</span>}
                    {u.roleIds.map((rid) => {
                      const r = roleById.get(rid);
                      const last = isLastAdmin(view, u.id, rid);
                      return (
                        <span key={rid} className="inline-flex items-center gap-1 rounded bg-primary/10 text-primary px-1.5 py-0.5 text-[11px]">
                          {r?.name ?? t("authorizations.unknown_role")}
                          {view.canManage && (
                            <Button variant="ghost" aria-label={t("authorizations.revoke_role_from", { name: r?.name ?? t("authorizations.this_role"), fullName: nameOf(u) })} disabled={last || revoke.isPending}
                              title={last ? t("authorizations.last_admin") : undefined}
                              onClick={() => revoke.mutate({ userId: u.id, roleId: rid })}
                              className="hover:text-destructive disabled:opacity-40">×</Button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                </td>
                {view.canManage && (
                  <td className="py-2 px-4">
                    <select aria-label={t("authorizations.assign_role_to", { fullName: nameOf(u) })} value="" disabled={assign.isPending}
                      onChange={(e) => e.target.value && assign.mutate({ userId: u.id, roleId: e.target.value })}
                      className="h-8 w-56 rounded-md border border-input bg-background px-2 text-xs">
                      <option value="">{t("authorizations.choose_role")}</option>
                      {assignable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </select>
                    {isApiEnabled() && <TemporaryPassword userId={u.id} name={nameOf(u)} />}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

function AuditTab() {
  const { t } = useTranslation("platform");
  const audit = useAuthorizationAudit(true);
  if (audit.isLoading) return <p className="text-sm text-muted-foreground">{t("authorizations.audit_loading")}</p>;
  if (audit.isError) return <p className="text-sm text-destructive" role="alert">{t("authorizations.audit_error", { message: (audit.error as Error)?.message })}</p>;
  const rows = audit.data ?? [];
  return (
    <div className="bg-card border border-border rounded-lg overflow-x-auto" data-testid="audit-tab">
      <Table aria-label={t("authorizations.audit_table")} className="w-full text-xs">
        <thead>
          <tr className="border-b border-border text-left text-muted-foreground">
            <th className="py-2 px-4 font-medium">{t("authorizations.date")}</th><th className="py-2 px-4 font-medium">{t("authorizations.by")}</th>
            <th className="py-2 px-4 font-medium">{t("authorizations.change")}</th><th className="py-2 px-4 font-medium">{t("authorizations.detail")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={4} className="py-4 px-4 text-muted-foreground">{t("authorizations.no_change")}</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-border last:border-0">
              <td className="py-2 px-4 tabular-nums text-muted-foreground whitespace-nowrap">{timestamp(r.at)}</td>
              <td className="py-2 px-4 text-foreground">{r.actor ?? t("authorizations.system_actor")}</td>
              <td className="py-2 px-4">{AUDIT_LABELS[r.action] ?? r.action}</td>
              <td className="py-2 px-4 text-muted-foreground">
                {[r.roleName, r.targetUser && `→ ${r.targetUser}`, r.permission, r.detail && `: ${r.detail}`].filter(Boolean).join(" ")}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/**
 * Invitations (V31) : on ne rejoint plus une société en tapant son nom. L'administrateur émet un
 * code à usage unique, daté, avec le rôle d'arrivée, et le transmet lui-même à la personne.
 */
function InvitationsTab({ view }: { view: Authorizations }) {
  const { t } = useTranslation("platform");
  const invitations = useInvitations(true);
  const directory = (useOwnDirectory().data?.connections.length ?? 0) > 0;
  const create = useCreateInvitation();
  const revoke = useRevokeInvitation();
  const assignable = useMemo(() => view.roles.filter((r) => !r.needsReview), [view.roles]);
  const viewer = assignable.find((r) => r.code === "viewer");
  const [roleId, setRoleId] = useState<string>("");
  const [validDays, setValidDays] = useState(7);
  const [note, setNote] = useState("");
  const [lastCode, setLastCode] = useState<string | null>(null);
  const roleName = (id: string) => view.roles.find((r) => r.id === id)?.name ?? t("authorizations.deleted_role");
  const effectiveRole = roleId || viewer?.id || "";

  const submit = () => create.mutate(
    { roleId: effectiveRole, validDays, note },
    { onSuccess: (r) => { setLastCode(r.code); setNote(""); } },
  );
  const copy = (code: string) => {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
  };
  const rows = sortInvitations(invitations.data ?? []);

  return (
    <div className="space-y-4" data-testid="invitations-tab">
      <div className="bg-card border border-border rounded-lg p-4 space-y-3">
        <p className="text-xs text-muted-foreground max-w-3xl">
          {t("authorizations.invitations_help")}
        </p>
        {directory && <p className="max-w-3xl text-xs text-muted-foreground">{t("authorizations.from_directory")}{" "}
          <a className="font-medium text-primary underline" href="/settings?tab=security">{t("authorizations.from_directory_link")}</a></p>}
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-0 max-w-full text-xs space-y-1">
            <span className="block text-muted-foreground">{t("authorizations.initial_role")}</span>
            <select className="h-9 rounded-md border border-input bg-background px-2 text-sm w-full max-w-xs" value={effectiveRole}
              onChange={(e) => setRoleId(e.target.value)} data-testid="invitation-role">
              {assignable.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </label>
          <label className="text-xs space-y-1">
            <span className="block text-muted-foreground">{t("authorizations.validity_days")}</span>
            <Input type="number" min={1} max={30} value={validDays} className="h-9 w-24"
              onChange={(e) => setValidDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} data-testid="invitation-days" />
          </label>
          <label className="text-xs space-y-1 flex-1 min-w-[200px]">
            <span className="block text-muted-foreground">{t("authorizations.note_optional")}</span>
            <Input value={note} maxLength={200} className="h-9" placeholder={t("authorizations.note_placeholder")}
              onChange={(e) => setNote(e.target.value)} data-testid="invitation-note" />
          </label>
          <Button size="sm" onClick={submit} disabled={!effectiveRole || create.isPending} data-testid="invitation-create">
            {create.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <MailPlus className="w-4 h-4" />} {t("authorizations.create_invitation")}
          </Button>
        </div>
        {lastCode && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2" data-testid="invitation-last-code">
            <span className="text-xs text-muted-foreground">{t("authorizations.code_to_send")}</span>
            <code className="font-mono text-sm font-semibold tracking-wider text-foreground">{lastCode}</code>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => copy(lastCode)} aria-label={t("authorizations.copy_code")}>
              <Copy className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}
      </div>

      <div className="bg-card border border-border rounded-lg overflow-x-auto">
        {invitations.isLoading ? (
          <p className="p-4 text-sm text-muted-foreground">{t("authorizations.invitations_loading")}</p>
        ) : invitations.isError ? (
          <p className="p-4 text-sm text-destructive" role="alert">{t("authorizations.invitations_error", { message: (invitations.error as Error)?.message })}</p>
        ) : (
          <Table aria-label={t("authorizations.invitations_table")} className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-2 px-4 font-medium">{t("authorizations.code")}</th><th className="py-2 px-4 font-medium">{t("authorizations.initial_role")}</th>
                <th className="py-2 px-4 font-medium">{t("authorizations.note")}</th><th className="py-2 px-4 font-medium">{t("authorizations.expires_on")}</th>
                <th className="py-2 px-4 font-medium">{t("authorizations.status")}</th><th className="py-2 px-4 font-medium"><span className="sr-only">{t("authorizations.action")}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="py-4 px-4 text-muted-foreground">{t("authorizations.no_invitation")}</td></tr>}
              {rows.map((r) => {
                const status = invitationStatus(r);
                return (
                  <tr key={r.id} className="border-b border-border last:border-0" data-testid={`invitation-row-${r.id}`}>
                    <td className="py-2 px-4 font-mono">{r.code}</td>
                    <td className="py-2 px-4">{roleName(r.role_id)}</td>
                    <td className="py-2 px-4 text-muted-foreground">{r.note ?? ""}</td>
                    <td className="py-2 px-4 tabular-nums text-muted-foreground whitespace-nowrap">{timestamp(r.expires_at)}</td>
                    <td className="py-2 px-4">{INVITATION_STATUS_LABELS[status]}</td>
                    <td className="py-2 px-4 text-right">
                      {status === "active" && (
                        <Button size="sm" variant="ghost" className="h-7 text-destructive" disabled={revoke.isPending}
                          onClick={() => revoke.mutate(r.id)} data-testid={`invitation-revoke-${r.id}`}>{t("authorizations.revoke")}</Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>
    </div>
  );
}
