import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import type { DocumentPdf } from "@/lib/document-pdf";
import type { MaintenanceSetup } from "@/lib/maintenance";
import { coverageLabel, kindLabel, parseQuantity, type WarrantyCoverage, type WarrantyKind } from "@/lib/maintenance-warranties";

/**
 * Maintenance après MVP, lot E3b (V461) : réclamation de garantie auprès du fournisseur, liée à un ordre et à une garantie
 * qui courait le jour de la panne. La base propose les lignes depuis les coûts réels, tient le cycle et les totaux ;
 * ce module présente, prépare les requêtes et répète les contrôles de saisie dans les mots de l'utilisateur.
 */
export type ClaimStatus = "draft" | "sent" | "accepted" | "partial" | "refused" | "settled" | "cancelled";
export type ClaimLineKind = "parts" | "labour" | "services" | "other";
export type SettlementMode = "credit_note" | "payment" | "replacement";
export type ClaimFilter = "open" | "all" | "draft" | "sent" | "decided" | "settled" | "closed";

export interface ClaimLine {
  id: string; position: number; kind: ClaimLineKind; item_id: string | null; item_code: string | null; description: string;
  quantity: number | null; source_amount: number | null; claimed_amount: number; granted_amount: number | null;
  return_required: boolean; return_due: string | null; returned_on: string | null; return_ref: string | null;
}

export interface WarrantyClaim {
  id: string; version: number; number: string; status: ClaimStatus;
  work_order_id: string; order_number: string; order_title: string; order_status: string;
  equipment_id: string; equipment_code: string; equipment_name: string;
  warranty_id: string; warranty_kind: WarrantyKind; warranty_ends_on: string; warranty_contract_ref: string | null;
  guarantor_name: string; coverage: WarrantyCoverage; failure_date: string; claim_deadline: string | null;
  supplier_ref: string | null; note: string | null; created_by: string; created_by_name: string; created_at: string;
  sent_on: string | null; sent_by: string | null; decided_on: string | null; decision_reason: string | null;
  settlement_mode: SettlementMode | null; settlement_ref: string | null; settled_on: string | null; cancel_reason: string | null;
  claimed_total: number; granted_total: number | null; returns_pending: number; lines: ClaimLine[];
}

/** Ordre correctif dont l'équipement était sous garantie le jour de la panne, sans réclamation. */
export interface UnclaimedOrder {
  order_id: string; order_number: string; order_title: string; order_status: string;
  equipment_id: string; equipment_code: string; equipment_name: string; failure_date: string;
  warranty_id: string; warranty_kind: WarrantyKind; guarantor_name: string | null; coverage: WarrantyCoverage; warranty_ends_on: string;
  claim_deadline: string | null; days_left: number | null;
}

export interface ClaimsData {
  today: string; claim_days: number | null; second_person: boolean; can_claim: boolean;
  claims: WarrantyClaim[]; unclaimed: UnclaimedOrder[];
}

export interface ProposalLine { kind: ClaimLineKind; item_id: string | null; description: string; quantity: number | null; source_amount: number; claimed_amount: number }
export interface ClaimProposal {
  order_id: string; order_number: string; order_title: string; order_status: string; failure_date: string; claim_deadline: string | null;
  today: string; claimable: boolean;
  warranties: { id: string; kind: WarrantyKind; guarantor_name: string | null; coverage: WarrantyCoverage; starts_on: string; ends_on: string;
    contract_ref: string | null; claim_id: string | null; lines: ProposalLine[] }[];
}

/** Qui peut lire les réclamations : celui qui réclame, ou celui qui voit les rapports de coûts. Les montants sont des coûts. */
export const canReadClaims = (setup: Pick<MaintenanceSetup, "permissions">) =>
  setup.permissions["maintenance.warranty_claim"] === true || setup.permissions["maintenance.reports"] === true;

export const CLAIM_FILTERS: ClaimFilter[] = ["open", "all", "draft", "sent", "decided", "settled", "closed"];
export const CLAIM_LINE_KINDS: ClaimLineKind[] = ["parts", "labour", "services", "other"];
export const SETTLEMENT_MODES: SettlementMode[] = ["credit_note", "payment", "replacement"];

export const claimStatusLabel = (s: ClaimStatus) => tr(`maintenance:claims.status_${s}`);
export const claimLineKindLabel = (k: ClaimLineKind) => tr(`maintenance:claims.kind_${k}`);
export const settlementLabel = (m: SettlementMode) => tr(`maintenance:claims.mode_${m}`);
export const claimFilterLabel = (f: ClaimFilter) => tr(`maintenance:claims.filter_${f}`);

export const money = (n: number | null | undefined) => (n == null ? "—" : formatNumber(Number(n), { maximumFractionDigits: 0 }));

export function filterClaims(rows: readonly WarrantyClaim[], filter: ClaimFilter): WarrantyClaim[] {
  if (filter === "open") return rows.filter((c) => ["draft", "sent", "accepted", "partial"].includes(c.status));
  if (filter === "decided") return rows.filter((c) => c.status === "accepted" || c.status === "partial");
  if (filter === "closed") return rows.filter((c) => c.status === "refused" || c.status === "cancelled");
  if (filter === "all") return [...rows];
  return rows.filter((c) => c.status === filter);
}

/** Actions possibles sur une réclamation, selon son état ; la base refait chaque contrôle. */
export function claimActions(c: Pick<WarrantyClaim, "status" | "created_by" | "sent_by" | "lines">, canClaim: boolean,
  me: string | undefined, secondPerson: boolean) {
  const decidable = c.status === "sent";
  // Deuxième personne exigée par la société : ni l'auteur ni l'expéditeur n'enregistrent la décision.
  const selfBlocked = decidable && secondPerson && me != null && (c.created_by === me || c.sent_by === me);
  return {
    edit: canClaim && c.status === "draft",
    send: canClaim && c.status === "draft",
    decide: canClaim && decidable && !selfBlocked,
    decideBlocked: canClaim && selfBlocked,
    settle: canClaim && (c.status === "accepted" || c.status === "partial"),
    cancel: canClaim && ["draft", "sent", "accepted", "partial"].includes(c.status),
    returns: canClaim && ["sent", "accepted", "partial", "refused", "settled"].includes(c.status) && c.lines.some((l) => l.return_required),
  };
}

/** « Avant le 12/01/2027 (encore 9 jours) », « Délai dépassé de 3 jours », ou rien sans délai fixé. */
export function deadlineText(deadline: string | null, daysLeft: number | null): string | null {
  if (!deadline || daysLeft == null) return null;
  if (daysLeft < 0) return tr("maintenance:claims.deadline_late", { date: formatDate(deadline), days: -daysLeft });
  return tr("maintenance:claims.deadline_left", { date: formatDate(deadline), days: daysLeft });
}

/** Jours entre deux dates ISO (fin − début), sans dépendre du fuseau. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface ClaimLineForm { id?: string; kind: ClaimLineKind; description: string; quantity: string; claimed: string; returnRequired: boolean; returnDue: string;
  source: number | null }

export const lineToForm = (l: ClaimLine): ClaimLineForm => ({
  id: l.id, kind: l.kind, description: l.description, quantity: l.quantity == null ? "" : String(l.quantity).replace(".", ","),
  claimed: String(l.claimed_amount).replace(".", ","), returnRequired: l.return_required, returnDue: l.return_due ?? "", source: l.source_amount,
});

export const emptyLine = (): ClaimLineForm => ({ kind: "other", description: "", quantity: "", claimed: "", returnRequired: false, returnDue: "", source: null });

export const formTotal = (lines: readonly ClaimLineForm[]): number =>
  lines.reduce((s, l) => { const v = parseQuantity(l.claimed); return s + (v == null || Number.isNaN(v) ? 0 : v); }, 0);

/** Premier défaut de saisie des lignes ; null si elles peuvent être envoyées. */
export function claimLinesIssue(lines: readonly ClaimLineForm[]): string | null {
  for (const [i, l] of lines.entries()) {
    const n = i + 1;
    if (!l.description.trim()) return tr("maintenance:claims.issue_description", { n });
    const amount = parseQuantity(l.claimed);
    if (amount == null || Number.isNaN(amount)) return tr("maintenance:claims.issue_amount", { n });
    const qty = parseQuantity(l.quantity);
    if (qty != null && Number.isNaN(qty)) return tr("maintenance:claims.issue_quantity", { n });
    if (l.returnRequired && l.kind !== "parts") return tr("maintenance:claims.issue_return_kind", { n });
  }
  return null;
}

export const claimLinesPayload = (lines: readonly ClaimLineForm[]) => lines.map((l) => ({
  ...(l.id ? { id: l.id } : { kind: l.kind }), description: l.description.trim(), quantity: parseQuantity(l.quantity),
  claimed_amount: parseQuantity(l.claimed), return_required: l.returnRequired, return_due: l.returnRequired && l.returnDue ? l.returnDue : null,
}));

/** Montants accordés saisis, par ligne : défaut « tout le montant demandé ». */
export function grantedIssue(lines: readonly ClaimLine[], granted: Readonly<Record<string, string>>): string | null {
  let total = 0;
  for (const [i, l] of lines.entries()) {
    const v = parseQuantity(granted[l.id] ?? "");
    if (v == null || Number.isNaN(v)) return tr("maintenance:claims.issue_granted", { n: i + 1 });
    if (v > Number(l.claimed_amount)) return tr("maintenance:claims.issue_granted_max", { n: i + 1 });
    total += v;
  }
  return total <= 0 ? tr("maintenance:claims.issue_granted_zero") : null;
}

export const grantedTotal = (lines: readonly ClaimLine[], granted: Readonly<Record<string, string>>): number =>
  lines.reduce((s, l) => { const v = parseQuantity(granted[l.id] ?? ""); return s + (v == null || Number.isNaN(v) ? 0 : v); }, 0);

export type ClaimExportRow = ReturnType<typeof claimExportRows>[number];

export const claimExportColumns = (): { key: keyof ClaimExportRow; header: string }[] => [
  { key: "numero", header: tr("maintenance:claims.number") }, { key: "ordre", header: tr("maintenance:claims.order") },
  { key: "equipement", header: tr("maintenance:claims.equipment") }, { key: "garant", header: tr("maintenance:claims.guarantor") },
  { key: "panne", header: tr("maintenance:claims.failure_date") }, { key: "etat", header: tr("maintenance:claims.status") },
  { key: "demande", header: tr("maintenance:claims.claimed") }, { key: "accorde", header: tr("maintenance:claims.granted") },
  { key: "envoi", header: tr("maintenance:claims.sent_on") }, { key: "decision", header: tr("maintenance:claims.decided_on") },
  { key: "solde", header: tr("maintenance:claims.settled_on") }, { key: "reference", header: tr("maintenance:claims.settlement_ref") },
];

export const claimExportRows = (rows: readonly WarrantyClaim[]) => rows.map((c) => ({
  numero: c.number, ordre: c.order_number, equipement: `${c.equipment_code} — ${c.equipment_name}`, garant: c.guarantor_name,
  panne: c.failure_date, etat: claimStatusLabel(c.status), demande: Number(c.claimed_total),
  accorde: c.granted_total == null ? "" : Number(c.granted_total), envoi: c.sent_on ?? "", decision: c.decided_on ?? "",
  solde: c.settled_on ?? "", reference: c.settlement_ref ?? "",
}));

export type UnclaimedExportRow = ReturnType<typeof unclaimedExportRows>[number];

export const unclaimedExportColumns = (): { key: keyof UnclaimedExportRow; header: string }[] => [
  { key: "ordre", header: tr("maintenance:claims.order") }, { key: "equipement", header: tr("maintenance:claims.equipment") },
  { key: "panne", header: tr("maintenance:claims.failure_date") }, { key: "garant", header: tr("maintenance:claims.guarantor") },
  { key: "couverture", header: tr("maintenance:warranties.coverage") }, { key: "limite", header: tr("maintenance:claims.deadline") },
  { key: "jours_restants", header: tr("maintenance:warranties.days_left") },
];

export const unclaimedExportRows = (rows: readonly UnclaimedOrder[]) => rows.map((u) => ({
  ordre: u.order_number, equipement: `${u.equipment_code} — ${u.equipment_name}`, panne: u.failure_date, garant: u.guarantor_name ?? "",
  couverture: coverageLabel(u.coverage), limite: u.claim_deadline ?? "", jours_restants: u.days_left ?? "",
}));

/**
 * Réclamation imprimable (en-tête / lignes / pied). Pièce adressée au fournisseur : montants chiffrés, sans montant en
 * lettres ni coordonnées bancaires, la Maintenance ne facture pas.
 */
export function claimDocument(c: WarrantyClaim): Omit<DocumentPdf, "company"> {
  const t = (key: string) => tr(`maintenance:claims.${key}`);
  const decided = c.granted_total != null;
  return {
    title: t("print_title"), fileName: `reclamation-garantie-${c.number}`, subtitle: c.number,
    bankDetails: false, amountInWords: false, draft: c.status === "draft",
    header: [
      [t("number"), c.number], [t("guarantor"), c.guarantor_name], [t("warranty"), `${kindLabel(c.warranty_kind)} · ${coverageLabel(c.coverage)}`],
      [t("contract_ref"), c.warranty_contract_ref ?? "—"], [t("equipment"), `${c.equipment_code} — ${c.equipment_name}`],
      [t("order"), `${c.order_number} — ${c.order_title}`], [t("failure_date"), formatDate(c.failure_date)],
      [t("status"), claimStatusLabel(c.status)], [t("supplier_ref"), c.supplier_ref ?? "—"],
      [t("sent_on"), c.sent_on ? formatDate(c.sent_on) : "—"],
    ],
    columns: [{ label: t("line_kind") }, { label: t("line_description") }, { label: t("line_quantity"), align: "right" },
      { label: t("claimed"), align: "right" }, ...(decided ? [{ label: t("granted"), align: "right" as const }] : []), { label: t("line_return") }],
    rows: c.lines.length === 0 ? [["", t("no_line"), "", "", ...(decided ? [""] : []), ""]] : c.lines.map((l) => [
      claimLineKindLabel(l.kind), l.description, l.quantity == null ? "" : formatNumber(Number(l.quantity), { maximumFractionDigits: 2 }),
      money(l.claimed_amount), ...(decided ? [money(l.granted_amount)] : []),
      l.return_required ? (l.returned_on ? `${t("returned")} ${formatDate(l.returned_on)}` : t("return_expected")) : "",
    ]),
    footer: [[t("claimed_total"), money(c.claimed_total), true], ...(decided ? [[t("granted_total"), money(c.granted_total), true] as [string, string, boolean]] : [])],
    notes: [c.note, c.decision_reason ? `${t("decision_reason")} : ${c.decision_reason}` : null].filter(Boolean).join("\n") || null,
    signatures: [t("sign_claimant"), t("sign_supplier")],
  };
}
