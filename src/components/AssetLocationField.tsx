import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { AssetReadError } from "@/components/AssetReadError";
import { useAssetLocations, useSetAssetLocation } from "@/hooks/use-asset-locations";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { getFormatLocale } from "@/lib/locale-format";

const NEW_LOCATION = "__new_location__";

/** Existing company locations first; an optional new label is entered only once. */
export function AssetLocationField({ id, value, onChange, disabled = false }: {
  id: string; value: string; onChange: (value: string) => void; disabled?: boolean;
}) {
  const { t } = useTranslation("assets");
  const query = useAssetLocations();
  const [custom, setCustom] = useState(false);
  const options = [...new Set([...(query.data?.locations ?? []), ...(value && !custom ? [value] : [])])].sort((a, b) => a.localeCompare(b, getFormatLocale()));
  return <div className="min-w-0 space-y-2">
    <Label htmlFor={id} className="text-xs">{t("location.label")}</Label>
    <select id={id} className="h-10 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm" value={custom ? NEW_LOCATION : value}
      disabled={disabled || query.isLoading || query.isError} onChange={event => {
        const next = event.target.value;
        setCustom(next === NEW_LOCATION);
        onChange(next === NEW_LOCATION ? "" : next);
      }}>
      <option value="">{t("location.unknown")}</option>
      {options.map(location => <option key={location} value={location}>{location}</option>)}
      <option value={NEW_LOCATION}>{t("location.other")}</option>
    </select>
    {custom && <div className="space-y-1"><Label htmlFor={`${id}-new`} className="text-xs">{t("location.new_label")}</Label>
      <Input id={`${id}-new`} maxLength={160} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />
      <p className="text-xs text-muted-foreground">{t("location.reusable_hint")}</p></div>}
    {query.isLoading && <p className="text-xs text-muted-foreground">{t("location.loading")}</p>}
    {query.isError && <AssetReadError title={t("location.unavailable")} query={query} />}
  </div>;
}

export function AssetLocationEditor({ asset, canEdit }: { asset: { id: string; location: string | null; assigned_to?: string | null; status: string }; canEdit: boolean }) {
  return <AssetLocationEditorBody key={`${asset.id}:${asset.location ?? ""}:${asset.assigned_to ?? ""}`} asset={asset} canEdit={canEdit} />;
}

function AssetLocationEditorBody({ asset, canEdit }: { asset: { id: string; location: string | null; assigned_to?: string | null; status: string }; canEdit: boolean }) {
  const { t } = useTranslation("assets");
  const query = useAssetLocations();
  const save = useSetAssetLocation();
  const [location, setLocation] = useState(asset.location ?? "");
  const [assignedTo, setAssignedTo] = useState(asset.assigned_to ?? "");
  const [movementDate, setMovementDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  if (!canEdit || asset.status === "disposed") return <p className="text-xs break-words">{t("location.current", { location: asset.location || t("location.unknown") })}</p>;
  if (query.isError) return <AssetReadError title={t("location.unavailable")} query={query} />;
  if (query.isLoading) return <Skeleton className="h-20" />;
  if (query.data?.managed_asset_ids.includes(asset.id)) return <div className="space-y-1 text-xs">
    <p className="break-words">{t("location.current", { location: asset.location || t("location.unknown") })}</p>
    <p className="text-muted-foreground">{t("location.managed_as_equipment")}</p>
    <a className="text-primary underline" href="/inventory/transactions?tab=equipment">{t("location.equipment_link")}</a>
  </div>;
  return <section aria-label={t("location.section_label")} className="min-w-0 space-y-2 rounded-md border p-3">
    <AssetLocationField id={`asset-location-${asset.id}`} value={location} onChange={setLocation} disabled={save.isPending} />
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div className="space-y-1"><Label htmlFor={`asset-movement-date-${asset.id}`} className="text-xs">{t("location.movement_date")}</Label>
        <Input id={`asset-movement-date-${asset.id}`} type="date" value={movementDate} disabled={save.isPending} onChange={event => setMovementDate(event.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor={`asset-movement-reason-${asset.id}`} className="text-xs">{t("location.reason")}</Label>
        <Input id={`asset-movement-reason-${asset.id}`} maxLength={500} value={reason} disabled={save.isPending} onChange={event => setReason(event.target.value)} /></div>
    </div>
    <div className="space-y-1"><Label htmlFor={`asset-movement-assignee-${asset.id}`} className="text-xs">{t("location.assignee")}</Label>
      <Input id={`asset-movement-assignee-${asset.id}`} maxLength={160} value={assignedTo} disabled={save.isPending} onChange={event => setAssignedTo(event.target.value)} /></div>
    <Button size="sm" className="h-auto min-h-9 whitespace-normal" disabled={save.isPending || !movementDate || !reason.trim() || (location.trim() === (asset.location ?? "").trim() && assignedTo.trim() === (asset.assigned_to ?? "").trim()) || location.trim().length > 160 || assignedTo.trim().length > 160}
      onClick={() => save.mutate({ assetId: asset.id, location, assignedTo, movementDate, reason }, { onSuccess: () => { toast.success(t("location.saved")); setReason(""); }, onError: (error: Error) => toast.error(error.message) })}>
      {t("location.save")}
    </Button>
  </section>;
}
