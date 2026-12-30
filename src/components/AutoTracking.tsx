import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { formatDateTime } from "@/lib/locale-format";
import { needsAction, trackingReferences, type AutoTrackingStatus } from "@/lib/shipment-tracking";
import { cn } from "@/lib/utils";

/*
 * Suivi automatique des conteneurs (V656). Le dossier porte un bouton ; la source (compagnie maritime ou ShipsGo) se règle une fois dans
 * Paramètres → Achats internationaux. Les clés ne reviennent jamais à l'écran.
 */
const db = supabase as any;
const P = "/api/v1/procurement";
const TONE: Record<AutoTrackingStatus, string> = {
  waiting: "bg-muted text-muted-foreground", active: "bg-success/15 text-success", finished: "bg-success/15 text-success", stopped: "bg-muted text-muted-foreground",
  not_found: "bg-warning/15 text-warning", error: "bg-warning/15 text-warning", no_credit: "bg-destructive/10 text-destructive", refused: "bg-destructive/10 text-destructive",
};

export interface TrackingSource {
  code: string; label: string; needs_secret: boolean; signup_url: string; paid_per_shipment: boolean; has_key: boolean; enabled: boolean; blocked: boolean;
  last_success_at: string | null; last_error: string | null;
}
interface Tracking {
  id: string; import_file_id: string; provider_code: string; reference: string; status: AutoTrackingStatus; message: string | null; last_checked_at: string | null;
}

async function check<T>(p: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

function useTrackingSources(enabled: boolean) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["tracking-sources", tenantId],
    enabled: Boolean(tenantId) && enabled,
    queryFn: async (): Promise<TrackingSource[]> => isApiEnabled() ? apiGet<TrackingSource[]>(`${P}/tracking-sources`) : check<TrackingSource[]>(db.rpc("shipment_tracking_options")),
  });
}

/** Connaissement et conteneurs d'un dossier déjà ouvert : la commande ouvre le dossier avant que la compagnie ne donne le numéro. */
function ReferencesForm({ file, onClose }: { file: any; onClose?: () => void }) {
  const { t } = useTranslation("procurement");
  const qc = useQueryClient();
  const [bill, setBill] = useState<string>(file.bill_of_lading ?? "");
  const [containers, setContainers] = useState<string>(file.containers ?? "");
  const save = useMutation({
    mutationFn: async () => {
      const values = { bill_of_lading: bill.trim() || null, containers: containers.trim() || null };
      if (isApiEnabled()) return apiPatch(`${P}/import-files/${file.id}`, values);
      // Une ligne lue en retour : les droits refusent une écriture sans erreur.
      return check(db.from("import_files").update(values).eq("id", file.id).select("id").single());
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["import-files"] }); toast.success(t("auto_tracking.references_saved")); onClose?.(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <form className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2" data-testid="tracking-references" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="space-y-1"><Label className="text-xs" htmlFor="trk-bill">{t("import_files.bill_of_lading_awb")}</Label>
        <Input id="trk-bill" className="h-8 text-xs w-full sm:w-44" value={bill} onChange={(e) => setBill(e.target.value)} /></div>
      <div className="space-y-1"><Label className="text-xs" htmlFor="trk-containers">{t("auto_tracking.containers")}</Label>
        <Input id="trk-containers" className="h-8 text-xs w-full sm:w-56" placeholder="CMAU1234567" value={containers} onChange={(e) => setContainers(e.target.value)} /></div>
      <Button size="sm" type="submit" variant="outline" className="h-8 text-xs" disabled={save.isPending || (!bill.trim() && !containers.trim())}>{t("auto_tracking.save_references")}</Button>
      {onClose && <Button size="sm" type="button" variant="ghost" className="h-8 text-xs" onClick={onClose}>{t("auto_tracking.cancel")}</Button>}
    </form>
  );
}

/** Barre du dossier : démarrer, lire maintenant, arrêter, et l'état de chaque référence suivie. */
export function AutoTrackingBar({ file, canEdit }: { file: any; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const qc = useQueryClient();
  const id = file.id as string;
  const sources = useTrackingSources(canEdit);
  const trackings = useQuery({
    queryKey: ["shipment-trackings", id],
    queryFn: async (): Promise<Tracking[]> => isApiEnabled() ? (await apiGet<Tracking[]>(`${P}/trackings`)).filter((x) => x.import_file_id === id)
      : check<Tracking[]>(db.from("shipment_trackings").select("*").eq("import_file_id", id).order("created_at").order("reference")),
  });
  const [provider, setProvider] = useState("");
  const [editing, setEditing] = useState(false);
  const run = useMutation({
    mutationFn: async (action: "start" | "refresh" | "stop") => {
      if (isApiEnabled()) return apiPost(`${P}/import-files/${id}/tracking${action === "start" ? "" : `/${action}`}`, action === "start" ? { provider: provider || null } : {});
      await check(db.rpc(`shipment_tracking_${action}`, { _import_file: id, ...(action === "start" ? { _provider: provider || null } : {}) }));
      // Lecture immédiate : si la fonction ne répond pas, le passage périodique prendra le relais.
      if (action !== "stop") await db.functions.invoke("shipment-tracking", { body: { import_file_id: id } });
      return null;
    },
    onSuccess: (_r, action) => {
      for (const k of ["shipment-trackings", "shipment-timeline", "tracking-status", "import-files", "shipment-events", "tracking-sources"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(t(`auto_tracking.done_${action}`));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = trackings.data ?? [];
  const live = rows.filter((r) => r.status !== "stopped");
  const ready = (sources.data ?? []).filter((s) => s.enabled && !s.blocked);
  const references = trackingReferences(file);
  if (!canEdit && rows.length === 0) return null;
  const running = live.some((r) => r.status !== "finished");
  const editable = canEdit && !running && !["allocated", "closed"].includes(file.status);
  const problem = live.some((r) => needsAction(r.status));
  return (
    <div className="rounded-md border border-border p-2 space-y-2 text-xs" data-testid="auto-tracking">
      {live.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2" data-testid="auto-tracking-row">
          <span className={cn("px-1.5 py-0.5 rounded text-[11px]", TONE[r.status])}>{t(`auto_tracking.status_${r.status}`)}</span>
          <span className="font-medium break-all">{r.reference}</span>
          <span className="text-muted-foreground">{sources.data?.find((s) => s.code === r.provider_code)?.label ?? r.provider_code}
            {r.last_checked_at ? ` · ${t("auto_tracking.last_read", { at: formatDateTime(r.last_checked_at) })}` : ""}</span>
          {r.status === "active" && r.message && <span className="text-warning basis-full">{r.message}</span>}
          {needsAction(r.status) && <span className="text-muted-foreground basis-full">{t(`auto_tracking.help_${r.status}`)}</span>}
        </div>
      ))}
      {editable && (references === 0 || editing) && <ReferencesForm key={id} file={file} onClose={editing ? () => setEditing(false) : undefined} />}
      {canEdit && sources.isSuccess && (
        <div className="flex flex-wrap items-center gap-2">
          {!running && ready.length > 0 && (
            <>
              {ready.length > 1 && <select aria-label={t("auto_tracking.source")} className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs" value={provider} onChange={(e) => setProvider(e.target.value)}>
                <option value="">{t("auto_tracking.source_auto")}</option>{ready.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}</select>}
              <Button size="sm" variant={live.length > 0 ? "outline" : "default"} className="h-8 text-xs" disabled={references === 0 || run.isPending} data-testid="auto-tracking-start" onClick={() => run.mutate("start")}>
                {run.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{live.length > 0 ? t("auto_tracking.retry") : t("auto_tracking.start")}</Button>
              <span className="text-muted-foreground">{references === 0 ? t("auto_tracking.needs_reference")
                : live.length === 0 && ready.some((s) => s.paid_per_shipment && (!provider || s.code === provider)) ? t("auto_tracking.cost", { count: references }) : ""}</span>
            </>
          )}
          {running && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={run.isPending} data-testid="auto-tracking-refresh" onClick={() => run.mutate(problem ? "start" : "refresh")}>
            {run.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{problem ? t("auto_tracking.retry") : t("auto_tracking.refresh")}</Button>}
          {running && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={run.isPending} data-testid="auto-tracking-stop" onClick={() => run.mutate("stop")}>{t("auto_tracking.stop")}</Button>}
          {editable && references > 0 && !editing && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setEditing(true)}>{t("auto_tracking.edit_references")}</Button>}
          {ready.length === 0 && !running && <span className="text-muted-foreground">{t("auto_tracking.no_source")}{" "}
            <Link className="underline text-primary" to="/procurement/settings?tab=international">{t("auto_tracking.open_settings")}</Link></span>}
        </div>
      )}
    </div>
  );
}

function SourceRow({ source }: { source: TrackingSource }) {
  const { t } = useTranslation("procurement");
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [secret, setSecret] = useState("");
  const save = useMutation({
    mutationFn: async (v: { enabled: boolean; api_key: string | null; api_secret: string | null }) => isApiEnabled() ? apiPut(`${P}/tracking-sources/${source.code}`, v)
      : check(db.rpc("shipment_tracking_source_save", { _provider: source.code, _enabled: v.enabled, _api_key: v.api_key, _api_secret: v.api_secret })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["tracking-sources"] }); setApiKey(""); setSecret(""); setOpen(false); toast.success(t("auto_tracking.source_saved", { source: source.label })); },
    onError: (e: Error) => toast.error(e.message),
  });
  const state = source.blocked ? "blocked" : source.enabled ? "ready" : "off";
  const id = `trk-src-${source.code}`;
  return (
    <li className="border-t border-border/50 py-2 space-y-2" data-testid={`tracking-source-${source.code}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{source.label}</span>
        <span className={cn("px-1.5 py-0.5 rounded text-[11px]", state === "ready" ? TONE.active : state === "blocked" ? TONE.refused : TONE.waiting)}>{t(`auto_tracking.source_${state}`)}</span>
        {source.paid_per_shipment && <span className="text-muted-foreground">{t("auto_tracking.paid")}</span>}
        {source.last_success_at && <span className="text-muted-foreground">{t("auto_tracking.last_read", { at: formatDateTime(source.last_success_at) })}</span>}
        <span className="ml-auto flex gap-2">
          {source.has_key && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={save.isPending} onClick={() => save.mutate({ enabled: !source.enabled, api_key: null, api_secret: null })}>
            {source.enabled ? t("auto_tracking.disable") : t("auto_tracking.enable")}</Button>}
          <Button size="sm" variant="outline" className="h-8 text-xs" aria-expanded={open} onClick={() => setOpen(!open)}>{source.has_key ? t("auto_tracking.change_key") : t("auto_tracking.connect")}</Button>
        </span>
      </div>
      {open && (
        <form className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ enabled: true, api_key: apiKey || null, api_secret: secret || null }); }}>
          <div className="space-y-1"><Label className="text-xs" htmlFor={`${id}-key`}>{t("auto_tracking.key")}</Label>
            <Input id={`${id}-key`} type="password" autoComplete="off" className="h-8 text-xs w-full sm:w-56" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></div>
          {source.needs_secret && <div className="space-y-1"><Label className="text-xs" htmlFor={`${id}-secret`}>{t("auto_tracking.secret")}</Label>
            <Input id={`${id}-secret`} type="password" autoComplete="off" className="h-8 text-xs w-full sm:w-56" value={secret} onChange={(e) => setSecret(e.target.value)} /></div>}
          <Button size="sm" type="submit" className="h-8 text-xs" disabled={save.isPending || !apiKey || (source.needs_secret && !secret)}>{t("auto_tracking.save_and_enable")}</Button>
          <a className="underline text-primary self-center" href={source.signup_url} target="_blank" rel="noopener noreferrer">{t("auto_tracking.get_key", { source: source.label })}</a>
        </form>
      )}
    </li>
  );
}

/** Réglage des sources : Paramètres → Achats internationaux. */
export function TrackingSources({ settings, canSettings, onSave }: { settings: any; canSettings: boolean; onSave: (v: Record<string, unknown>) => void }) {
  const { t } = useTranslation("procurement");
  const sources = useTrackingSources(canSettings);
  if (!canSettings) return null;
  const hours = Number(settings.tracking_refresh_hours ?? 6);
  return (
    <section className="space-y-2 border-t border-border pt-2" data-testid="tracking-sources">
      <p className="font-medium">{t("auto_tracking.title")}</p>
      <p className="text-muted-foreground">{t("auto_tracking.intro")}</p>
      <ul>{(sources.data ?? []).map((s) => <SourceRow key={s.code} source={s} />)}</ul>
      <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-end gap-3">
        <div className="space-y-1"><Label className="text-xs" htmlFor="trk-hours">{t("auto_tracking.frequency")}</Label>
          <select id="trk-hours" className="min-w-0 max-w-full h-8 px-2 rounded-md border border-input bg-background text-xs w-full sm:w-auto" value={hours} onChange={(e) => onSave({ tracking_refresh_hours: Number(e.target.value) })}>
            {[...new Set([3, 6, 12, 24, 48, hours])].sort((a, b) => a - b).map((h) => <option key={h} value={h}>{t("auto_tracking.every_hours", { hours: h })}</option>)}</select></div>
        <label className="min-h-11 flex items-center gap-2"><input type="checkbox" checked={Boolean(settings.tracking_auto_start)}
          onChange={(e) => onSave({ tracking_auto_start: e.target.checked })} />{t("auto_tracking.auto_start")}</label>
      </div>
    </section>
  );
}
