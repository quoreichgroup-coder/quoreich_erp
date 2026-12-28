import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { notesModule, type Capability, type NoteDraft, type SmartNote, type SmartNotePage } from "@/lib/smart-notes";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase as any).rpc(fn, args);
  if (error) throw error;
  return data as T;
}
const at = (path: string, module: string) => `/api/v1/notes${path}?module=${encodeURIComponent(module)}`;

/** Module de la page courante où Smart Notes est en service pour l'appelant. À n'utiliser qu'avec le droit notes.use. */
export function useNotesModule() {
  const { user } = useAuth();
  const { data: tenantId } = useTenantId();
  const { pathname, search } = useLocation();
  const { data } = useQuery({
    queryKey: ["my-capabilities", user?.id, tenantId],
    enabled: Boolean(user?.id && tenantId),
    retry: false,
    staleTime: 60_000,
    queryFn: () => (isApiEnabled() ? apiGet<Capability[]>("/api/v1/capabilities/mine") : rpc<Capability[]>("my_capabilities")),
  });
  return notesModule(`${pathname}${search}`, data);
}

/** `gcTime: 0` : le contenu quitte la mémoire dès que le panneau se ferme. */
export function useSmartNotes(module: string, search: string, limit: number) {
  const { user } = useAuth();
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["smart-notes", user?.id, tenantId, module, search, limit],
    enabled: Boolean(user?.id && tenantId),
    retry: false,
    gcTime: 0,
    placeholderData: keepPreviousData,
    queryFn: () => (isApiEnabled()
      ? apiPost<SmartNotePage>(at("/search", module), { search, limit, offset: 0 })
      : rpc<SmartNotePage>("smart_notes_list", { _module: module, _search: search, _limit: limit, _offset: 0 })),
  });
}

/** Une sauvegarde retardée ne doit jamais partir avec la session d'une autre personne. */
async function sameSession(ownerId: string) {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user.id !== ownerId) throw new Error(tr("notes:session_changed"));
}

export async function saveNote(module: string, ownerId: string, draft: NoteDraft, server: { id: string; version: number } | null): Promise<SmartNote> {
  await sameSession(ownerId);
  if (!isApiEnabled()) return rpc("smart_note_save", { _module: module, _note: server ? { ...draft, id: server.id, expected_version: server.version } : draft });
  return server ? apiPut<SmartNote>(at(`/${server.id}`, module), { ...draft, expected_version: server.version }) : apiPost<SmartNote>(at("", module), draft);
}

export async function deleteNote(module: string, ownerId: string, server: { id: string; version: number }): Promise<void> {
  await sameSession(ownerId);
  if (isApiEnabled()) await apiDelete(`${at(`/${server.id}`, module)}&expectedVersion=${server.version}`);
  else await rpc("smart_note_delete", { _module: module, _note_id: server.id, _expected_version: server.version });
}
