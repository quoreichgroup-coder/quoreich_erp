import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

/**
 * Impression des pièces d'achat et fournisseurs (V160) : mentions par pièce et cadres de signature paramétrés par
 * société dans procurement_settings (pièces d'achat) et ap_general_settings (pièces fournisseurs).
 * Sans ligne de réglages (société jamais paramétrée), les valeurs par défaut des colonnes de V160 s'appliquent.
 */

export type PurchasePrintDoc =
  | "requisition" | "po" | "receipt" | "rfq" | "rfq_comparison" | "return" | "import_file"
  | "invoice" | "payment_advice" | "advance" | "credit_note";

/** Valeurs par défaut des colonnes *_signatures de V160 (même texte que la migration). */
export const DEFAULT_SIGNATURES: Record<PurchasePrintDoc, string[]> = {
  requisition: ["Demandeur", "Approbateur"],
  po: ["Émis par", "Approuvé par"],
  receipt: ["Réceptionné par", "Contrôlé par"],
  rfq: ["Acheteur"],
  rfq_comparison: ["Acheteur", "Approbateur de l'attribution"],
  return: ["Remis par", "Reçu par (transporteur ou fournisseur)"],
  import_file: ["Établi par", "Contrôlé par"],
  invoice: ["Vérifié par", "Bon à payer (approbateur)"],
  payment_advice: ["Établi par", "Approuvé par"],
  advance: ["Établi par", "Approuvé par"],
  credit_note: ["Enregistré par", "Vérifié par"],
};

/** Pièces réglées dans ap_general_settings ; les autres dans procurement_settings. */
export const AP_DOCS: PurchasePrintDoc[] = ["invoice", "payment_advice", "advance", "credit_note"];

/** Colonne de mentions de chaque pièce (null : la pièce n'a pas de mention propre). */
export const TERMS_COLUMN: Record<PurchasePrintDoc, string | null> = {
  requisition: "print_requisition_terms", po: "print_po_terms", receipt: "print_receipt_terms", rfq: "print_rfq_terms",
  rfq_comparison: null, return: "print_return_terms", import_file: null,
  invoice: null, payment_advice: "print_payment_advice_terms", advance: null, credit_note: "print_credit_note_terms",
};

export const signaturesColumn = (doc: PurchasePrintDoc) => `${doc}_signatures`;

export const DOC_LABELS: Record<PurchasePrintDoc, string> = lazyValue(() => ({
  requisition: tr("procurement:shared.purchase_requisition"), po: tr("procurement:print.purchase_order"), receipt: tr("procurement:print.goods_receipt"), rfq: tr("procurement:print.request_quotation_letter_supplier"),
  rfq_comparison: tr("procurement:shared.quotation_comparison"), return: tr("procurement:print.supplier_return"), import_file: tr("procurement:shared.import_file"),
  invoice: tr("procurement:print.supplier_invoice"), payment_advice: tr("procurement:print.payment_advice"), advance: tr("procurement:print.supplier_advance"), credit_note: tr("procurement:print.supplier_credit_note"),
}));

type Settings = Record<string, unknown> | null | undefined;

/** Cadres de signature d'une pièce : aucun si l'impression des signatures est désactivée ou la liste vide. */
export function printSignatures(settings: Settings, doc: PurchasePrintDoc): string[] | undefined {
  if (settings && settings.print_signatures === false) return undefined;
  const raw = settings?.[signaturesColumn(doc)];
  const list = (Array.isArray(raw) ? raw : DEFAULT_SIGNATURES[doc]).map((s) => String(s).trim()).filter(Boolean);
  return list.length ? list : undefined;
}

/** Mentions imprimées : le texte propre à la pièce (notes de la pièce) puis les mentions de la société. */
export function printNotes(settings: Settings, doc: PurchasePrintDoc, ...own: (string | null | undefined)[]): string | null {
  const column = TERMS_COLUMN[doc];
  const terms = column ? settings?.[column] : null;
  const parts = [...own, typeof terms === "string" ? terms : null].map((s) => (s ?? "").trim()).filter(Boolean);
  return parts.length ? parts.join("\n") : null;
}

/** Libellés saisis : au plus 4, chacun de 1 à 60 caractères (contrainte gl_signature_labels_ok de V157). */
export function signatureIssues(labels: string[]): string | null {
  const clean = labels.map((s) => s.trim());
  if (clean.length > 4) return tr("procurement:print.no_more_than_four_signature");
  if (clean.some((s) => s.length === 0)) return tr("procurement:print.signature_box_empty_fill_remove");
  if (clean.some((s) => s.length > 60)) return tr("procurement:print.signature_label_exceeds_60_characters");
  return null;
}
