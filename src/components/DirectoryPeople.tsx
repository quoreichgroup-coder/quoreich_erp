import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { PasswordInput } from "@/components/PasswordInput";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiHttpError } from "@/api/client";
import { useAuthorizations } from "@/hooks/use-authorizations";
import { authErrorMessage } from "@/lib/auth-errors";
import { assignPerson, searchPeople, type DirectoryPerson, type DirectorySearch, type EnterpriseConnection } from "@/lib/directory";

const NEW = "new";

/** L'administrateur cherche une personne de l'annuaire, puis l'associe à un membre ou l'ajoute comme nouveau membre. */
export function DirectoryPeople({ connection, onChange }: { connection: EnterpriseConnection; onChange: () => Promise<unknown> }) {
  const { t } = useTranslation(["security", "auth"]);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<DirectorySearch | null>(null);
  const [chosen, setChosen] = useState<DirectoryPerson | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setChosen(null);
    try { setFound(await searchPeople(connection.id, query.trim())); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  return <div className="grid gap-4">
    <form onSubmit={e => void search(e)} className="grid gap-1" aria-label={t("directory.search")}><Label htmlFor="dir-search">{t("directory.search_label")}</Label>
      <div className="flex gap-2"><Input id="dir-search" autoComplete="off" minLength={2} required value={query} onChange={e => setQuery(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy}>{t("directory.search")}</Button></div></form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {found && !found.people.length && <p role="status" className="text-sm text-muted-foreground">{t("directory.search_empty")}</p>}
    {found && found.people.length > 0 && <ul className="divide-y divide-border">{found.people.map(p => <li key={p.id} className="grid gap-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="break-words text-sm font-medium">{p.name ?? p.email}</p>{p.email && <p className="break-all text-xs text-muted-foreground">{p.email}</p>}</div>
        {p.linked ? <Badge variant="outline">{t("directory.already")}</Badge> : !p.active ? <Badge variant="outline">{t("directory.inactive")}</Badge>
          : chosen?.id !== p.id && <Button variant="outline" size="sm" className="min-h-9" aria-label={t("directory.choose_for", { name: p.name ?? p.email })} onClick={() => setChosen(p)}>{t("directory.choose")}</Button>}</div>
      {chosen?.id === p.id && <Assign connection={connection} person={p} members={found.members} onDone={async () => { await onChange(); await search(); }} />}</li>)}</ul>}
  </div>;
}

function Assign({ connection, person, members, onDone }: { connection: EnterpriseConnection; person: DirectoryPerson; members: DirectorySearch["members"]; onDone: () => Promise<unknown> }) {
  const { t } = useTranslation(["security", "auth"]);
  const roles = useAuthorizations().data?.roles.filter(r => r.code !== "admin" && !r.needsReview) ?? [];
  // Proposé, jamais décidé : la même adresse ne prouve rien.
  const [target, setTarget] = useState(members.find(m => m.email === person.email?.trim().toLowerCase())?.user_id ?? NEW);
  const [role, setRole] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (target === NEW && !role) return setError(t("directory.role_choose"));
    setBusy(true);
    setError(null);
    try {
      await assignPerson(connection.id, { person: person.id, current_password: password, ...(target === NEW ? { role_id: role } : { user_id: target }) });
      toast.success(t(target === NEW ? "directory.added" : "directory.assigned", { name: person.name ?? person.email }));
      await onDone();
    } catch (e) {
      // Refus de la base : sa phrase est déjà écrite pour l'administrateur ; refus d'identité : par son code.
      setError(e instanceof ApiHttpError && e.code && !/^[a-z_]+$/.test(e.code) || e instanceof ApiHttpError && !e.code ? e.message : authErrorMessage(e));
    } finally { setBusy(false); }
  }

  return <form onSubmit={submit} aria-label={t("directory.choose_for", { name: person.name ?? person.email })} aria-busy={busy} className="rounded-md border border-border p-3"><fieldset disabled={busy} className="grid min-w-0 gap-3">
    {error && <Alert variant="destructive" className="bg-destructive text-destructive-foreground"><AlertDescription>{error}</AlertDescription></Alert>}
    <div className="grid gap-1"><Label htmlFor="dir-target">{t("directory.target")}</Label>
      <Select value={target} onValueChange={setTarget}><SelectTrigger id="dir-target"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem value={NEW}>{t("directory.target_new")}</SelectItem>{members.map(m => <SelectItem key={m.user_id} value={m.user_id}>{`${m.full_name || t("members.unnamed")} · ${m.email}`}</SelectItem>)}</SelectContent></Select>
      <p className="text-xs text-muted-foreground">{t(target === NEW ? "directory.target_new_help" : "directory.target_member_help")}</p></div>
    {target === NEW && <div className="grid gap-1"><Label htmlFor="dir-role">{t("directory.role_member")}</Label>
      <Select value={role} onValueChange={setRole}><SelectTrigger id="dir-role"><SelectValue placeholder={t("directory.role_choose")} /></SelectTrigger>
        <SelectContent>{roles.map(r => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent></Select></div>}
    <div className="grid gap-1"><Label htmlFor="dir-confirm">{t("directory.confirm_password")}</Label>
      <PasswordInput id="dir-confirm" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></div>
    <Button type="submit" className="h-auto min-h-10 justify-self-start whitespace-normal">{t(target === NEW ? "directory.add_member" : "directory.assign")}</Button>
  </fieldset></form>;
}
