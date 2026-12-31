import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiOpenFile, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { check } from "@/hooks/use-import-data";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";

/** Portail fournisseur (V660), côté société : API Java sur site ; RPC et fonction supplier-portal dans le nuage. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const API = "/api/v1/procurement";

/** Textes des courriels (V661) : la base rend le texte standard quand la société n'a pas écrit le sien. */
export const PORTAL_TEXTS = ["invite_subject", "invite_message", "rfq_subject", "rfq_message"] as const;
type PortalTexts = { [K in `${(typeof PORTAL_TEXTS)[number]}_${"fr" | "en"}`]?: string };
export type PortalSettings = PortalTexts & { enabled: boolean; portal_url: string | null; link_days: number; session_minutes: number; allow_confirmations: boolean; allow_quotes: boolean; allow_shipments: boolean;
  allow_invoices: boolean; show_payments: boolean; auto_confirm: boolean; mail_configured: boolean };
export type PortalAccess = { enabled: boolean; supplier_email: string | null; state: "none" | "revoked" | "closed" | "supplier_inactive" | "email_changed" | "expired" | "blocked" | "active"; email: string | null; language: "fr" | "en" | null;
  expires_at: string | null; invited_at: string | null; last_visit_at: string | null; link: string | null; mail_configured: boolean; sent?: boolean };
export type SubmissionKind = "confirmation" | "quote" | "shipment" | "invoice";
export type Submission = { id: string; kind: SubmissionKind; po_id: string | null; rfq_id: string | null; data: Record<string, unknown>; file_name: string | null; storage_path: string | null; status: "pending" | "accepted" | "rejected";
  automatic: boolean; comment: string | null; decided_at: string | null; ap_invoice_id: string | null; created_at: string; supplier_id: string;
  suppliers: { name: string }; purchase_orders: { po_number: string; supply_type: "local" | "import" } | null; rfqs: { rfq_number: string } | null };

async function invoke<T>(action: string, body: object): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`supplier-portal/${action}`, { body });
  if (!error) return data as T;
  const response: unknown = "context" in error ? error.context : null;
  const payload = response instanceof Response ? await response.json().catch(() => null) : null;
  throw Object.assign(new Error(typeof payload?.error === "string" ? payload.error : error.message), { code: payload?.code });
}
const mail = () => invoke<{ mail_configured: boolean }>("status", {}).then((r) => r.mail_configured, () => false);

export function usePortalSettings(enabled = true) {
  const { data: tenant } = useTenantId();
  return useQuery({ queryKey: ["supplier-portal-settings", tenant], enabled: Boolean(tenant) && enabled, retry: false,
    queryFn: async (): Promise<PortalSettings> => isApiEnabled() ? apiGet<PortalSettings>(`${API}/portal-settings`)
      : { ...await check<PortalSettings>(db.rpc("purchase_portal_settings_read")), mail_configured: await mail() } });
}
export function useSavePortalSettings() {
  const qc = useQueryClient();
  return useMutation({ retry: false, mutationFn: (data: Partial<PortalSettings>) => isApiEnabled() ? apiPut<PortalSettings>(`${API}/portal-settings`, data) : check<PortalSettings>(db.rpc("purchase_portal_settings_save", { _data: data })),
    onSuccess: () => Promise.all(["supplier-portal-settings", "supplier-portal-access"].map((key) => qc.invalidateQueries({ queryKey: [key] }))) });
}

export function usePortalAccess(supplier: string, enabled = true) {
  const { data: tenant } = useTenantId();
  return useQuery({ queryKey: ["supplier-portal-access", tenant, supplier], enabled: Boolean(tenant) && enabled, retry: false,
    queryFn: async (): Promise<PortalAccess> => isApiEnabled() ? apiGet<PortalAccess>(`${API}/suppliers/${supplier}/portal`)
      : { ...await check<PortalAccess>(db.rpc("purchase_portal_access_read", { _supplier: supplier })), mail_configured: await mail() } });
}
/** Ouvre ou prolonge l'accès ; `send` envoie l'invitation, `rfq` la rédige pour cette demande de prix. */
export function useInviteSupplier(supplier: string) {
  const qc = useQueryClient();
  return useMutation({ retry: false,
    mutationFn: ({ send, language, rfq }: { send: boolean; language: "fr" | "en"; rfq?: string }) => isApiEnabled()
      ? apiPost<PortalAccess>(`${API}/suppliers/${supplier}/portal`, { send, language, rfqId: rfq ?? null })
      : invoke<PortalAccess>("invite", { supplier_id: supplier, send, language, rfq_id: rfq ?? null }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["supplier-portal-access"] }) });
}
export function useRevokePortalAccess(supplier: string) {
  const qc = useQueryClient();
  return useMutation({ retry: false, mutationFn: () => isApiEnabled() ? apiPost<PortalAccess>(`${API}/suppliers/${supplier}/portal/revoke`, {}) : check<PortalAccess>(db.rpc("purchase_portal_revoke", { _supplier: supplier })),
    onSettled: () => qc.invalidateQueries({ queryKey: ["supplier-portal-access"] }) });
}

export function usePortalSubmissions(enabled = true) {
  const { data: tenant } = useTenantId();
  return useQuery({ queryKey: ["supplier-portal-submissions", tenant], enabled: Boolean(tenant) && enabled, retry: false, refetchOnWindowFocus: true,
    queryFn: (): Promise<Submission[]> => isApiEnabled() ? apiGet<Submission[]>(`${API}/portal-submissions`)
      : check<Submission[]>(db.from("purchase_portal_submissions").select("*, suppliers(name), purchase_orders(po_number, supply_type), rfqs(rfq_number)").neq("status", "superseded").order("created_at", { ascending: false }).limit(1000)) });
}
export function useDecideSubmission() {
  const qc = useQueryClient();
  return useMutation({ retry: false,
    mutationFn: ({ id, accept, comment }: { id: string; accept: boolean; comment: string }) => isApiEnabled()
      ? apiPost<{ status: string; ap_invoice_id?: string | null }>(`${API}/portal-submissions/${id}/decide`, { accept, comment })
      : check<{ status: string; ap_invoice_id?: string | null }>(db.rpc("purchase_portal_decide", { _id: id, _accept: accept, _comment: comment })),
    onSettled: () => Promise.all(["supplier-portal-submissions", "purchase-orders", "purchase-followup", "import-files", "tracking-status", "ap-invoices", "attachments"].map((key) => qc.invalidateQueries({ queryKey: [key] }))) });
}
export async function openSubmissionFile(s: Submission): Promise<void> {
  if (isApiEnabled()) return apiOpenFile(`${API}/portal-submissions/${s.id}/file`);
  const { data, error } = await supabase.storage.from("documents").createSignedUrl(s.storage_path!, 60);
  if (error) throw error;
  window.open(data.signedUrl, "_blank", "noopener");
}
