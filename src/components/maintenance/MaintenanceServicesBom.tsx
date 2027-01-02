import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { useSupplierChoices } from "@/hooks/use-ap-data";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { parseAmount, type MaintenanceBomLine, type MaintenanceOrderService, type MaintenanceSetup } from "@/lib/maintenance";

import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";
/**
 * Prestations externes d'un ordre (V268) : description, fournisseur facultatif, quantité, coût unitaire estimé. Une
 * prestation déjà demandée à l'achat est figée par la base (elle est renvoyée telle quelle et ne peut pas être retirée).
 */
export function ServicesDialog({ services, busy, onClose, onSubmit }: {
  services: MaintenanceOrderService[]; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const currency = useTenantCurrency();
  const suppliers = useSupplierChoices();
  const [rows, setRows] = useState(services.map((s) => ({ id: s.id as string | undefined, description: s.description,
    supplier: s.supplier_id ?? "", quantity: String(s.quantity), cost: String(s.estimated_unit_cost) })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = rows.every((r) => r.description.trim() && (parseAmount(r.quantity) ?? 0) > 0 && (parseAmount(r.cost) ?? -1) >= 0);
  return <FormDialog title={tr("maintenance:services_bom.prestations_externes")} busy={busy} canSubmit={valid} onClose={onClose}
    onSubmit={() => onSubmit({ services: rows.map((r) => ({ ...(r.id ? { id: r.id } : {}), description: r.description.trim(),
      supplier_id: r.supplier || null, quantity: parseAmount(r.quantity), estimated_unit_cost: parseAmount(r.cost) })) })}>
    {rows.map((r, i) => <div key={i} className="space-y-2 rounded-md border p-3">
      <TextField id={`eam-svc-desc-${i}`} label={tr("maintenance:tpl.service_n", { n: i + 1 })} value={r.description} onChange={(v) => set(i, { description: v })} />
      <FieldSelect id={`eam-svc-supplier-${i}`} label={tr("maintenance:services_bom.fournisseur")} value={r.supplier} onChange={(v) => set(i, { supplier: v })} placeholder="—"
        options={(suppliers.data ?? []).map((s) => ({ value: s.id, label: s.name }))} />
      <div className="grid gap-2 sm:grid-cols-[6rem_10rem_auto] sm:items-end">
        <TextField id={`eam-svc-qty-${i}`} label={tr("maintenance:services_bom.quantite")} value={r.quantity} onChange={(v) => set(i, { quantity: v })} />
        <TextField id={`eam-svc-cost-${i}`} label={tr("maintenance:services_bom.cout_unitaire_estime_xof", { currency })} value={r.cost} onChange={(v) => set(i, { cost: v })} />
        <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr("maintenance:services_bom.retirer")}</Button>
      </div>
    </div>)}
    {rows.length === 0 && <p className="text-sm text-muted-foreground">{tr("maintenance:services_bom.aucune_prestation")}</p>}
    <Button size="sm" variant="outline" onClick={() => setRows([...rows, { id: undefined, description: "", supplier: "", quantity: "1", cost: "0" }])}>
      {tr("maintenance:services_bom.ajouter_une_prestation")}</Button>
    <p className="text-xs text-muted-foreground">{tr("maintenance:services_bom.une_prestation_deja_demandee_a_l_achat_ne_peut")}</p>
  </FormDialog>;
}

/** Nomenclature d'un équipement (V266) : pièces de rechange et quantités montées ; la liste enregistrée remplace l'ancienne. */
export function BomDialog({ setup, title, help, lines, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; title?: string; help?: string; lines: MaintenanceBomLine[]; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [rows, setRows] = useState(lines.map((l) => ({ item: l.item_id, quantity: String(l.quantity), note: l.note ?? "" })));
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const valid = rows.every((r) => r.item && (parseAmount(r.quantity) ?? 0) > 0) && new Set(rows.map((r) => r.item)).size === rows.length;
  return <FormDialog title={title ?? tr("maintenance:services_bom.nomenclature")} busy={busy} canSubmit={valid} onClose={onClose}
    onSubmit={() => onSubmit({ lines: rows.map((r) => ({ item_id: r.item, quantity: parseAmount(r.quantity), note: r.note.trim() || null })) })}>
    {help && <p className="text-xs text-muted-foreground">{help}</p>}
    {rows.map((r, i) => <div key={i} className="grid gap-2 sm:grid-cols-[1fr_6rem_auto] sm:items-end">
      <FieldSelect id={`eam-bom-item-${i}`} label={tr("maintenance:tpl.part_n_req", { n: i + 1 })} value={r.item} onChange={(v) => set(i, { item: v })} placeholder={tr("maintenance:services_bom.choisir")}
        options={setup.items.map((it) => ({ value: it.id, label: `${it.code} — ${it.name}` }))} />
      <TextField id={`eam-bom-qty-${i}`} label={tr("maintenance:services_bom.quantite")} value={r.quantity} onChange={(v) => set(i, { quantity: v })} />
      <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{tr("maintenance:services_bom.retirer")}</Button>
      <div className="sm:col-span-3"><TextField id={`eam-bom-note-${i}`} label={tr("maintenance:services_bom.note")} value={r.note} onChange={(v) => set(i, { note: v })} /></div>
    </div>)}
    {rows.length === 0 && <p className="text-sm text-muted-foreground">{tr("maintenance:services_bom.aucune_piece")}</p>}
    <Button size="sm" variant="outline" disabled={setup.items.length === 0}
      onClick={() => setRows([...rows, { item: "", quantity: "1", note: "" }])}>{tr("maintenance:services_bom.ajouter_une_piece")}</Button>
  </FormDialog>;
}

/**
 * Section analytique d'un ordre (V269) : une valeur active, sur n'importe quel axe ; vide = aucune. La clôture
 * financière impute la main-d'œuvre sur cette section.
 */
export function OrderAnalyticsDialog({ current, busy, onClose, onSubmit }: {
  current: { code: string | null; name: string | null }; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const setup = useAnalyticsSetup();
  // Le détail d'ordre donne le code et le nom de la section, pas son identifiant : on la retrouve par les deux.
  const values = (setup.data?.axes ?? []).filter((a) => a.active).flatMap((a) => a.values.map((v) => ({ axis: a.code, ...v })));
  const currentId = values.find((v) => v.code === current.code && v.name === current.name)?.id ?? "";
  const [picked, setPicked] = useState<string | null>(null);
  const value = picked ?? currentId;
  const setValue = (v: string) => setPicked(v);
  const options = values.filter((v) => v.active || v.id === currentId).map((v) => ({ value: v.id, label: `${v.axis} / ${v.code} — ${v.name}` }));
  return <FormDialog title={tr("maintenance:services_bom.section_analytique_de_l_ordre")} busy={busy} canSubmit={!setup.isPending} onClose={onClose}
    onSubmit={() => onSubmit({ analytic_value_id: value || null })}>
    <FieldSelect id="eam-order-analytic" label={tr("maintenance:services_bom.section_analytique")} value={value} onChange={setValue} placeholder={tr("maintenance:services_bom.aucune")} options={options} />
    {!setup.isPending && options.length === 0 && <p className="text-xs text-muted-foreground">
      {tr("maintenance:services_bom.aucune_section_active_creez_des_axes_et_des")}</p>}
  </FormDialog>;
}
