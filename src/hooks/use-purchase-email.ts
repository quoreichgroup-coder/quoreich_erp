import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { check } from "@/hooks/use-import-data";
import { useTenantId } from "@/hooks/use-tenant";
import { supabase } from "@/integrations/supabase/client";

/** Bon de commande par courriel (V652) : API Java sur site, fonction purchase-email dans le nuage. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const API = "/api/v1/procurement";

export type MailLanguage = "fr" | "en";
type Texts = { subject_fr: string; message_fr: string; subject_en: string; message_en: string };
export type PurchaseEmailSettings = Texts & { enabled: boolean; reply_to: string | null; copy_to: string | null; default_language: MailLanguage;
  company_email: string | null; company_name: string; configured: boolean };
export type SentOrder = { id: string; edition_id: string; recipient: string; copy_to: string | null; subject: string; message: string; reference: string;
  status: "pending" | "sending" | "sent" | "uncertain" | "failed"; error: string | null; created_at: string; sender: string | null };
export type OrderEmailDraft = { enabled: boolean; configured: boolean; language: MailLanguage; texts: Texts; recipient: string | null; copy_to: string | null; reply_to: string | null;
  edition: { id: string; reference: string; status: "queued" | "rendering" | "ready" | "failed"; outdated: boolean } | null; history: SentOrder[] };
export type OrderEmail = { edition_id: string; recipient: string; copy_to: string; subject: string; message: string; again: boolean };

/** La fonction nuage répond en JSON même quand elle refuse : reprendre son message. */
async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("purchase-email", { body });
  if (!error) return data as T;
  const response: unknown = "context" in error ? error.context : null;
  const payload = response instanceof Response ? await response.json().catch(() => null) : null;
  throw Object.assign(new Error(typeof payload?.error === "string" ? payload.error : error.message), { code: payload?.code });
}

/** Fonction absente ou serveur de courriel non réglé : l'écran le dit au lieu d'échouer. */
const configured = () => invoke<{ configured: boolean }>({ action: "status" }).then((r) => r.configured, () => false);

export function usePurchaseEmailSettings(enabled = true) {
  const { data: tenant } = useTenantId();
  return useQuery({ queryKey: ["purchase-email-settings", tenant], enabled: Boolean(tenant) && enabled, retry: false,
    queryFn: async (): Promise<PurchaseEmailSettings> => isApiEnabled() ? apiGet<PurchaseEmailSettings>(`${API}/email-settings`)
      : { ...await check<PurchaseEmailSettings>(db.rpc("purchase_email_settings_read")), configured: await configured() } });
}

export function useSavePurchaseEmailSettings() {
  const qc = useQueryClient();
  return useMutation({ retry: false,
    mutationFn: (data: Partial<PurchaseEmailSettings>) => isApiEnabled() ? apiPut<PurchaseEmailSettings>(`${API}/email-settings`, data)
      : check<PurchaseEmailSettings>(db.rpc("purchase_email_settings_save", { _data: data })),
    onSuccess: () => Promise.all(["purchase-email-settings", "purchase-order-email"].map((key) => qc.invalidateQueries({ queryKey: [key] }))) });
}

/** `waiting` : le document joint est en cours de création, on relit jusqu'à ce qu'il soit prêt. */
export function useOrderEmailDraft(po: string, waiting: boolean) {
  const { data: tenant } = useTenantId();
  return useQuery({ queryKey: ["purchase-order-email", tenant, po], enabled: Boolean(tenant), retry: false,
    refetchInterval: ({ state }) => waiting && state.status !== "error" && state.data?.edition?.status !== "ready" && state.data?.edition?.status !== "failed" ? 1500 : false,
    queryFn: async (): Promise<OrderEmailDraft> => {
      if (isApiEnabled()) return apiGet<OrderEmailDraft>(`${API}/purchase-orders/${po}/email`);
      const draft = await check<OrderEmailDraft>(db.rpc("purchase_order_email_draft", { _po: po }));
      return { ...draft, configured: draft.enabled ? await configured() : false };
    } });
}

export function useSendOrderEmail(po: string) {
  const qc = useQueryClient();
  return useMutation({ retry: false,
    mutationFn: (mail: OrderEmail) => isApiEnabled()
      ? apiPost<SentOrder>(`${API}/purchase-orders/${po}/email`, { editionId: mail.edition_id, recipient: mail.recipient, copyTo: mail.copy_to, subject: mail.subject, message: mail.message, again: mail.again })
      : invoke<SentOrder>({ action: "send", po_id: po, ...mail }),
    // Une réponse perdue ne dit pas si le message est parti : le journal fait foi, on le relit toujours.
    onSettled: () => qc.invalidateQueries({ queryKey: ["purchase-order-email"] }) });
}
