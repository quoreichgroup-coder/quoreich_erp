import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";

export async function saveDocumentDraft(kind: "PR" | "PO" | "AP", id: string | null, tenant: string | null | undefined,
  header: object, lines: object[], analytics?: Record<string, string>) {
  if (!tenant) throw new Error(tr("documents:draft.no_active_company"));
  const { data, error } = await (supabase as any).rpc("save_document_draft", {
    _kind: kind, _id: id, _expected_tenant: tenant, _header: header, _lines: lines, _analytics: analytics ?? null,
  });
  if (error) throw error;
  return data;
}
