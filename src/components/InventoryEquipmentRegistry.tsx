import { useId, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { InventoryEquipmentActionDialog } from "@/components/InventoryEquipmentActionDialog";
import { useEquipmentDetail, useEquipmentList } from "@/hooks/use-inventory-equipment";
import { printDocumentPDF } from "@/lib/document-pdf";
import { restoreFocus } from "@/lib/focus-return";
import { equipmentQuantity, type Equipment, type EquipmentAction, type EquipmentDetail, type EquipmentEvent } from "@/lib/inventory-equipment";
import { equipmentCustodyDocument, holderText } from "@/lib/inventory-equipment-print";

type Datum = [label: string, value?: string | null];
type BeginAction = (event: MouseEvent<HTMLButtonElement>, action: EquipmentAction, unit?: Equipment) => void;

function Facts({ values }: { values: Datum[] }) {
  return <dl className="grid gap-3 text-sm sm:grid-cols-2">
    {values.filter(([, value]) => Boolean(value)).map(([label, value]) => <div key={label} className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt><dd className="whitespace-pre-wrap break-words font-medium">{value}</dd>
    </div>)}
  </dl>;
}

function ReadError({ error, retry }: { error: Error | null; retry: () => void }) {
  const { t } = useTranslation("common", { keyPrefix: "equipment" });
  return <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-2">
    <span>{t("error")} {error && error.message !== "equipment_scope_mismatch" && error.message}</span>
    <Button variant="outline" size="sm" onClick={retry}>{t("retry")}</Button>
  </AlertDescription></Alert>;
}

function HistoryEntry({ event }: { event: EquipmentEvent }) {
  const { t, i18n } = useTranslation("common", { keyPrefix: "equipment" });
  const canPrint = event.action === "handover" || event.action === "reassign" || event.action === "return";
  const print = () => {
    const document = equipmentCustodyDocument(event, t, i18n.language);
    if (document) void printDocumentPDF(document);
  };
  return <li className="space-y-3 rounded-lg border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h5 className="font-semibold">{t(`event.${event.action}`)} · <time dateTime={event.occurred_on}>{event.occurred_on}</time></h5>
      {canPrint && <Button variant="outline" size="sm" onClick={print}>{t("print")}</Button>}
    </div>
    <Facts values={[
      [t("actor"), event.actor_name],
      [t("holder"), event.holder && holderText(event.holder, t)],
      [t("previousHolder"), event.action === "reassign" && event.previous_holder ? holderText(event.previous_holder, t) : null],
      [t("due"), event.due_on],
      [t("conditionLabel"), t(`condition.${event.condition}`)],
      [t("location"), event.location],
      [t("accessories"), event.accessories],
      [t("reason"), event.reason],
      [t("physical.receipt"), event.transfer_id],
      [t("physical.postedOn"), event.transfer_date],
      [t("physical.from"), event.from_warehouse_label],
      [t("physical.to"), event.to_warehouse_label],
      [t("name"), event.equipment_snapshot.name],
    ]} />
  </li>;
}

function EquipmentDetails({ detail, begin, reloadRequired }: { detail: EquipmentDetail; begin: BeginAction; reloadRequired: boolean }) {
  const { t, i18n } = useTranslation("common", { keyPrefix: "equipment" });
  const { equipment: unit, permissions, events } = detail;
  const current = unit.current_custody;
  const canMove = unit.origin !== "stock" || unit.warehouse_id === unit.park_id || permissions.transfer;

  const controls: EquipmentAction[] = ["save"];
  if (unit.condition === "serviceable") {
    if (current) controls.push("reassign");
    else if (canMove) controls.push("handover");
  }
  if (current) controls.push("return");
  controls.push("inspect");

  return <div className="mt-5 space-y-6">
    <div className="flex flex-wrap gap-2 text-sm">
      <Badge variant={unit.availability === "blocked" ? "destructive" : "secondary"}>{t(`availability.${unit.availability}`)}</Badge>
      <Badge variant="outline">{t(`condition.${unit.condition}`)}</Badge>
    </div>
    <Facts values={[
      [t("code"), unit.code], [t("serial"), unit.manufacturer_serial], [t("model"), unit.model], [t("originLabel"), t(`origin.${unit.origin}`)],
      [t("article"), unit.item_code && [unit.item_code, unit.item_name].filter(Boolean).join(" · ")],
      [t("asset"), unit.asset_code], [t("quantity"), equipmentQuantity(unit, i18n.language)],
      [t("warehouse"), unit.warehouse_label], [t("park"), unit.park_label], [t("location"), unit.location], [t("accessories"), unit.accessories],
      [t("holder"), current && holderText(current.holder, t)], [t("due"), current?.due_on],
    ]} />
    {permissions.assign && !reloadRequired && <div className="flex flex-wrap gap-2">
      {controls.map((action) => <Button key={action} size="sm" variant={action === "handover" || action === "return" ? "default" : "outline"}
        onClick={(event) => begin(event, action, unit)}>{t(`action.${action}`)}</Button>)}
    </div>}
    <section className="space-y-3">
      <h4 className="text-base font-semibold">{t("journal")}</h4>
      {events.length === 0 ? <p className="text-sm text-muted-foreground">{t("noEvents")}</p>
        : <ol className="space-y-3">{events.map((event) => <HistoryEntry key={event.id} event={event} />)}</ol>}
    </section>
  </div>;
}

export function InventoryEquipmentRegistry({ tenantId }: { tenantId: string }) {
  const { t, i18n } = useTranslation("common", { keyPrefix: "equipment" });
  const searchId = useId();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [operation, setOperation] = useState<{ action: EquipmentAction; unit?: Equipment } | null>(null);
  const [awaitingReload, setAwaitingReload] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const registryHeading = useRef<HTMLHeadingElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const detailTrigger = useRef<HTMLButtonElement>(null);
  const actionTrigger = useRef<HTMLButtonElement>(null);
  const register = useEquipmentList(tenantId);
  const detail = useEquipmentDetail(tenantId, selected);
  const reloadRequired = selected !== null && awaitingReload.includes(selected);
  const reloading = detail.isFetching || register.isFetching;
  const read = detail.data ?? register.data;
  const needle = search.trim().toLocaleLowerCase(i18n.language);
  const rows = register.data?.equipment.filter((unit) =>
    [unit.code, unit.name, unit.manufacturer_serial, unit.current_custody?.holder.name]
      .some((value) => value?.toLocaleLowerCase(i18n.language).includes(needle))) ?? [];

  const begin: BeginAction = (event, action, unit) => {
    actionTrigger.current = event.currentTarget;
    setSaved(false);
    setOperation({ action, unit });
  };

  async function reloadEquipment() {
    const [freshDetail, freshList] = await Promise.all([detail.refetch(), register.refetch()]);
    if (freshDetail.isError || freshList.isError || !freshDetail.data?.equipment) throw new Error("equipment_reload_failed");
    setAwaitingReload((ids) => ids.filter((id) => id !== selected));
    return freshDetail.data.equipment.version;
  }

  const retryReload = () => { void reloadEquipment().catch(() => undefined); };
  const columns = [t("name"), t("holder"), t("conditionLabel"), t("availabilityLabel")];

  return <section aria-labelledby={`${searchId}-heading`} className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={`${searchId}-heading`} ref={registryHeading} tabIndex={-1} className="text-lg font-semibold">{t("register")}</h2>
      {register.isSuccess && register.data.permissions.assign &&
        <Button size="sm" onClick={(event) => begin(event, "save")}>{t("new")}</Button>}
    </div>
    {saved && <p role="status" className="text-sm text-muted-foreground">{t("success")}</p>}
    {register.isError ? <ReadError error={register.error} retry={() => void register.refetch()} />
      : register.isPending ? <div role="status" aria-label={t("load")}><Skeleton className="h-28" /></div>
        : register.data.equipment.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p>
          : <>
            <div className="max-w-sm space-y-2">
              <Label htmlFor={searchId}>{t("search")}</Label>
              <Input id={searchId} type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
            </div>
            {rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("noMatches")}</p>
              : <Table aria-label={t("register")} mobileColumns={columns.map((label, index) => ({
                  label, ...(index === 0 ? { kind: "primary" as const, wide: true } : {}),
                }))}>
                <TableHeader><TableRow>{columns.map((label) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
                <TableBody>{rows.map((unit) => <TableRow key={unit.id}>
                  <TableCell>
                    <Button variant="link" size="sm" className="h-auto min-h-9 whitespace-normal break-words p-0 text-left"
                      aria-label={t("open", { name: unit.name })} onClick={(event) => {
                        detailTrigger.current = event.currentTarget;
                        setSaved(false);
                        setSelected(unit.id);
                      }}>{unit.code} · {unit.name}</Button>
                  </TableCell>
                  <TableCell>{unit.current_custody ? holderText(unit.current_custody.holder, t) : "—"}</TableCell>
                  <TableCell>{t(`condition.${unit.condition}`)}</TableCell>
                  <TableCell><Badge variant={unit.availability === "blocked" ? "destructive" : "secondary"}>{t(`availability.${unit.availability}`)}</Badge></TableCell>
                </TableRow>)}</TableBody>
              </Table>}
          </>}
    <Sheet open={Boolean(selected)} onOpenChange={(open) => { if (!open) setSelected(null); }}>
      <SheetContent className="w-full sm:max-w-2xl" onCloseAutoFocus={(event) => {
        if (restoreFocus(detailTrigger.current, registryHeading.current)) event.preventDefault();
      }}>
        <SheetHeader className="pr-8">
          <SheetTitle ref={detailHeading} tabIndex={-1}>{detail.data?.equipment.name ?? t("detail")}</SheetTitle>
          <SheetDescription>{t("detailDescription")}</SheetDescription>
        </SheetHeader>
        {reloadRequired && <Alert className="mt-4"><AlertDescription className="flex flex-wrap items-center gap-2">
          {register.isError || detail.isError ? t("reloadFailed") : t("reloadRequired")}
          <Button size="sm" variant="outline" disabled={reloading} onClick={retryReload}>
            {reloading ? t("reloading") : t("reload")}
          </Button>
        </AlertDescription></Alert>}
        {detail.isError ? !reloadRequired && <ReadError error={detail.error} retry={() => void detail.refetch()} />
          : detail.isPending ? <div role="status" aria-label={t("detailLoad")}><Skeleton className="mt-4 h-24" /></div>
            : detail.data && <EquipmentDetails detail={detail.data} begin={begin} reloadRequired={reloadRequired} />}
      </SheetContent>
    </Sheet>
    {operation && read && <InventoryEquipmentActionDialog tenantId={tenantId} today={read.today} {...operation}
      canTransfer={read.permissions.transfer} canLinkAsset={read.permissions.link_asset} returnFocusRef={actionTrigger}
      fallbackFocusRef={operation.unit ? detailHeading : registryHeading}
      onClose={(mustReload) => {
        const id = operation.unit?.id;
        if (mustReload && id) setAwaitingReload((ids) => ids.includes(id) ? ids : [...ids, id]);
        setOperation(null);
      }}
      onReload={reloadEquipment}
      onSaved={() => { setOperation(null); setSaved(true); }} />}
  </section>;
}
