import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { UserCheck } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/contexts/AuthContext";
import {
  useApprovalDelegations, useCreateDelegation, useDelegationSettings, useRevokeDelegation, useSaveDelegationSettings, type ApprovalDelegation,
} from "@/hooks/use-approval-delegations";
import { useMemberName } from "@/hooks/use-member-name";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { appConfirm } from "@/lib/app-dialogs";
import { DELEGATION_KINDS, type DelegationKind } from "@/lib/approval-separation";
import { formatDate } from "@/lib/locale-format";

const SELECT = "h-11 w-full min-w-0 rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-xs";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

type State = "revoked" | "ended" | "upcoming" | "active";
const stateOf = (d: ApprovalDelegation, today: string): State =>
  d.revoked_at ? "revoked" : d.valid_to < today ? "ended" : d.valid_from > today ? "upcoming" : "active";
const TONE = { revoked: "neutral", ended: "neutral", upcoming: "info", active: "success" } as const;

/** Un approbateur absent confie ses approbations à un membre de la société, pour une durée limitée (V617). */
export function ApprovalDelegations() {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const { data: list = [], error } = useApprovalDelegations();
  const { data: settings } = useDelegationSettings();
  const revoke = useRevokeDelegation();
  const name = useMemberName();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const isAdmin = (access?.roles ?? []).includes("admin");
  const mine = kindsOf(access?.permissions ?? []);
  const canDelegate = settings?.enabled === true && (isAdmin || mine.length > 0);
  if (!canDelegate && list.length === 0 && !error) return null;
  const today = iso(new Date());
  const isPast = (d: ApprovalDelegation) => ["revoked", "ended"].includes(stateOf(d, today));
  const current = list.filter((d) => !isPast(d)), past = list.filter(isPast);
  const row = (d: ApprovalDelegation) => {
          const state = stateOf(d, today);
          return (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-xs" data-testid="approval-delegation">
              <span className="min-w-0 flex-1 basis-56 [overflow-wrap:anywhere]">
                <span className="font-medium">{t("approval_delegation.from_to", { from: name(d.delegator_id), to: name(d.delegate_id) })}</span>
                <span className="block text-muted-foreground">
                  {[d.doc_types.map((k) => t(`approval_delegation.kind_${k}`)).join(", "),
                    t("approval_delegation.period", { from: formatDate(d.valid_from), to: formatDate(d.valid_to) }), d.reason].join(" · ")}
                </span>
              </span>
              <StatusBadge status={TONE[state]} label={t(`approval_delegation.state_${state}`)} />
              {(state === "active" || state === "upcoming") && (isAdmin || user?.id === d.delegator_id || user?.id === d.delegate_id) && (
                <Button size="sm" variant="ghost" className="text-xs text-destructive max-sm:min-h-11" disabled={revoke.isPending}
                  onClick={async () => { if (await appConfirm(t("approval_delegation.revoke_q"))) revoke.mutate(d.id); }}>{t("approval_delegation.revoke")}</Button>
              )}
            </li>
          );
  };

  return (
    <section aria-label={t("approval_delegation.title")} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-4" data-testid="approval-delegations">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><UserCheck className="h-4 w-4 text-primary" />{t("approval_delegation.title")}</h3>
        {canDelegate && <Button ref={trigger} size="sm" variant="outline" className="text-xs max-sm:min-h-11" onClick={() => setOpen(true)}>{t("approval_delegation.new")}</Button>}
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error.message}</p>}
      {!error && list.length === 0 && <p className="text-xs text-muted-foreground">{t("approval_delegation.empty")}</p>}
      {current.length > 0 && <ul className="divide-y divide-border">{current.map(row)}</ul>}
      {past.length > 0 && <details className="text-xs"><summary className="flex min-h-11 cursor-pointer items-center text-muted-foreground sm:min-h-8">{t("approval_delegation.past", { count: past.length })}</summary>
        <ul className="divide-y divide-border">{past.map(row)}</ul></details>}
      {open && settings && <DelegationDialog isAdmin={isAdmin} mine={mine} maxDays={settings.max_days} today={today} returnFocusRef={trigger} onClose={() => setOpen(false)} />}
    </section>
  );
}

function kindsOf(permissions: string[]): DelegationKind[] {
  const has = (prefix: string) => permissions.some((p) => p.startsWith(prefix));
  return DELEGATION_KINDS.filter((k) => has(k === "AP" ? "ap.approve_l" : "procurement.approve_l"));
}

function DelegationDialog({ isAdmin, mine, maxDays, today, returnFocusRef, onClose }: {
  isAdmin: boolean; mine: DelegationKind[]; maxDays: number; today: string; returnFocusRef: React.RefObject<HTMLButtonElement | null>; onClose: () => void;
}) {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const { data: members = [] } = useTenantProfiles();
  const name = useMemberName();
  // Dans une liste, deux membres sans nom doivent rester distincts.
  const option = (m: { id: string; full_name: string | null }) => (m.full_name?.trim() ? name(m.id) : `${name(m.id)} (${m.id.slice(0, 8)})`);
  const create = useCreateDelegation();
  const [delegator, setDelegator] = useState(user?.id ?? "");
  const [delegate, setDelegate] = useState("");
  const [kinds, setKinds] = useState<DelegationKind[]>(mine);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [reason, setReason] = useState("");
  const forOther = delegator !== user?.id;
  const offered = forOther ? [...DELEGATION_KINDS] : mine;
  const chosen = kinds.filter((k) => offered.includes(k));
  const latest = new Date(`${from || today}T12:00:00`);
  latest.setDate(latest.getDate() + maxDays - 1);
  const max = iso(latest);
  const ready = !!delegate && delegate !== delegator && chosen.length > 0 && from >= today && to >= from && to <= max && !!reason.trim();
  // Personne ne s'attribue les approbations d'un autre : la base le refuse, l'écran ne le propose pas.
  const substitutes = members.filter((m) => m.id !== delegator && !(forOther && m.id === user?.id));

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle className="text-sm">{t("approval_delegation.new")}</DialogTitle>
          <DialogDescription className="text-xs">{t("approval_delegation.hint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {isAdmin && (
            <div className="space-y-1.5">
              <Label htmlFor="delegation-from-user" className="text-xs">{t("approval_delegation.delegator")}</Label>
              <select id="delegation-from-user" className={SELECT} value={delegator} onChange={(e) => { setDelegator(e.target.value); setDelegate(""); }}>
                {members.map((m) => <option key={m.id} value={m.id}>{m.id === user?.id ? t("approval_delegation.me") : option(m)}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="delegation-to-user" className="text-xs">{t("approval_delegation.delegate")}</Label>
            <select id="delegation-to-user" className={SELECT} value={delegate} onChange={(e) => setDelegate(e.target.value)}>
              <option value="">{t("approval_delegation.choose")}</option>
              {substitutes.map((m) => <option key={m.id} value={m.id}>{option(m)}</option>)}
            </select>
          </div>
          <fieldset className="space-y-1">
            <legend className="mb-1 text-xs font-medium">{t("approval_delegation.kinds")}</legend>
            {offered.map((k) => (
              <label key={k} className="flex min-h-11 items-center gap-2 text-xs sm:min-h-7">
                <input type="checkbox" className="h-4 w-4" checked={chosen.includes(k)} onChange={(e) => setKinds((v) => (e.target.checked ? [...v, k] : v.filter((x) => x !== k)))} />
                {t(`approval_delegation.kind_${k}`)}
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="delegation-start" className="text-xs">{t("approval_delegation.start")}</Label>
              <Input id="delegation-start" type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="delegation-end" className="text-xs">{t("approval_delegation.end")}</Label>
              <Input id="delegation-end" type="date" min={from || today} max={max} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <p className="text-[11px] text-muted-foreground">{t("approval_delegation.max", { count: maxDays })}</p>
          <div className="space-y-1.5"><Label htmlFor="delegation-reason" className="text-xs">{t("approval_delegation.reason")}</Label>
            <Input id="delegation-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        <DialogFooter>
          <Button size="sm" variant="outline" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={!ready || create.isPending} onClick={() => create.mutate(
            { delegate_id: delegate, doc_types: chosen, valid_from: from, valid_to: to, reason: reason.trim(), delegator_id: forOther ? delegator : null }, { onSuccess: onClose })}>
            {t("approval_delegation.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Réglage de la société : délégation autorisée ou non, durée maximale. Administrateur seulement. */
export function DelegationSetting() {
  const { t } = useTranslation("settings");
  const { data: access } = useMyAccess();
  const { data: s } = useDelegationSettings();
  const save = useSaveDelegationSettings();
  const isAdmin = (access?.roles ?? []).includes("admin");
  if (!s) return null;
  return (
    <div className="mb-4 max-w-2xl space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><Label htmlFor="delegation-enabled" className="text-xs font-medium">{t("approval_delegation.allow")}</Label>
          <p className="text-[11px] text-muted-foreground">{t(isAdmin ? "approval_delegation.allow_hint" : "approval_separation.admin_only")}</p></div>
        <Switch id="delegation-enabled" checked={s.enabled} disabled={!isAdmin || save.isPending} onCheckedChange={(enabled) => save.mutate({ ...s, enabled })} />
      </div>
      {s.enabled && (
        <div className="space-y-1.5">
          <Label htmlFor="delegation-max" className="text-xs">{t("approval_delegation.max_label")}</Label>
          <Input key={s.max_days} id="delegation-max" type="number" min={1} max={366} className="w-28" defaultValue={s.max_days} disabled={!isAdmin || save.isPending}
            onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= 1 && n <= 366) { if (n !== s.max_days) save.mutate({ ...s, max_days: n }); } else e.target.value = String(s.max_days); }} />
        </div>
      )}
    </div>
  );
}
