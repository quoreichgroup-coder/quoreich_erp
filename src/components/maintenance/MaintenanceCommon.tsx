import { useEffect, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { useTenantId } from "@/hooks/use-tenant";
import { useMaintenanceSetup } from "@/hooks/use-maintenance";
import { useRealtimeInvalidation } from "@/hooks/use-realtime-invalidation";
import type { MaintenanceSetup } from "@/lib/maintenance";
import { formatDate as formatLocaleDate, formatDateTime, formatNumber } from "@/lib/locale-format";

import { tr } from "@/i18n";
/**
 * Au téléphone, une barre d'onglets défile : l'onglet ouvert (par une adresse ?tab= ou ?section=, ou par un clic) est
 * amené à l'écran. Seule la barre défile, jamais la page. `when` change quand les onglets ou l'onglet actif changent.
 */
export function useTabsInView(when: string) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      for (const list of document.querySelectorAll<HTMLElement>('[role="tablist"]')) {
        const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
        if (!active) continue;
        const left = active.offsetLeft - list.offsetLeft, right = left + active.offsetWidth;
        if (left < list.scrollLeft || right > list.scrollLeft + list.clientWidth) list.scrollLeft = Math.max(0, left - 8);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [when]);
}

/** Cadre commun des pages Maintenance : fil d'Ariane, bandeau « en développement », société et paramétrage chargés. */
export function MaintenancePage({ title, description, children, actions }: {
  title: string; description: string; actions?: ReactNode;
  children: (ctx: { tenantId: string; setup: MaintenanceSetup }) => ReactNode;
}) {
  const tenant = useTenantId();
  const setup = useMaintenanceSetup(tenant.data);
  const { search } = useLocation();
  // Le travail des collègues arrive à l'écran sans recharger la page (relectures regroupées : maintenance-refresh).
  useRealtimeInvalidation();
  useTabsInView(`${search}|${Boolean(setup.data)}`);
  return <PageShell>
    <Breadcrumb items={[{ label: tr("maintenance:messages.stocks") }, { label: tr("maintenance:messages.maintenance"), href: "/maintenance" }, { label: title }]} />
    <GuidanceBanner title={title} description={description} />
    <PageHeader title={title} actions={<div className="flex items-center gap-2">
      <Badge variant="outline">{tr("maintenance:common.en_developpement")}</Badge>{actions}
    </div>} />
    {tenant.isPending || setup.isPending
      ? <p className="text-sm text-muted-foreground">{tr("maintenance:common.chargement")}</p>
      : setup.data && tenant.data
        ? <>
          {setup.error && <p role="alert" className="text-sm text-destructive">{setup.error.message}</p>}
          {children({ tenantId: tenant.data, setup: setup.data })}
        </>
        : setup.error ? <p role="alert" className="text-sm text-destructive">{setup.error.message}</p> : null}
  </PageShell>;
}

/**
 * Échec du chargement d'une liste ou d'un bloc : le message de la base et « Réessayer ». Les lignes déjà chargées
 * restent à l'écran : seule cette ligne signale que la dernière lecture a échoué.
 */
export function LoadError({ query, className }: {
  query: { error: Error | null; refetch?: () => unknown; isFetching?: boolean }; className?: string;
}) {
  if (!query.error) return null;
  return <div role="alert" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-destructive", className)}>
    <span className="font-medium">{tr("maintenance:common.load_failed")}</span>
    <span>{query.error.message}</span>
    {query.refetch && <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={query.isFetching}
      onClick={() => { void query.refetch!(); }}>{tr("maintenance:common.retry")}</Button>}
  </div>;
}

export function FieldSelect({ id, label, value, onChange, options, placeholder, disabled }: {
  id: string; label: string; value: string; onChange: (value: string) => void;
  /** `group` : options voisines du même groupe réunies sous un titre. */
  options: { value: string; label: string; group?: string }[]; placeholder?: string; disabled?: boolean;
}) {
  const groups = [...new Set(options.map((o) => o.group))];
  const list = (group?: string) => options.filter((o) => o.group === group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
  return <div className="space-y-1">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {groups.map((g) => (g ? <optgroup key={g} label={g}>{list(g)}</optgroup> : list(g)))}
    </select>
  </div>;
}

export const formatHours = (n: number) => `${formatNumber(Number(n), { maximumFractionDigits: 2 })} h`;
export const formatQuantity = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 3 });
export const formatMoney = (n: number) =>
  formatNumber(Number(n), { maximumFractionDigits: 0 });
export const formatDate = (iso: string | null | undefined) => (iso ? formatLocaleDate(iso) : "—");
export const formatMoment = (iso: string) => formatDateTime(iso);

/** Avertit quand la base a borné une liste (V403) : les chiffres de l'écran ne portent alors que sur les lignes reçues. */
export function ListTruncated({ lists }: { lists: ({ rows: unknown[]; total: number } | undefined)[] }) {
  const cut = lists.find((l) => l && l.total > l.rows.length);
  if (!cut) return null;
  return <p className="text-xs text-muted-foreground" data-testid="eam-list-truncated">
    {tr("maintenance:tpl.list_truncated", { shown: cut.rows.length, total: cut.total })}</p>;
}
