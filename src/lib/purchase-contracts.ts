import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { decimalPrice } from "./document-item-price";

/*
 * Contrats-cadres fournisseurs (V653, V654) et note des fournisseurs (V655). La base décide, consomme et calcule ;
 * ici, seulement la préparation de la saisie et l'affichage.
 */
export type ContractState = "draft" | "submitted" | "upcoming" | "active" | "expired" | "closed";
export interface PurchaseContract {
  id: string; contract_number: string; supplier_id: string; supplier_name: string | null; title: string; currency: string; valid_from: string; valid_to: string;
  amount_limit: number | null; conditions: string | null; status: "draft" | "submitted" | "active" | "closed"; state: ContractState; version: number;
  pending_change: ContractInput | null; pending_reason: string | null; pending_by: string | null; created_by: string; edited_by: string[]; approved_at: string | null;
  line_count: number; ordered_amount: number; pending_amount: number; remaining_amount: number | null; used_pct: number | null;
}
export interface PurchaseContractLine {
  id: string; contract_id: string; line_no: number; item_id: string | null; description: string; unit_id: string | null; unit_code: string | null; unit_price: number;
  target_quantity: number | null; ordered_quantity: number; pending_quantity: number; remaining_quantity: number | null; ordered_amount: number; used_pct: number | null;
}
export interface PurchaseContractOrder { contract_id: string; po_line_id: string; po_id: string; po_number: string; order_date: string; status: string; description: string; unit_code: string | null; quantity: number; amount: number }
export interface PurchaseContractEvent { id: number; event: string; version: number; reason: string | null; previous: (ContractInput & { version: number }) | null; author_name?: string | null; created_at: string }

export interface ContractInputLine { id?: string | null; item_id: string | null; description: string; unit_id: string | null; unit_code?: string | null; unit_price: number | string; target_quantity: number | string | null }
export interface ContractInput { supplier_id: string; title: string; currency: string; valid_from: string; valid_to: string; amount_limit: number | string | null; conditions: string | null; lines: ContractInputLine[]; rfq_id?: string | null; version?: number; reason?: string }

export const CONTRACT_STATE: Record<ContractState, { label: string; tone: string }> = lazyValue(() => ({
  draft: { label: tr("procurement:contracts.state_draft"), tone: "neutral" }, submitted: { label: tr("procurement:contracts.state_submitted"), tone: "warning" },
  upcoming: { label: tr("procurement:contracts.state_upcoming"), tone: "info" }, active: { label: tr("procurement:contracts.state_active"), tone: "success" },
  expired: { label: tr("procurement:contracts.state_expired"), tone: "neutral" }, closed: { label: tr("procurement:contracts.state_closed"), tone: "neutral" },
}));

export interface DraftContractLine { id?: string; item_id: string | null; description: string; unit_id: string | null; unit_price: string; target_quantity: string }
export interface DraftContract { supplier_id: string; title: string; currency: string; valid_from: string; valid_to: string; amount_limit: string; conditions: string; lines: DraftContractLine[]; rfq_id?: string | null; reason: string }

export const emptyContractLine = (): DraftContractLine => ({ item_id: null, description: "", unit_id: null, unit_price: "", target_quantity: "" });
const shown = (value: number | string | null | undefined) => (value == null ? "" : decimalPrice(String(value)) || String(value));

/** Une année à partir d'aujourd'hui : la durée la plus courante, à changer librement. */
export function newContract(today: string, start: Partial<DraftContract> = {}): DraftContract {
  const end = new Date(`${today}T00:00:00Z`);
  end.setUTCFullYear(end.getUTCFullYear() + 1); end.setUTCDate(end.getUTCDate() - 1);
  return { supplier_id: "", title: "", currency: "", valid_from: today, valid_to: end.toISOString().slice(0, 10), amount_limit: "", conditions: "", lines: [emptyContractLine()], reason: "", ...start };
}

export function draftFromContract(c: PurchaseContract, lines: PurchaseContractLine[]): DraftContract {
  return { supplier_id: c.supplier_id, title: c.title, currency: c.currency, valid_from: c.valid_from, valid_to: c.valid_to, amount_limit: shown(c.amount_limit), conditions: c.conditions ?? "", reason: "",
    lines: lines.map((l) => ({ id: l.id, item_id: l.item_id, description: l.description, unit_id: l.unit_id, unit_price: shown(l.unit_price), target_quantity: shown(l.target_quantity) })) };
}

const used = (l: DraftContractLine) => Boolean(l.item_id || l.description.trim() || l.unit_price.trim());

/** Premier défaut de la saisie, ou null. Les mêmes règles sont vérifiées par la base. */
export function contractIssue(d: DraftContract, amending: boolean): string | null {
  if (!d.supplier_id) return tr("procurement:contracts.need_supplier");
  if (!d.title.trim()) return tr("procurement:contracts.need_title");
  if (!d.valid_from || !d.valid_to || d.valid_to < d.valid_from) return tr("procurement:contracts.need_dates");
  if (d.amount_limit.trim() && !(Number(decimalPrice(d.amount_limit)) > 0)) return tr("procurement:contracts.bad_limit");
  const lines = d.lines.filter(used);
  if (!lines.length) return tr("procurement:contracts.need_line");
  const seen = new Set<string>();
  for (const [i, l] of lines.entries()) {
    if (!l.item_id && !l.description.trim()) return tr("procurement:contracts.line_label", { line: i + 1 });
    if (!(Number(decimalPrice(l.unit_price)) > 0)) return tr("procurement:contracts.line_price", { line: i + 1 });
    if (l.target_quantity.trim() && !(Number(decimalPrice(l.target_quantity)) > 0)) return tr("procurement:contracts.line_quantity", { line: i + 1 });
    if (l.item_id && seen.has(l.item_id)) return tr("procurement:contracts.line_twice", { line: i + 1 });
    if (l.item_id) seen.add(l.item_id);
  }
  if (amending && !d.reason.trim()) return tr("procurement:contracts.need_reason");
  return null;
}

export function contractInput(d: DraftContract, version?: number): ContractInput {
  return { supplier_id: d.supplier_id, title: d.title.trim(), currency: d.currency, valid_from: d.valid_from, valid_to: d.valid_to, amount_limit: decimalPrice(d.amount_limit) || null, conditions: d.conditions.trim() || null,
    ...(d.rfq_id ? { rfq_id: d.rfq_id } : {}), ...(version ? { version } : {}), ...(d.reason.trim() ? { reason: d.reason.trim() } : {}),
    lines: d.lines.filter(used).map((l) => ({ ...(l.id ? { id: l.id } : {}), item_id: l.item_id, description: l.description.trim(), unit_id: l.unit_id, unit_price: decimalPrice(l.unit_price), target_quantity: decimalPrice(l.target_quantity) || null })) };
}

/** Offres d'un fournisseur sur une demande de prix, reprises en lignes de contrat. */
export function contractFromOffers(rfq: { id: string; title?: string | null; rfq_number: string }, supplierId: string, currency: string, lines: { id: string; item_id?: string | null; description?: string | null; entry_unit_id?: string | null; entry_quantity?: number | string | null; quantity: number | string }[],
  offers: { rfq_line_id: string; supplier_id: string; unit_price: number | string }[]): Partial<DraftContract> {
  const price = new Map(offers.filter((o) => o.supplier_id === supplierId).map((o) => [o.rfq_line_id, o.unit_price]));
  return { supplier_id: supplierId, title: rfq.title || rfq.rfq_number, currency, rfq_id: rfq.id,
    lines: lines.filter((l) => price.has(l.id)).map((l) => ({ item_id: l.item_id ?? null, description: l.description ?? "", unit_id: l.entry_unit_id ?? null, unit_price: shown(price.get(l.id)), target_quantity: shown(l.entry_quantity ?? l.quantity) })) };
}

export interface ContractChange { label: string; before: string; after: string }
/** Ce que l'avenant change, valeur par valeur : c'est ce que l'approbateur doit lire. */
export function contractChanges(before: Pick<ContractInput, "title" | "valid_from" | "valid_to" | "amount_limit" | "conditions" | "lines">, after: ContractInput, fmt: (n: number) => string, date: (d: string) => string,
  unit: (line: ContractInputLine) => string = (l) => l.unit_code ?? ""): ContractChange[] {
  const none = "—"; const out: ContractChange[] = [];
  const add = (label: string, a: string, b: string) => { if (a !== b) out.push({ label, before: a || none, after: b || none }); };
  const money = (v: number | string | null | undefined) => (v == null || v === "" ? "" : fmt(Number(v)));
  add(tr("procurement:contracts.title_field"), before.title, after.title);
  add(tr("procurement:contracts.valid_from"), date(before.valid_from), date(after.valid_from));
  add(tr("procurement:contracts.valid_to"), date(before.valid_to), date(after.valid_to));
  add(tr("procurement:contracts.amount_limit"), money(before.amount_limit), money(after.amount_limit));
  add(tr("procurement:contracts.conditions"), before.conditions ?? "", after.conditions ?? "");
  const old = new Map(before.lines.map((l) => [l.id, l]));
  for (const l of after.lines) {
    const o = l.id ? old.get(l.id) : undefined;
    if (l.id) old.delete(l.id);
    const name = l.description || o?.description || none;
    if (!o) { out.push({ label: tr("procurement:contracts.line_added", { name }), before: none, after: money(l.unit_price) }); continue; }
    add(tr("procurement:contracts.line_price_of", { name }), money(o.unit_price), money(l.unit_price));
    add(tr("procurement:contracts.line_quantity_of", { name }), money(o.target_quantity), money(l.target_quantity));
    if ((l.unit_id ?? null) !== (o.unit_id ?? null)) add(tr("procurement:contracts.line_unit_of", { name }), unit(o), unit(l));
    if (l.description && l.description !== o.description) add(tr("procurement:contracts.line_label_of", { name }), o.description, l.description);
  }
  for (const l of old.values()) out.push({ label: tr("procurement:contracts.line_removed", { name: l.description }), before: money(l.unit_price), after: none });
  return out;
}

/** L'approbation revient à une autre personne : miroir de la règle de la base (réglage « Séparation des approbations »). */
export function decidesOwnContract(c: Pick<PurchaseContract, "created_by" | "edited_by" | "pending_by">, user: string | undefined, separation: string | null | undefined): boolean {
  if (!user || separation === "none") return false;
  return user === (c.pending_by ?? c.created_by) || (separation !== "author" && !c.pending_by && (c.edited_by ?? []).includes(user));
}

// ─── Note des fournisseurs ───
export interface SupplierScore {
  supplier_id: string; supplier_name: string; period_from: string; period_to: string; receipts: number; enough: boolean; score: number | null; level: "good" | "fair" | "poor" | "none";
  delay_rate: number | null; lines_due: number; lines_on_time: number; quantity_rate: number | null; lines_settled: number; lines_complete: number;
  quality_rate: number | null; received_value: number; returned_value: number; price_rate: number | null; invoiced_value: number; overcharged_value: number; opinion: number | null; opinions: number;
}
export interface SupplierOpinion { id: string; rating: number; comment: string | null; author_name: string | null; created_at: string }
export const SCORE_LEVEL: Record<SupplierScore["level"], { label: string; tone: string }> = lazyValue(() => ({
  good: { label: tr("procurement:score.good"), tone: "success" }, fair: { label: tr("procurement:score.fair"), tone: "warning" },
  poor: { label: tr("procurement:score.poor"), tone: "error" }, none: { label: tr("procurement:score.none"), tone: "neutral" },
}));
export const RETURN_CAUSES = ["defect", "delivery_error", "our_error", "other"] as const;
