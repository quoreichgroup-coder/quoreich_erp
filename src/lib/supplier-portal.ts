import { apiBaseUrl, isApiEnabled } from "@/api/client";

/** Portail fournisseur (V660) : page ouverte sans compte. Aucun jeton QUOREICH n'est joint, seulement la session du portail. */
const base = () => (isApiEnabled() ? `${apiBaseUrl()}/api/v1/supplier-portal` : `${String(import.meta.env.VITE_SUPABASE_URL ?? "").replace(/\/+$/, "")}/functions/v1/supplier-portal`);

export type PortalOrder = { id: string; number: string; date: string; expected_date: string | null; confirmed_date: string | null; confirmed: boolean; supplier_reference: string | null; incoterm: string | null;
  currency: string; total: number; import: boolean; status: "open" | "partial" | "delivered" | "cancelled" };
export type PortalOrderDetail = PortalOrder & { has_pdf: boolean; lines: { item: string | null; description: string; unit: string | null; quantity: number; unit_price: number; total: number; remaining: number }[] };
export type PortalRfq = { id: string; number: string; title: string; due: string | null; answer: "invited" | "responded" | "declined"; responded_at: string | null; open: boolean };
export type PortalRfqLine = { id: string; item: string | null; description: string; quantity: number; unit: string | null; needed_by: string | null; unit_price: number | null; lead_time_days: number | null; min_quantity: number | null; notes: string | null };
export type PortalRfqDetail = PortalRfq & { currency: string | null; valid_until: string | null; payment_terms: number | null; incoterm: string | null; reference: string | null; currencies: string[]; lines: PortalRfqLine[] };
export type PortalInvoice = { number: string; date: string; due: string | null; currency: string; total: number; status: "received" | "approved" | "partial" | "paid"; paid_on: string | null };
export type PortalSubmission = { id: string; kind: "confirmation" | "quote" | "shipment" | "invoice"; status: "pending" | "accepted" | "rejected"; comment: string | null; created_at: string; po_id: string | null; rfq_id: string | null; number: string; date: string | null };
export type PortalHome = { company: { name: string; address: string | null; phone: string | null; currency: string }; supplier: { name: string; currency: string | null };
  features: { allow_confirmations: boolean; allow_quotes: boolean; allow_shipments: boolean; allow_invoices: boolean; show_payments: boolean };
  orders: PortalOrder[]; rfqs: PortalRfq[]; invoices: PortalInvoice[] | null; submissions: PortalSubmission[] };
export type PortalSession = { token: string; session: string };

/** `message` est une clé, traduite par l'écran. */
export class PortalError extends Error {}

const KNOWN = ["invalid_link", "session_expired", "not_found", "order_closed", "rfq_closed", "feature_closed", "too_many", "date_required", "invalid_date", "shipment_empty", "invalid_quote", "currency_unknown",
  "invoice_number_required", "invoice_duplicate", "invalid_amount", "invalid_file", "file_too_large", "mail_unavailable", "refused"];
export const portalErrorKey = (error: unknown): string => (error instanceof PortalError && KNOWN.includes(error.message) ? error.message : "unavailable");

async function request(action: string, body: BodyInit, session?: string): Promise<Response> {
  const headers: Record<string, string> = body instanceof FormData ? {} : { "Content-Type": "application/json" };
  if (session) headers["X-Portal-Session"] = session;
  const response = await fetch(`${base()}/${action}`, { method: "POST", body, headers, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => { throw new PortalError("unavailable"); });
  if (response.ok) return response;
  const payload: unknown = await response.json().catch(() => null);
  const error = payload && typeof payload === "object" && "error" in payload ? payload.error : null;
  throw new PortalError(typeof error === "string" ? error : "unavailable");
}
export const portalCall = async <T,>(action: string, data: object, session?: string): Promise<T> => (await request(action, JSON.stringify(data), session)).json() as Promise<T>;
export const portalOrderPdf = async (session: string, poId: string): Promise<Blob> => (await request("document", JSON.stringify({ poId }), session)).blob();
export async function portalInvoice(session: string, data: object, file: File): Promise<void> {
  const form = new FormData();
  form.append("data", JSON.stringify(data));
  form.append("file", file);
  await request("invoice", form, session);
}

/** Le jeton suit le « # » : il n'est jamais envoyé au serveur web ni journalisé par lui. */
export const linkToken = (hash: string): string | null => /^#([0-9a-f]{64})$/.exec(hash)?.[1] ?? null;

const KEY = "qerp-supplier-portal";
/** Session gardée pour cet onglet seulement, et pour ce lien seulement. */
export function readSession(token: string | null): PortalSession | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as PortalSession | null;
    return saved && typeof saved.session === "string" && (!token || saved.token === token) ? saved : null;
  } catch { return null; }
}
export function saveSession(value: PortalSession | null) {
  try { if (value) sessionStorage.setItem(KEY, JSON.stringify(value)); else sessionStorage.removeItem(KEY); } catch { /* stockage refusé : la session vit le temps de la page */ }
}

/** Ce que le fournisseur doit faire en premier : commande sans date promise, demande de prix ouverte sans réponse. */
export function toDo(home: PortalHome): { orders: number; rfqs: number } {
  const answered = new Set(home.submissions.filter((s) => s.kind === "confirmation" && s.status === "pending").map((s) => s.po_id));
  return { orders: home.features.allow_confirmations ? home.orders.filter((o) => needsConfirmation(o) && !answered.has(o.id)).length : 0,
    rfqs: home.features.allow_quotes ? home.rfqs.filter((r) => r.open && r.answer === "invited").length : 0 };
}
export const needsConfirmation = (order: PortalOrder) => !order.confirmed && (order.status === "open" || order.status === "partial");
