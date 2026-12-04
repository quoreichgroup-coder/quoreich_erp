import { useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { equipmentResultUncertain, equipmentStateConflict, useEquipmentMutation, useEquipmentOptions } from "@/hooks/use-inventory-equipment";
import { restoreFocus } from "@/lib/focus-return";
import { equipmentQuantity, type Equipment, type EquipmentAction, type EquipmentCondition, type EquipmentOrigin } from "@/lib/inventory-equipment";

type Choice = { value: string; label: string };
type Fields = {
  name: string; code: string; manufacturer_serial: string; model: string;
  origin: EquipmentOrigin | ""; item_id: string; asset_id: string; base_quantity: string; park_id: string; warehouse_id: string;
  condition: EquipmentCondition; occurred_on: string; due_on: string; location: string; accessories: string; reason: string;
  holder_kind: "person" | "service"; holder_name: string; holder_profile_id: string;
};

function initialFields(unit: Equipment | undefined, today: string): Fields {
  return {
    name: unit?.name ?? "", code: "", manufacturer_serial: unit?.manufacturer_serial ?? "", model: unit?.model ?? "",
    origin: "", item_id: "", asset_id: "", base_quantity: "", park_id: "", warehouse_id: "",
    condition: unit?.condition ?? "serviceable", occurred_on: today, due_on: "", location: unit?.location ?? "",
    accessories: unit?.accessories ?? "", reason: "", holder_kind: "person", holder_name: "", holder_profile_id: "",
  };
}

function Field({ label, id, children, help }: { label: string; id: string; children: ReactNode; help?: string }) {
  return <div className="min-w-0 space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {help && <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>}
  </div>;
}

function ChoiceField({ id, label, value, onChange, choices, placeholder }: {
  id: string; label: string; value: string; onChange: (value: string) => void; choices: Choice[]; placeholder: string;
}) {
  return <Field label={label} id={id}>
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{choices.map((entry) => <SelectItem key={entry.value} value={entry.value}>{entry.label}</SelectItem>)}</SelectContent>
    </Select>
  </Field>;
}

const refChoices = (rows: { id: string; code?: string; name: string }[]): Choice[] =>
  rows.map((row) => ({ value: row.id, label: row.code ? `${row.code} · ${row.name}` : row.name }));

function requestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

function requestData(fields: Fields, action: EquipmentAction, unit: Equipment | undefined, baseUnit: string | undefined, destination: boolean) {
  const current = unit ? { id: unit.id, expected_version: unit.version } : {};
  const text = (value: string) => value.trim() || null;
  if (action === "save") {
    const metadata = { name: fields.name.trim(), manufacturer_serial: text(fields.manufacturer_serial), model: text(fields.model) };
    if (unit) return { ...current, ...metadata };
    return {
      ...metadata,
      code: text(fields.code), origin: fields.origin, condition: fields.condition,
      location: text(fields.location), accessories: text(fields.accessories), item_id: fields.item_id || null,
      ...(fields.origin === "capitalized" ? { asset_id: fields.asset_id || null } : {}),
      ...(fields.origin === "stock" ? {
        base_quantity: fields.base_quantity.trim().replace(",", "."),
        base_unit: baseUnit, warehouse_id: fields.warehouse_id, park_id: fields.park_id,
      } : {}),
    };
  }
  return {
    ...current, occurred_on: fields.occurred_on, condition: fields.condition,
    location: fields.location.trim(), accessories: text(fields.accessories), reason: fields.reason.trim(),
    ...(action === "handover" || action === "reassign" ? {
      holder_kind: fields.holder_kind, holder_name: fields.holder_name.trim(), due_on: fields.due_on || null,
      holder_profile_id: fields.holder_kind === "person" ? fields.holder_profile_id || null : null,
    } : {}),
    ...(destination && fields.warehouse_id ? { warehouse_id: fields.warehouse_id } : {}),
  };
}

export function InventoryEquipmentActionDialog({ action, unit, tenantId, today, canTransfer, canLinkAsset, returnFocusRef, fallbackFocusRef, onClose, onReload, onSaved }: {
  action: EquipmentAction; unit?: Equipment; tenantId: string; today: string;
  canTransfer: boolean; canLinkAsset: boolean;
  returnFocusRef: RefObject<HTMLButtonElement | null>; fallbackFocusRef: RefObject<HTMLElement | null>;
  onClose: (reloadRequired: boolean) => void; onReload: () => Promise<number>; onSaved: () => void;
}) {
  const { t, i18n } = useTranslation("common", { keyPrefix: "equipment" });
  const id = useId();
  const [fields, setFields] = useState(() => initialFields(unit, today));
  const attempt = useRef<{ key: string; data: Record<string, unknown> } | null>(null);
  const mutation = useEquipmentMutation(tenantId);
  const [reloading, setReloading] = useState(false);
  const [reloadFailed, setReloadFailed] = useState(false);
  const [checkedRefusal, setCheckedRefusal] = useState<Error | null>(null);
  const conflict = Boolean(unit && equipmentStateConflict(mutation.error) && mutation.error !== checkedRefusal);
  const uncertain = mutation.isError && equipmentResultUncertain(mutation.error);
  const creating = action === "save" && !unit;
  const assigning = action === "handover" || action === "reassign";
  const stock = creating ? fields.origin === "stock" : unit?.origin === "stock";
  const inPark = stock && unit?.warehouse_id === unit?.park_id && Boolean(unit?.park_id);
  const mayRelease = inPark && fields.condition === "serviceable" && (
    action === "return" || (action === "inspect" && !unit?.current_custody && canTransfer)
  );
  const needsTransfer = stock && ((!inPark && (action === "handover" || (action === "inspect" && fields.condition !== "serviceable")))
    || (action === "return" && fields.condition === "serviceable"));
  const needsOptions = creating || assigning || (stock && (action === "inspect" || action === "return"));
  const options = useEquipmentOptions(tenantId, needsOptions);
  const source = options.data?.options;
  const parks = source?.warehouses.filter((warehouse) => warehouse.purpose === "equipment_custody") ?? [];
  const storage = source?.warehouses.filter((warehouse) => warehouse.purpose === "stock") ?? [];
  const selectedItem = source?.items.find((item) => item.id === fields.item_id);
  const stockRegistrationValid = !creating || !stock || (
    !!selectedItem && !!fields.warehouse_id && !!fields.park_id && (fields.condition === "serviceable" || fields.warehouse_id === fields.park_id)
  );
  const conditions: EquipmentCondition[] = assigning ? ["serviceable"] : ["serviceable", "damaged", "unserviceable"];
  const title = creating ? t("new") : t(`action.${action}`);
  const busy = mutation.isPending || reloading;
  const waitingOptions = needsOptions && options.fetchStatus === "fetching" && !source;
  const optionsFailed = needsOptions && options.isError;
  const blocked = !stockRegistrationValid || (creating && !fields.origin)
    || (needsTransfer && !canTransfer) || (mayRelease && action === "return" && !fields.warehouse_id);
  const canSubmit = !busy && !conflict && (uncertain || (!waitingOptions && !optionsFailed && !blocked));
  const close = () => { if (!busy) onClose(conflict); };

  async function reload() {
    setReloading(true);
    setReloadFailed(false);
    try {
      const currentVersion = await onReload();
      if (currentVersion !== unit?.version) onClose(false);
      else setCheckedRefusal(mutation.error);
    } catch {
      setReloadFailed(true);
    } finally {
      setReloading(false);
    }
  }

  function set<K extends keyof Fields>(field: K, value: Fields[K]) {
    setFields((current) => ({ ...current, [field]: value }));
    if (mutation.isError && !uncertain) mutation.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    if (uncertain && attempt.current) {
      mutation.mutate({ action, data: attempt.current.data }, { onSuccess: onSaved });
      return;
    }
    const data = requestData(fields, action, unit, selectedItem?.unit, Boolean(mayRelease));
    const key = JSON.stringify(data);
    if (attempt.current?.key !== key) attempt.current = { key, data: { ...data, request_id: requestId() } };
    mutation.mutate({ action, data: attempt.current.data }, { onSuccess: onSaved });
  }

  function input(field: keyof Fields, label: string, props: React.ComponentProps<typeof Input> = {}, help?: string) {
    const inputId = `${id}-${field}`;
    return <Field id={inputId} label={label} help={help}>
      <Input {...props} id={inputId} value={fields[field]} aria-describedby={help ? `${inputId}-help` : undefined}
        onChange={(event) => { if (!props.readOnly) set(field, event.target.value); }} />
    </Field>;
  }

  function select(field: keyof Fields, label: string, choices: Choice[], onChange?: (value: string) => void, optional?: string) {
    return <ChoiceField id={`${id}-${field}`} label={label} value={fields[field] || (optional ? "none" : "")}
      choices={optional ? [{ value: "none", label: optional }, ...choices] : choices} placeholder={t("choose")}
      onChange={(value) => (onChange ?? ((next: string) => set(field, next)))(value === "none" ? "" : value)} />;
  }

  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent returnFocusRef={returnFocusRef} onCloseAutoFocus={(event) => {
      if (restoreFocus(returnFocusRef.current, fallbackFocusRef.current)) event.preventDefault();
    }}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{unit ? t("actionDescription", { code: unit.code }) : t("newDescription")}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={submit}>
        {waitingOptions && <p role="status" className="text-sm text-muted-foreground">{t("optionsLoad")}</p>}
        {optionsFailed && <Alert variant="destructive"><AlertDescription>
          {t("error")} <Button type="button" variant="outline" size="sm" onClick={() => void options.refetch()}>{t("retry")}</Button>
        </AlertDescription></Alert>}
        <fieldset className="space-y-4" disabled={busy || conflict || uncertain || waitingOptions || optionsFailed}>
          {action === "save" && <>
            {input("name", t("name"), { required: true, maxLength: 160 })}
            <div className="grid gap-3 sm:grid-cols-2">
              {input("model", t("model"), { maxLength: 120 })}
              {input("manufacturer_serial", t("serial"), { maxLength: 120 })}
            </div>
            {creating && <>
              {input("code", t("code"), { maxLength: 64 }, t("codeHelp"))}
              {select("origin", t("originLabel"), (["administrative", "capitalized", ...(canTransfer ? ["stock"] : [])] as EquipmentOrigin[])
                .map((origin) => ({ value: origin, label: t(`origin.${origin}`) })), (origin) => {
                setFields((current) => ({ ...current, origin: origin as EquipmentOrigin, item_id: "", asset_id: "", park_id: "", warehouse_id: "" }));
              })}
              {select("item_id", t("article"), refChoices((source?.items ?? []).filter((item) => !stock || item.item_type === "stock")),
                undefined, stock ? undefined : t("noArticle"))}
              {fields.origin === "capitalized" && canLinkAsset && select("asset_id", t("asset"), refChoices(source?.assets ?? []), undefined, t("noAsset"))}
              {stock && <>
                {input("base_quantity", t("quantity"), { required: true, inputMode: "decimal", pattern: "[0-9]{1,16}([.,][0-9]{1,2})?" },
                  selectedItem ? t("physical.baseUnit", { unit: selectedItem.unit }) : t("physical.selectItem"))}
                {parks.length ? <>
                  {select("park_id", t("park"), refChoices(parks), (park) => {
                    const inStock = storage.some((warehouse) => warehouse.id === fields.warehouse_id);
                    setFields((current) => ({ ...current, park_id: park, warehouse_id: inStock ? current.warehouse_id : "" }));
                  })}
                  {select("warehouse_id", t("warehouse"), refChoices([...storage, ...parks.filter((park) => park.id === fields.park_id)]))}
                </> : <p className="text-sm text-muted-foreground">{t("physical.noParks")}</p>}
              </>}
            </>}
          </>}

          {action !== "save" && <>
            {unit && stock && <p className="text-sm">{t("quantity")} · {equipmentQuantity(unit, i18n.language)}</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {input("occurred_on", t("occurredOn"), { type: "date", required: true, max: today })}
              {assigning && input("due_on", t("due"), { type: "date", min: fields.occurred_on })}
            </div>
            {assigning && <>
              {select("holder_kind", t("holderKind"), ["person", "service"].map((value) => ({ value, label: t(`holderType.${value}`) })),
                (kind) => setFields((current) => ({ ...current, holder_kind: kind as Fields["holder_kind"], holder_profile_id: "" })))}
              {fields.holder_kind === "person" && Boolean(source?.people.length) &&
                select("holder_profile_id", t("profile"), refChoices(source?.people ?? []), (profile) => {
                  const person = source?.people.find((entry) => entry.id === profile);
                  setFields((current) => ({ ...current, holder_profile_id: profile, holder_name: person?.name ?? current.holder_name }));
                }, t("noProfile"))}
              {input("holder_name", t("holderName"), {
                required: true, maxLength: 160, readOnly: Boolean(fields.holder_profile_id),
              }, fields.holder_profile_id ? t("linkedName") : undefined)}
            </>}
          </>}

          {(creating || action !== "save") && <>
            {select("condition", t("conditionLabel"), conditions.map((condition) => ({ value: condition, label: t(`condition.${condition}`) })))}
            {input("location", t("location"), { required: !creating, maxLength: 160 })}
            {input("accessories", t("accessories"), { maxLength: 500 })}
          </>}
          {action !== "save" && <Field id={`${id}-reason`} label={t("reason")}>
            <Textarea id={`${id}-reason`} required maxLength={500} value={fields.reason}
              onChange={(event) => set("reason", event.target.value)} />
          </Field>}
          {mayRelease && canTransfer && select("warehouse_id", t("destination"), refChoices(storage),
            undefined, action === "inspect" ? t("keepPark") : undefined)}
          {needsTransfer && !canTransfer && <p className="text-sm text-muted-foreground">{t("physical.requiresTransfer")}</p>}
          {stock && action === "return" && fields.condition !== "serviceable" &&
            <p className="text-sm text-muted-foreground">{t("physical.damagedReturn")}</p>}
          {creating && stock && fields.condition !== "serviceable" && fields.warehouse_id !== fields.park_id &&
            <p className="text-sm text-muted-foreground">{t("physical.damagedReturn")}</p>}
        </fieldset>
        {mutation.isError && <Alert variant="destructive"><AlertDescription>
          {uncertain ? t("uncertain") : mutation.error.message}
        </AlertDescription></Alert>}
        {reloadFailed && <Alert variant="destructive"><AlertDescription>{t("reloadFailed")}</AlertDescription></Alert>}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>{t("cancel")}</Button>
          {conflict ? <Button type="button" disabled={busy} onClick={() => void reload()}>
            {reloading ? t("reloading") : t("reload")}
          </Button> : <Button type="submit" disabled={!canSubmit}>{busy ? t("saving") : uncertain ? t("retry") : t("save")}</Button>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
