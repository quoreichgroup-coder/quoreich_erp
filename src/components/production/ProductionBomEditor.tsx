import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatDateTime } from "@/lib/locale-format";
import { normalizeProductionQuantity, type ProductionBom, type ProductionBomLine, type ProductionContext } from "@/lib/production";

interface Props {
  bom: ProductionBom | null;
  context: ProductionContext;
  pending: boolean;
  onSave: (data: Record<string, unknown>) => void;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const editableLines = (lines: ProductionBomLine[]) => lines.map(line => ({ item_id: line.item_id, quantity: line.quantity }));

export function ProductionBomEditor({ bom, context, pending, onSave, onClose, onDirtyChange }: Props) {
  const { t } = useTranslation("production");
  const hintId = useId();
  const [item, setItem] = useState(bom?.item_id || "");
  const activeSites = context.sites.filter(site => site.active);
  const [site, setSite] = useState(bom?.site_id || (activeSites.length === 1 ? activeSites[0].id : ""));
  const [base, setBase] = useState(bom?.base_quantity || "1");
  const [lines, setLines] = useState<ProductionBomLine[]>(bom?.lines || [{ item_id: "", quantity: "1" }]);
  const eligible = (id: string) => context.items.some(value => value.id === id && value.status === "active"
    && value.item_type === "stock" && value.unit_active !== false);
  const linked = Boolean(bom?.lines.some(line => line.child_bom_id));
  const editable = context.can_manage && !pending && (!bom || (bom.state === "draft" && bom.is_latest !== false));
  const dirty = Boolean(bom && (base !== bom.base_quantity || JSON.stringify(editableLines(lines)) !== JSON.stringify(editableLines(bom.lines))));
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const valid = Boolean(item && site && eligible(item) && normalizeProductionQuantity(base)
    && lines.length > 0 && lines.length <= 500
    && lines.every(line => line.item_id !== item && eligible(line.item_id) && normalizeProductionQuantity(line.quantity)));
  const shownItems = context.items.filter(value => eligible(value.id) || value.id === item || lines.some(line => line.item_id === value.id));
  const itemLabel = (id: string) => {
    const value = context.items.find(candidate => candidate.id === id);
    return value ? `${value.code} · ${value.name}${eligible(id) ? "" : ` · ${t("unavailableItem")}`}` : id;
  };
  return <form className="min-w-0 space-y-4 rounded-md border p-4" onSubmit={event => {
    event.preventDefault();
    if (!editable || !valid) return;
    onSave({ ...(bom ? { id: bom.id, row_version: bom.row_version } : { site_id: site, item_id: item }),
      base_quantity: normalizeProductionQuantity(base),
      lines: lines.map(line => ({ item_id: line.item_id, quantity: normalizeProductionQuantity(line.quantity) })) });
  }}>
    <h2 className="font-semibold">{bom ? `${bom.code} · ${t("revision", { number: bom.revision })}` : t("newBom")}</h2>
    {bom?.source && <p className="text-sm text-muted-foreground">{t("sourceRevision", { code: bom.source.code, revision: bom.source.revision })}</p>}
    {bom?.replacement && <p className="text-sm text-muted-foreground">{t("replacementRevision", { code: bom.replacement.code,
      revision: bom.replacement.revision, date: bom.replacement.valid_from ? formatDate(bom.replacement.valid_from) : "—" })}</p>}
    {bom && <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      <div><dt className="text-muted-foreground">{t("status")}</dt><dd>{t(`state.${bom.state}`)}</dd></div>
      {bom.created_by_name && <div><dt className="text-muted-foreground">{t("preparedBy")}</dt><dd>{bom.created_by_name}</dd></div>}
      {bom.approved_by_name && <div><dt className="text-muted-foreground">{t("approvedBy")}</dt><dd>{bom.approved_by_name}</dd></div>}
      {bom.valid_from && <div><dt className="text-muted-foreground">{t("validFrom")}</dt><dd>{formatDate(bom.valid_from)}</dd></div>}
      {bom.valid_from && <div><dt className="text-muted-foreground">{t("validUntil")}</dt><dd>{bom.valid_until ? formatDate(bom.valid_until) : t("indefinite")}</dd></div>}
    </dl>}
    {bom?.is_latest === false && bom.state === "draft" && <p role="note" className="text-sm text-muted-foreground">{t("olderRevision")}</p>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      <label className="block min-w-0">{t("site")}<select className="block w-full min-w-0 rounded border bg-background p-2" required value={site}
        disabled={Boolean(bom) || !editable} onChange={event => setSite(event.target.value)}>
        <option value="">{t("chooseSite")}</option>{context.sites.filter(value => value.active || value.id === site)
          .map(value => <option key={value.id} value={value.id}>{value.code} · {value.name}</option>)}
      </select></label>
      <label className="block min-w-0">{t("product")}<select className="block w-full min-w-0 rounded border bg-background p-2" required value={item}
        disabled={Boolean(bom) || !editable} onChange={event => setItem(event.target.value)}>
        <option value="">{t("chooseProduct")}</option>{shownItems.filter(value => ["manufactured", "mixed"].includes(value.procurement_mode) || value.id === item)
          .map(value => <option key={value.id} value={value.id} disabled={!eligible(value.id)}>{itemLabel(value.id)}</option>)}
      </select></label>
      <label className="block min-w-0">{t("baseQuantity")} · {context.items.find(value => value.id === item)?.unit || t("noUnit")}
        <Input inputMode="decimal" value={base} disabled={!editable} aria-invalid={!normalizeProductionQuantity(base)}
          aria-describedby={hintId} onChange={event => setBase(event.target.value)} />
      </label>
    </div>
    <p className="text-sm text-muted-foreground">{t("inheritedHint")}</p>
    <p id={hintId} className="text-xs text-muted-foreground">{t("quantityHint")}</p>
    {linked && context.can_manage && bom?.state === "draft" && bom.is_latest !== false && <p role="note" className="text-sm text-muted-foreground">{t("linkedLinesHint")}</p>}
    <fieldset disabled={!editable || linked} className="space-y-3"><legend className="font-medium">{t("components")}</legend>
      {lines.map((line, index) => <div key={line.id ?? `new-${index}`} className="flex min-w-0 flex-wrap items-end gap-2">
        <label className="block min-w-0 flex-1 basis-full sm:basis-48">{t("component", { number: index + 1 })}
          <select className="block w-full min-w-0 rounded border bg-background p-2" value={line.item_id}
            onChange={event => setLines(lines.map((value, position) => position === index ? { ...value, item_id: event.target.value } : value))}>
            <option value="">{t("chooseItem")}</option>{shownItems.filter(value => value.id !== item)
              .map(value => <option key={value.id} value={value.id} disabled={!eligible(value.id)}>{itemLabel(value.id)}</option>)}
          </select>
        </label>
        <label className="block min-w-0 flex-1 basis-32">{t("quantity")} · {context.items.find(value => value.id === line.item_id)?.unit || t("noUnit")}
          <Input inputMode="decimal" value={line.quantity} aria-invalid={!normalizeProductionQuantity(line.quantity)} aria-describedby={hintId}
            onChange={event => setLines(lines.map((value, position) => position === index ? { ...value, quantity: event.target.value } : value))} />
        </label>
        <Button type="button" variant="outline" aria-label={t("removeComponent", { number: index + 1 })}
          onClick={() => setLines(lines.filter((_, position) => position !== index))}>{t("remove")}</Button>
      </div>)}
      <Button type="button" variant="outline" disabled={lines.length >= 500}
        onClick={() => setLines([...lines, { item_id: "", quantity: "1" }])}>{t("addComponent")}</Button>
    </fieldset>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={pending} onClick={onClose}>{t("backToList")}</Button>
      {context.can_manage && (!bom || bom.state === "draft") && <Button disabled={!valid || !editable}>{t("saveDraft")}</Button>}
      {dirty && <span role="status" className="self-center text-sm text-muted-foreground">{t("unsavedChanges")}</span>}
    </div>
    {Boolean(bom?.events?.length) && <section><h3 className="font-medium">{t("history")}</h3><ol className="space-y-2 text-sm">
      {bom?.events?.map(event => <li key={event.id}>
        <span>{formatDateTime(event.created_at)} · {t(`event.${event.action}`, { defaultValue: event.action })} · {event.actor_name || t("unknownActor")}</span>
        {event.snapshot?.reason && <p className="text-muted-foreground">{event.snapshot.reason}</p>}
        {event.snapshot?.replacement && <p className="text-muted-foreground">{t("replacementRevision", {
          code: event.snapshot.replacement.code, revision: event.snapshot.replacement.revision,
          date: event.snapshot.replacement.valid_from ? formatDate(event.snapshot.replacement.valid_from) : "—" })}</p>}
      </li>)}
    </ol></section>}
  </form>;
}
