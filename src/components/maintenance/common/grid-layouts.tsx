import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Columns3 } from "lucide-react";
import { toast } from "sonner";
import { moduleRpc } from "@/api/rpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Grid } from "@/components/maintenance/common/grid";
import { maintenanceAction } from "@/hooks/use-maintenance";
import { useTenantId } from "@/hooks/use-tenant";
import { appConfirm } from "@/lib/app-dialogs";
import { layoutKey, openingStep, readDefinition, sameDefinition, SYSTEM_LAYOUT, type GridLayout, type GridLayouts } from "@/lib/maintenance-layouts";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:layouts.${key}`, values);
type Form = { id?: string; version?: number; name: string; shared: boolean; isDefault: boolean };

/**
 * Bouton « Disposition » d'une liste (modèle SAP) : choisir une disposition, masquer des colonnes, enregistrer sous un
 * nom. La dernière choisie rouvre la liste, sur tout appareil. Sans réponse de la base, les colonnes se règlent quand même.
 */
export function GridLayoutMenu<T>({ grid }: { grid: Grid<T> }) {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const cache = useQueryClient();
  const key = ["maintenance-layouts", tenantId, grid.id];
  const query = useQuery({
    queryKey: key, enabled: Boolean(tenantId), retry: false, staleTime: 5 * 60_000,
    queryFn: async () => {
      const reply = await moduleRpc("maintenance", "maintenance", { _action: "read_layouts", _data: { list_id: grid.id, expected_tenant_id: tenantId } });
      if (reply.error) throw new Error(reply.error.message);
      return reply.data as GridLayouts | null;
    },
  });
  const layouts = query.data?.layouts ?? [];
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const write = useMutation({
    mutationFn: async ({ action, data }: { action: "save_layout" | "delete_layout" | "choose_layout"; data: Record<string, unknown> }) =>
      await maintenanceAction(tenantId!, action, data) as { layout?: GridLayout },
    onError: (e: Error) => { toast.error(e.message); },
    onSettled: () => cache.invalidateQueries({ queryKey: key }),
  });

  // Une seule fois par ouverture de la liste : ensuite, c'est l'utilisateur qui change de disposition.
  const opened = useRef(false);
  const { applyLayout, layout: local, definition: current } = grid;
  useEffect(() => {
    if (opened.current || !query.data?.layouts) return;
    opened.current = true;
    const opening = query.data.layouts.find((l) => l.id === query.data?.opening_id) ?? null;
    const wanted = opening ? readDefinition(opening.definition) : SYSTEM_LAYOUT;
    const step = openingStep(local, !sameDefinition({ ...current, filters: {} }, SYSTEM_LAYOUT), layoutKey(opening));
    if (step === "apply") applyLayout(wanted, layoutKey(opening));
    else if (step === "filters") applyLayout({ ...current, filters: wanted.filters }, layoutKey(opening));
  }, [query.data, applyLayout, local, current]);

  const active = layouts.find((l) => layoutKey(l) === grid.layout) ?? null;
  const changed = !sameDefinition(current, active ? readDefinition(active.definition) : SYSTEM_LAYOUT);
  const mayWrite = active !== null && (!active.public || query.data?.can_publish === true);
  const pick = (next: GridLayout | null) => {
    applyLayout(next ? readDefinition(next.definition) : SYSTEM_LAYOUT, layoutKey(next));
    if ((next?.id ?? null) !== (query.data?.opening_id ?? null) || !query.data?.chosen)
      write.mutate({ action: "choose_layout", data: { list_id: grid.id, layout_id: next?.id ?? null } });
  };
  /** Les filtres sans valeur (condition choisie, rien saisi) ne font pas partie de la disposition. */
  const definition = () => readDefinition(current);
  const update = async () => {
    const reply = await write.mutateAsync({ action: "save_layout", data: { id: active!.id, expected_version: active!.version, definition: definition() } }).catch(() => null);
    if (reply?.layout) { applyLayout(definition(), layoutKey(reply.layout)); toast.success(t("saved", { name: reply.layout.name })); }
  };
  const submit = async () => {
    const f = form!;
    const reply = await write.mutateAsync({ action: "save_layout", data: f.id
      ? { id: f.id, expected_version: f.version, name: f.name.trim(), ...(f.shared ? { is_default: f.isDefault } : {}) }
      : { list_id: grid.id, name: f.name.trim(), public: f.shared, is_default: f.shared && f.isDefault, definition: definition() } }).catch(() => null);
    if (!reply?.layout) return;
    applyLayout(f.id ? current : definition(), layoutKey(reply.layout));
    if (!f.id) write.mutate({ action: "choose_layout", data: { list_id: grid.id, layout_id: reply.layout.id } });
    toast.success(t("saved", { name: reply.layout.name }));
    setForm(null);
  };
  const remove = async () => {
    if (!active || !await appConfirm(t(active.public ? "confirm_delete_shared" : "confirm_delete", { name: active.name }))) return;
    const reply = await write.mutateAsync({ action: "delete_layout", data: { id: active.id, expected_version: active.version } }).catch(() => null);
    if (reply) { applyLayout(SYSTEM_LAYOUT, ""); toast.success(t("deleted")); }
  };

  const row = "flex min-h-8 cursor-pointer items-center gap-2 max-md:min-h-11";
  const choice = (l: GridLayout | null, label: string, hint?: string) => <label key={l?.id ?? "system"} className={row}>
    <input type="radio" name={`grid-layout-${grid.id}`} checked={(active?.id ?? null) === (l?.id ?? null)} onChange={() => pick(l)} />
    <span className="min-w-0 break-words">{label}{hint && <span className="text-xs text-muted-foreground"> · {hint}</span>}</span></label>;
  const mine = layouts.filter((l) => !l.public), shared = layouts.filter((l) => l.public);
  const hideable = grid.allColumns.filter((c) => !c.pin);

  return <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setForm(null); }}>
    <PopoverTrigger asChild>
      <Button type="button" size="sm" variant="outline" className="h-7 max-w-full text-xs max-md:min-h-11" data-testid={`grid-layout-${grid.id}`}>
        <Columns3 className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{t("button", { name: active?.name ?? t("system") })}{changed ? ` ${t("changed")}` : ""}</span>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" className="max-h-[min(36rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-y-auto p-3 text-sm" data-testid={`grid-layout-menu-${grid.id}`}>
      {form ? <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor={`grid-layout-name-${grid.id}`}>{t("name")} *</Label>
          <Input id={`grid-layout-name-${grid.id}`} value={form.name} maxLength={60} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
        {!form.id && query.data?.can_publish && <label className={row}><input type="checkbox" className="rounded border-input" checked={form.shared}
          onChange={(e) => setForm({ ...form, shared: e.target.checked })} />{t("share")}</label>}
        {form.shared && <label className={row}><input type="checkbox" className="rounded border-input" checked={form.isDefault}
          onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />{t("default")}</label>}
        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setForm(null)}>{tr("maintenance:forms.annuler")}</Button>
          <Button type="button" size="sm" disabled={!form.name.trim() || write.isPending} onClick={() => { void submit(); }}>{tr("maintenance:messages.enregistrer")}</Button>
        </div>
      </div> : <>
        <fieldset><legend className="mb-1 font-medium">{t("title")}</legend>
          {choice(null, t("system"))}
          {shared.map((l) => choice(l, l.name, l.is_default ? t("shared_default") : t("shared")))}
          {mine.map((l) => choice(l, l.name))}
          {query.error && <p role="alert" className="text-xs text-destructive">{query.error.message}</p>}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          {changed && mayWrite && <Button type="button" size="sm" disabled={write.isPending} onClick={() => { void update(); }}>{t("update")}</Button>}
          <Button type="button" size="sm" variant="outline" disabled={!query.data?.layouts || write.isPending}
            onClick={() => setForm({ name: "", shared: false, isDefault: false })}>{t("save_as")}</Button>
          {mayWrite && <Button type="button" size="sm" variant="outline" disabled={write.isPending}
            onClick={() => setForm({ id: active.id, version: active.version, name: active.name, shared: active.public, isDefault: active.is_default })}>{t("rename")}</Button>}
          {mayWrite && <Button type="button" size="sm" variant="ghost" className="text-destructive" disabled={write.isPending} onClick={() => { void remove(); }}>{t("delete")}</Button>}
        </div>
        <fieldset className="border-t pt-3"><legend className="sr-only">{t("columns")}</legend>
          <p className="mb-1 font-medium" aria-hidden="true">{t("columns")}</p>
          {hideable.map((c) => <label key={c.key} className={row}><input type="checkbox" className="rounded border-input" checked={!grid.hidden.includes(c.key)}
            disabled={c.kind === "primary"} onChange={(e) => grid.setHidden(c.key, !e.target.checked)} />{c.label}</label>)}
        </fieldset>
        <p className="text-xs text-muted-foreground">{t("scope")}</p>
      </>}
    </PopoverContent>
  </Popover>;
}
