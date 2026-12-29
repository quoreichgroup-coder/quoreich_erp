import { i18n } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

/*
 * Pièces jointes (V138) : logique pure partagée par le nuage et le site — chemin de stockage (même forme que celui que
 * register_attachment exige : <société>/<type>/<pièce>/<id>-<nom>), empreinte SHA-256, libellés, tailles.
 */
export type AttachmentDocType =
  | "purchase_requisition" | "purchase_order" | "goods_receipt" | "ap_invoice" | "ap_credit_note" | "supplier_return" | "import_file"
  | "supplier" | "customer" | "quotation" | "sales_order" | "delivery_note" | "ar_invoice" | "ar_credit_note" | "customer_return"
  | "payment" | "bank_statement" | "journal_entry" | "asset" | "project" | "employee" | "employee_movement"
  // V266 : documents techniques de maintenance (lecture et dépôt réservés au module Maintenance et à ses droits).
  | "eam_equipment" | "eam_notification" | "eam_work_order" | "eam_task_list"
  // V433 : arrêt réel (dépôt réservé à qui déclare les arrêts).
  | "downtime_stop"
  // V555 : ordre de fabrication (dépôt réservé à qui prépare ou exécute les ordres).
  | "production_order";

export const DOC_TYPE_LABELS: Record<AttachmentDocType, string> = {
  purchase_requisition: "Demande d'achat", purchase_order: "Commande fournisseur", goods_receipt: "Réception", ap_invoice: "Facture fournisseur",
  ap_credit_note: "Avoir fournisseur", supplier_return: "Retour fournisseur", import_file: "Dossier d'importation", supplier: "Fournisseur",
  customer: "Client", quotation: "Devis", sales_order: "Commande client", delivery_note: "Bon de livraison", ar_invoice: "Facture client",
  ar_credit_note: "Avoir client", customer_return: "Retour client", payment: "Règlement", bank_statement: "Relevé bancaire",
  journal_entry: "Écriture comptable", asset: "Immobilisation", project: "Projet",
  employee: "Dossier salarié", employee_movement: "Mouvement RH",
  eam_equipment: "Équipement (maintenance)", eam_notification: "Notification de maintenance", eam_work_order: "Ordre de travail",
  eam_task_list: "Gamme de maintenance", downtime_stop: "Arrêt de production", production_order: "Ordre de fabrication",
};

/**
 * V174 — droit métier exigé en plus de documents.attach pour déposer ou retirer (dossier du personnel : données
 * personnelles) ; dans une liste, un seul droit suffit. Miroir de register_attachment / delete_attachment.
 */
export const EXTRA_ATTACH_RIGHT: Partial<Record<AttachmentDocType, string | string[]>> = {
  employee: "hr.manage_employees", employee_movement: "hr.create_employee_movement", downtime_stop: "downtime.declare",
  production_order: ["production.order", "production.execute"],
};

export function canAttachTo(permissions: readonly string[], docType: AttachmentDocType): boolean {
  const extra = EXTRA_ATTACH_RIGHT[docType];
  return permissions.includes("documents.attach") && (!extra || [extra].flat().some((right) => permissions.includes(right)));
}

/** Pièces dont la soumission (ou le dédouanement) peut exiger une pièce jointe. */
export const REQUIRABLE: AttachmentDocType[] = ["ap_invoice", "purchase_requisition", "purchase_order", "import_file"];

export function safeFileName(name: string): string {
  const s = (name || "fichier").replace(/[^A-Za-z0-9._-]+/g, "_");
  return s.slice(Math.max(0, s.length - 80));
}

export function attachmentPath(tenant: string, docType: AttachmentDocType, docId: string, fileName: string, unique: string): string {
  return `${tenant}/${docType}/${docId}/${unique}-${safeFileName(fileName)}`;
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return i18n.t("documents:attachment.size_b", { n: bytes });
  if (bytes < 1024 * 1024) return i18n.t("documents:attachment.size_kb", { n: formatNumber(bytes / 1024, { maximumFractionDigits: 0 }) });
  return i18n.t("documents:attachment.size_mb", { n: formatNumber(bytes / 1024 / 1024, { maximumFractionDigits: 1 }) });
}

/** Catégories applicables à un type de pièce (NULL = toutes), actives. */
export function categoriesFor<T extends { doc_types: string[] | null; is_active: boolean }>(cats: T[], docType: AttachmentDocType): T[] {
  return cats.filter((c) => c.is_active && (!c.doc_types || c.doc_types.includes(docType)));
}
