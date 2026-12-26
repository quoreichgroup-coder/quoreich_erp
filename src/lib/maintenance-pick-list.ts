// Liste de prélèvement (V482) : pièces à sortir pour un ou plusieurs ordres, par dépôt et par emplacement.
import { tr } from "@/i18n";
import type { DocumentPdf } from "@/lib/document-pdf";
import { parsePositive, type MaintenancePriority, type OrderStatus } from "@/lib/maintenance";

export interface PickLine {
  material_id: string; order_id: string; order_number: string; item_code: string; item_name: string; unit: string | null;
  tracking_mode: "none" | "batch" | "serial"; warehouse_id: string; warehouse_code: string; warehouse_name: string;
  planned_quantity: number; to_pick: number; on_hand: number; proposed: number; bins: { code: string; quantity: number }[];
}
export interface PickOrder {
  id: string; number: string; title: string; status: OrderStatus; priority: MaintenancePriority; version: number; planned_start: string | null;
  equipment_code: string; equipment_name: string; pickable: boolean;
}
export interface PickList { today: string; orders: PickOrder[]; lines: PickLine[] }

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:pick.${key}`, vars);
const num = (n: number) => Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const day = (v: string) => v.slice(0, 10).split("-").reverse().join("/");
const quantity = (n: number, unit: string | null) => `${num(n)}${unit ? ` ${unit}` : ""}`;

/** Dépôts de la liste, dans l'ordre rendu par la base. */
export function pickWarehouses(lines: PickLine[]): { id: string; label: string }[] {
  return [...new Map(lines.map((l) => [l.warehouse_id, { id: l.warehouse_id, label: `${l.warehouse_code} ${l.warehouse_name}` }])).values()];
}

/** « A-01 : 2 · B-03 : 1 » ; une seule place se lit sans quantité. */
export const binsText = (l: Pick<PickLine, "bins">) =>
  l.bins.length === 1 ? l.bins[0].code : l.bins.map((b) => `${b.code} : ${num(b.quantity)}`).join(" · ");

/** Quantité proposée au départ : ce que le stock permet ; vide quand il n'y a rien à prendre. */
export const proposedText = (l: Pick<PickLine, "proposed">) => (Number(l.proposed) > 0 ? String(Number(l.proposed)).replace(".", ",") : "");

/** Sorties à enregistrer, une par ordre. `null` : une quantité est illisible. Un champ vide ne sort rien. */
export function issuesByOrder(lines: PickLine[], typed: Record<string, string>): { order_id: string; lines: { material_id: string; quantity: number }[] }[] | null {
  const out = new Map<string, { material_id: string; quantity: number }[]>();
  for (const l of lines) {
    const text = (typed[l.material_id] ?? proposedText(l)).trim();
    if (text === "" || /^0+([.,]0+)?$/.test(text)) continue;
    const value = parsePositive(text);
    if (value === null) return null;
    out.set(l.order_id, [...(out.get(l.order_id) ?? []), { material_id: l.material_id, quantity: value }]);
  }
  return [...out].map(([order_id, rows]) => ({ order_id, lines: rows }));
}

/** Document du magasinier : trié par dépôt puis emplacement, case « Prélevé » vide, sans coût (décision D-D). */
export function pickListDocument(list: PickList, lines: PickLine[]): Omit<DocumentPdf, "company"> {
  const orders = list.orders.filter((o) => lines.some((l) => l.order_id === o.id));
  const single = orders.length === 1 ? orders[0] : null;
  return {
    title: t("title"),
    fileName: `${t("file")}-${single ? single.number : list.today}`,
    subtitle: single ? single.title : t("n_orders", { n: orders.length }),
    issuerTaxDetails: false, bankDetails: false, amountInWords: false, orientation: "landscape",
    header: [
      [t("orders"), orders.map((o) => o.number).join(", ")],
      ...(single ? [[t("equipment"), `${single.equipment_code} ${single.equipment_name}`] as [string, string],
        [t("planned"), single.planned_start ? day(single.planned_start) : ""] as [string, string]] : []),
      [t("warehouses"), pickWarehouses(lines).map((w) => w.label).join(", ")],
      [t("date"), day(list.today)],
    ],
    columns: [{ label: t("warehouse") }, { label: t("bin") }, { label: t("item") }, { label: t("order") },
      { label: t("to_pick"), align: "right" }, { label: t("on_hand"), align: "right" }, { label: t("picked"), align: "right" }],
    rows: lines.map((l) => [l.warehouse_code, binsText(l),
      `${l.item_code} ${l.item_name}${l.tracking_mode === "none" ? "" : ` (${t(`tracking_${l.tracking_mode}`)} : ____________)`}`,
      l.order_number, quantity(l.to_pick, l.unit), quantity(l.on_hand, l.unit), "________"]),
    footer: [[t("lines"), String(lines.length), true]],
    notes: lines.some((l) => Number(l.proposed) < Number(l.to_pick)) ? t("short_note") : null,
    signatures: [t("sign_picker"), t("sign_receiver")],
  };
}

/** Ordre qui attend des pièces (V500) : nombre de lignes à sortir, et lignes que le stock ne couvre pas. */
export interface PickCandidate {
  id: string; number: string; title: string; status: OrderStatus; priority: MaintenancePriority; planned_start: string | null;
  equipment_code: string; equipment_name: string; lines: number; short: number; warehouses: string;
}
export interface IssueStock { id: string; code: string; name: string; unit: string | null; tracking_mode: "none" | "batch" | "serial"; on_hand: number; reserved: number }
export interface UnplannedRow { item: string; quantity: string }

/** Lignes d'une sortie non prévue ; `null` tant qu'une ligne est incomplète, illisible ou au-delà du stock du dépôt. */
export function unplannedLines(rows: UnplannedRow[], stock: IssueStock[]): { item_id: string; quantity: number }[] | null {
  const filled = rows.filter((r) => r.item !== "" || r.quantity.trim() !== "");
  if (filled.length === 0) return null;
  const out = filled.map((r) => ({ item_id: r.item, quantity: parsePositive(r.quantity), stock: stock.find((s) => s.id === r.item) }));
  if (out.some((l) => l.quantity === null || !l.stock || l.quantity > Number(l.stock.on_hand))) return null;
  return out.map((l) => ({ item_id: l.item_id, quantity: l.quantity! }));
}
