import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { apiDelete, apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import type { CalcMode, CalcValue } from "@/lib/calculator";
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

/** `newId` : identifiant d'une note à créer ; `editor` et `seq` : quel éditeur écrit, et sa combientième sauvegarde. */
export interface SaveStamp { newId: string; editor: string; seq: number }
export async function saveNote(module: string, ownerId: string, draft: NoteDraft, server: { id: string; version: number } | null, stamp: SaveStamp): Promise<SmartNote> {
  await sameSession(ownerId);
  const note = { ...draft, id: server?.id ?? stamp.newId, editor: stamp.editor, editor_seq: stamp.seq, ...(server && { expected_version: server.version }) };
  if (!isApiEnabled()) return rpc("smart_note_save", { _module: module, _note: note });
  return server ? apiPut<SmartNote>(at(`/${server.id}`, module), note) : apiPost<SmartNote>(at("", module), note);
}

export async function deleteNote(module: string, ownerId: string, server: { id: string; version: number }): Promise<void> {
  await sameSession(ownerId);
  if (isApiEnabled()) await apiDelete(`${at(`/${server.id}`, module)}&expectedVersion=${server.version}`);
  else await rpc("smart_note_delete", { _module: module, _note_id: server.id, _expected_version: server.version });
}

export interface CalculationEntry extends CalcValue { mode: CalcMode; expression: string; unit: string | null }
export interface SmartCalculation { id: string; mode: CalcMode; expression: string; result: string; rounded: boolean; unit: string | null; created_at: string }

/** Historique personnel des calculs (V571), lu seulement quand l'onglet est ouvert. */
export function useSmartCalculations(module: string, enabled: boolean) {
  const { user } = useAuth();
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["smart-calculations", user?.id, tenantId, module],
    enabled: Boolean(enabled && user?.id && tenantId),
    retry: false,
    gcTime: 0,
    queryFn: () => (isApiEnabled() ? apiGet<SmartCalculation[]>(at("/calculations", module)) : rpc<SmartCalculation[]>("smart_calculations_list", { _module: module })),
  });
}

export function useCalculationHistory(module: string, ownerId: string) {
  const qc = useQueryClient();
  const onSettled = () => { void qc.invalidateQueries({ queryKey: ["smart-calculations"] }); };
  const add = useMutation({
    gcTime: 0,
    mutationFn: async ({ value, ...rest }: CalculationEntry) => {
      await sameSession(ownerId);
      const entry = { ...rest, result: value };
      return isApiEnabled() ? apiPost<string>(at("/calculations", module), entry) : rpc<string>("smart_calculation_add", { _module: module, _entry: entry });
    },
    onSettled,
  });
  /** Un calcul, ou tout l'historique sans identifiant. */
  const clear = useMutation({
    mutationFn: async (id?: string) => {
      await sameSession(ownerId);
      if (isApiEnabled()) await apiDelete(at(`/calculations${id ? `/${id}` : ""}`, module));
      else await rpc("smart_calculations_clear", { _module: module, _calculation_id: id ?? null });
    },
    onSettled,
  });
  return { add, clear };
}
