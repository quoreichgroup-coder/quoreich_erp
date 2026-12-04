import type { DocumentPdf } from "@/lib/document-pdf";
import type { CampaignStage, InventoryCampaignItem } from "@/lib/inventory-campaign";

export type StockMovementPrintRow = {
  id: string; date: string; type: string; label: string;
  itemId?: string; code: string; name: string; unit: string | null;
  warehouseId?: string | null; warehouse: string;
  quantity: number; unitCost: number; value: number;
  referenceType?: string | null; referenceId?: string | null;
  journalEntryId?: string | null; journalPieceNumber?: string | null; reason?: string | null;
};

export type InventoryClosePrintLine = {
  item_id: string; code: string; name: string; category: string | null; unit?: string | null;
  qty: number; unit_cost: number; value: number;
};

export type InventoryClosePrintRow = {
  period: string; closed_at: string; closed_by: string | null;
  total_qty: number; total_value: number; items_count: number; snapshot: unknown;
};

export type InventoryClosePrintSnapshot = {
  currency: string | null; basis: string | null; asOf: string | null; historical: boolean; lines: InventoryClosePrintLine[];
};

const numericFormat = new Intl.NumberFormat("fr-FR", { maximumSignificantDigits: 21 });

/** Keep recorded fractions, including small or high-precision average costs. */
export function formatInventoryNumber(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(Number(value)) ? "—" : numericFormat.format(Number(value));
}

export function inventoryCloseBasisLabel(basis: string | null): string {
  return basis === "month_end_movement_history" ? "Mouvements et frais enregistrés à fin de mois" : basis || "Historique non documenté";
}

/** Add the decimal representations received from the source, without binary sum artefacts. */
function decimalTotal(values: number[]): number {
  const terms = values.filter(Number.isFinite).map((value) => {
    const [coefficient, exponent = "0"] = String(value).split("e");
    const [integer, fraction = ""] = coefficient.split(".");
    return { digits: BigInt(integer + fraction), scale: fraction.length - Number(exponent) };
  });
  const scale = terms.reduce((maximum, term) => Math.max(maximum, term.scale), 0);
  const total = terms.reduce((sum, term) => sum + term.digits * 10n ** BigInt(scale - term.scale), 0n);
  return Number(`${total}e-${scale}`);
}

function quantityTotals(rows: { unit?: string | null; quantity: number }[], label: string): [string, string][] {
  const groups = new Map<string, number[]>();
  for (const row of rows) {
    const unit = row.unit?.trim();
    if (!unit) continue;
    const values = groups.get(unit);
    if (values) values.push(row.quantity);
    else groups.set(unit, [row.quantity]);
  }
  return [...groups].map(([unit, values]) => [`${label} (${unit})`, formatInventoryNumber(decimalTotal(values))]);
}

function completeTransfers(rows: StockMovementPrintRow[]): boolean {
  if (!rows.length || rows.some((row) => row.referenceType !== "stock_transfer" || !row.referenceId)) return false;
  const groups = new Map<string, StockMovementPrintRow[]>();
  for (const row of rows) groups.set(row.referenceId!, [...(groups.get(row.referenceId!) ?? []), row]);
  return [...groups.values()].every((group) => {
    if (group.length !== 2) return false;
    const outgoing = group.find((row) => row.type === "transfer_out");
    const incoming = group.find((row) => row.type === "transfer_in");
    return Boolean(outgoing && incoming && outgoing.quantity < 0 && incoming.quantity === -outgoing.quantity
      && (outgoing.itemId ?? outgoing.code) === (incoming.itemId ?? incoming.code)
      && outgoing.unit === incoming.unit && outgoing.warehouseId && incoming.warehouseId
      && outgoing.warehouseId !== incoming.warehouseId);
  });
}

export function stockMovementDocument(rows: StockMovementPrintRow[], currency: string | null): Omit<DocumentPdf, "company"> {
  const isTransfer = rows.length > 0 && rows.every((row) => row.type === "transfer_in" || row.type === "transfer_out");
  const complete = isTransfer && completeTransfers(rows);
  const title = isTransfer ? complete ? "Bon de transfert de stock" : "Relevé de mouvements de transfert"
    : rows.length && rows.every((row) => row.type === "adjustment") ? "Bon d'ajustement de stock" : "Bon de mouvements de stock";
  const dates = rows.map((row) => row.date).sort();
  const currencyLabel = currency?.trim().toUpperCase() || "Non renseignée";
  const header: [string, string][] = [
    ["Mouvements", String(rows.length)], ["Période", dates.length ? `${dates[0]} → ${dates.at(-1)}` : "—"],
    ["Types", [...new Set(rows.map((row) => row.label))].join(", ")],
    ["Dépôts", [...new Set(rows.map((row) => row.warehouse || "—"))].join(", ")], ["Devise", currencyLabel],
  ];
  const references = [...new Set(rows.map((row) => row.referenceId).filter(Boolean))];
  if (complete) header.push([references.length === 1 ? "Référence transfert" : "Références transferts", references.join(", ")]);
  const notes = [
    isTransfer && !complete ? "Ce relevé porte sur les mouvements sélectionnés. Un transfert complet n’est pas établi : aucune association de mouvements historiques n’est supposée." : "",
    rows.some((row) => !row.unit?.trim()) ? "Les quantités avec unité non renseignée ne sont pas cumulées ; consulter chaque ligne." : "",
    !currency ? "La devise comptable n’est pas renseignée ; aucune devise n’a été supposée." : "",
  ].filter(Boolean).join("\n");
  return {
    title, fileName: `${complete ? "bon-transfert-stock" : isTransfer ? "releve-transferts-stock" : "bon-mouvements-stock"}-${dates.at(-1) ?? "selection"}`,
    amountInWords: false, orientation: "landscape", currency, header,
    columns: [{ label: "Date" }, { label: "Type" }, { label: "Article" }, { label: "Dépôt" }, { label: "Unité" },
      { label: "Quantité", align: "right" }, { label: `Coût unitaire (${currencyLabel})`, align: "right" },
      { label: `Valeur (${currencyLabel})`, align: "right" }, { label: "Références" }, { label: "Motif" }],
    rows: rows.map((row) => [row.date, row.label, [row.code, row.name].filter(Boolean).join(" — "), row.warehouse || "—", row.unit || "Non renseignée",
      formatInventoryNumber(row.quantity), formatInventoryNumber(row.unitCost), formatInventoryNumber(row.value),
      [`Mouvement : ${row.id}`, row.referenceType || row.referenceId ? `Source : ${[row.referenceType, row.referenceId].filter(Boolean).join(" / ")}` : "",
        row.journalPieceNumber ? `Pièce : ${row.journalPieceNumber}` : "", row.journalEntryId ? `Écriture : ${row.journalEntryId}` : ""].filter(Boolean).join("\n"), row.reason || "—"]),
    footer: [...quantityTotals(rows, "Quantité nette"), [`Valeur nette (${currency || "devise non renseignée"})`, formatInventoryNumber(decimalTotal(rows.map((row) => row.value))), true]],
    notes: notes || undefined, signatures: ["Magasinier", "Contrôleur de stock"],
  };
}

const nonempty = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;

/** Legacy arrays carry neither a frozen currency nor an established valuation date. */
export function inventoryClosePrintSnapshot(snapshot: unknown): InventoryClosePrintSnapshot {
  const metadata = snapshot && !Array.isArray(snapshot) && typeof snapshot === "object" ? snapshot as Record<string, unknown> : null;
  const currency = nonempty(metadata?.currency)?.toUpperCase() ?? null;
  const basis = nonempty(metadata?.basis);
  const asOf = nonempty(metadata?.as_of);
  const lines = Array.isArray(snapshot) ? snapshot : Array.isArray(metadata?.lines) ? metadata.lines : [];
  return { currency, basis, asOf, historical: !currency || !basis || !asOf, lines: lines as InventoryClosePrintLine[] };
}

export function inventoryCloseDocument(row: InventoryClosePrintRow): Omit<DocumentPdf, "company"> {
  const snapshot = inventoryClosePrintSnapshot(row.snapshot);
  const currency = snapshot.currency;
  const currencyLabel = currency ?? "devise non figée";
  const totalLabel = snapshot.historical ? `Total historique à vérifier (${currencyLabel})` : `Valeur totale (${currencyLabel})`;
  return {
    title: `Clôture de stock — Période ${row.period}`, fileName: `cloture-stock-${row.period}`, amountInWords: false,
    orientation: "landscape", currency,
    header: [["Période", row.period], ["Articles", String(row.items_count)], ["Clôturée le", new Date(row.closed_at).toLocaleString("fr-FR")],
      ["Clôturée par", row.closed_by || "Non renseigné"], ["Devise figée", currency || "Non renseignée"],
      ["Situation au", snapshot.asOf || "Non figée"], ["Base de valorisation", inventoryCloseBasisLabel(snapshot.basis)]],
    columns: [{ label: "Code" }, { label: "Article" }, { label: "Catégorie" }, { label: "Unité" }, { label: "Quantité", align: "right" },
      { label: `Coût unitaire (${currencyLabel})`, align: "right" }, { label: `Valeur (${currencyLabel})`, align: "right" }],
    rows: snapshot.lines.map((line) => [line.code, line.name, line.category || "—", line.unit || "Non renseignée",
      formatInventoryNumber(line.qty), formatInventoryNumber(line.unit_cost), formatInventoryNumber(line.value)]),
    footer: [...quantityTotals(snapshot.lines.map((line) => ({ unit: line.unit, quantity: line.qty })), "Quantité totale"),
      [totalLabel, formatInventoryNumber(row.total_value), true]],
    notes: snapshot.historical ? "Total historique à vérifier : la devise ou la base de valorisation n’a pas été figée avec cette clôture. Les données enregistrées sont conservées sans reconstitution ni conversion."
      : "Quantités et valorisation issues de l’instantané de clôture, dans sa devise figée.",
    signatures: ["Établi par", "Contrôlé par"],
  };
}

export function inventoryCountSheetDocument({ campaignId, reference, stage, items, warehouseLabel }: {
  campaignId: string; reference: string | null; stage: CampaignStage;
  items: InventoryCampaignItem[]; warehouseLabel?: string;
}): Omit<DocumentPdf, "company"> {
  return {
    title: stage === "first" ? "Feuille de comptage" : "Feuille de recomptage",
    fileName: `feuille-${stage === "first" ? "comptage" : "recomptage"}-${reference ?? campaignId}`,
    amountInWords: false, subtitle: `Campagne ${reference ?? campaignId} · comptage à l'aveugle (quantité théorique non communiquée)`,
    header: [["Campagne", reference ?? campaignId], ["Dépôt", warehouseLabel?.trim() || "Non renseigné"],
      ["Passage", stage === "first" ? "Premier comptage" : "Recomptage"], ["Articles", String(items.length)], ["Date du comptage", "____ / ____ / ________"]],
    columns: [{ label: "Code" }, { label: "Désignation" }, { label: "Unité" }, { label: "Quantité comptée", align: "right" }, { label: "Observations" }],
    rows: items.map((item) => [item.code, item.name, item.unit ?? "", "", ""]), footer: [],
    notes: "Compter physiquement chaque article, inscrire la quantité dans l'unité indiquée, puis saisir ou importer la feuille dans QERP.",
    signatures: ["Compteur", "Contrôleur (autre personne)"],
  };
}
