import { readAll } from "@/lib/all-pages";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId, useTenantId } from "@/hooks/use-tenant";
import type { ProjectCloseControl, ProjectFigures, ProjectOpenStatus, ProjectStatus } from "@/lib/projects";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";

/*
 * Projets (V111) : fiches, budget par compte, chiffres (project_financials) et grand livre du projet
 * (project_ledger), lus dans la comptabilité ; statut par project_set_status. V472 : coûts portés à l'actif,
 * grand livre sur une période. V473 : pièces en cours avant clôture, budgets par section du module Budget,
 * réglages (dates prévues, statuts ouverts aux pièces, contrôle de clôture).
 */
const db = supabase as any;

export interface Project extends ProjectFigures {
  id: string; project_code: string; name: string; status: ProjectStatus; description: string | null; customer_id: string | null;
  project_manager: string | null; department: string | null; start_date: string | null; end_date: string | null; completion_pct: number | null;
  analytic_value_id: string | null; status_reason: string | null; customer?: { name: string } | null;
}
export interface ProjectBudgetLine { id: string; project_id: string; gl_account_id: string; amount: number; description: string | null }
export interface ProjectLedgerRow { entry_id: string; piece_number: string; entry_date: string; journal_code: string; source: string; account_code: string;
  account_name: string; account_type: string; description: string; debit: number; credit: number;
  /** V633 : « pending » = écriture en attente de transfert, déjà comptée au réalisé. */ entry_status?: string }
export type ProjectDocumentKind = "PR" | "PO" | "AP" | "AR" | "NDF" | "JE";
export interface ProjectOpenDocument { kind: ProjectDocumentKind; doc_id: string; doc_number: string | null; doc_status: string; doc_date: string | null; amount: number }
export interface ProjectSectionBudget { budget_id: string; budget_name: string; fiscal_year: string; is_control: boolean; planned: number }
export interface ProjectSettingsRow {
  project_axis_id: string; include_requisitions_in_commitments: boolean;
  enforce_planned_dates: boolean; open_statuses: ProjectOpenStatus[]; close_control: ProjectCloseControl;
}

// Valeurs par défaut de la base (V473) quand la ligne ne porte pas encore les colonnes.
const settingsRow = (d: any): ProjectSettingsRow => ({
  project_axis_id: d.project_axis_id, include_requisitions_in_commitments: Boolean(d.include_requisitions_in_commitments),
  enforce_planned_dates: Boolean(d.enforce_planned_dates),
  open_statuses: Array.isArray(d.open_statuses) && d.open_statuses.length ? d.open_statuses : ["active"],
  close_control: (["off", "warn", "block"] as const).includes(d.close_control) ? d.close_control : "warn",
});

export function useProjectSettings() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["project-settings", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/projects/settings"), error: null } : await db.from("project_settings").select("*").eq("tenant_id", tenantId).maybeSingle();
      if (error) throw error;
      return data ? settingsRow(data) : null;
    },
  });
}

export function useSaveProjectSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: ProjectSettingsRow) => {
      // Les cinq réglages, et eux seuls ; « active » reste toujours ouvert aux pièces (contrainte de la base).
      const s = { project_axis_id: v.project_axis_id, include_requisitions_in_commitments: v.include_requisitions_in_commitments,
        enforce_planned_dates: v.enforce_planned_dates, open_statuses: [...new Set<ProjectOpenStatus>(["active", ...v.open_statuses])], close_control: v.close_control };
      if (isApiEnabled()) { await apiPut("/api/v1/projects/settings", s); return; }
      const tenant_id = await fetchTenantId();
      const { data, error } = await db.from("project_settings").upsert({ tenant_id, ...s, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" }).select("tenant_id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("projects:hooks.settings_right"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["project-settings"] }); toast.success(tr("projects:hooks.settings_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useProjects() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["projects", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<Project[]> => {
      const viaApi = async () => { const [pp, ff] = await Promise.all([apiGet<any[]>("/api/v1/projects"), apiPost<any[]>("/api/v1/projects/actions/project_financials", { _from: null, _to: null })]);
        return [{ data: pp, error: null }, { data: ff, error: null }] as const; };
      const [p, f] = isApiEnabled() ? await viaApi() : await Promise.all([
        readAll(db.from("projects").select("*, customer:customers(name)").eq("tenant_id", tenantId).order("project_code")),
        readAll(db.rpc("project_financials", { _from: null, _to: null }), "project_id"),
      ]);
      if (p.error) throw p.error;
      if (f.error) throw f.error;
      const fig = new Map<string, any>((f.data ?? []).map((r: any) => [r.project_id, r]));
      return (p.data ?? []).map((r: any) => {
        const x = fig.get(r.id) ?? {};
        return { ...r, budget_costs: Number(x.budget_costs ?? 0), budget_revenue: Number(x.budget_revenue ?? 0), actual_costs: Number(x.actual_costs ?? 0),
          actual_revenue: Number(x.actual_revenue ?? 0), committed: Number(x.committed ?? 0), capitalized: Number(x.capitalized ?? 0) };
      });
    },
  });
}

/** Projets à choisir dans un autre module (notes de frais, risques) : ni budget, ni coûts. */
export function useProjectChoices() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["projects", tenantId, "choices"],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<Pick<Project, "id" | "project_code" | "name" | "status">[]> => {
      if (isApiEnabled()) return apiGet("/api/v1/projects/choices");
      const { data, error } = await readAll(db.from("projects").select("id, project_code, name, status").eq("tenant_id", tenantId).order("project_code"));
      if (error) throw error;
      return data ?? [];
    },
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => { for (const k of ["projects", "project-budget", "project-ledger", "project-open-documents", "project-section-budgets", "analytics-setup"]) qc.invalidateQueries({ queryKey: [k] }); };
}

export function useSaveProject() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: Partial<Project> & { project_code: string; name: string }) => {
      if (isApiEnabled()) {
        const row = { name: v.name.trim(), description: v.description ?? null, customer_id: v.customer_id || null, project_manager: v.project_manager ?? null,
          department: v.department ?? null, start_date: v.start_date || null, end_date: v.end_date || null, completion_pct: v.completion_pct ?? 0 };
        if (v.id) { await apiPatch(`/api/v1/projects/${v.id}`, row); return v.id; }
        return (await apiPost<{ id: string }>("/api/v1/projects", { project_code: v.project_code, status: v.status ?? "planned", ...row })).id;
      }
      const row = { name: v.name.trim(), description: v.description ?? null, customer_id: v.customer_id || null, project_manager: v.project_manager ?? null,
        department: v.department ?? null, start_date: v.start_date || null, end_date: v.end_date || null, completion_pct: v.completion_pct ?? 0 };
      if (v.id) {
        const { data, error } = await db.from("projects").update(row).eq("id", v.id).select("id");
        if (error) throw error;
        if (!data?.length) throw new Error(tr("projects:hooks.manage_right"));
        return v.id;
      }
      const tenant_id = await fetchTenantId();
      const { data, error } = await db.from("projects").insert({ tenant_id, project_code: v.project_code, status: v.status ?? "planned", ...row }).select("id").single();
      if (error) throw new Error(/duplicate key|unique/i.test(error.message) ? tr("projects:hooks.code_exists") : /row-level security/i.test(error.message) ? tr("projects:hooks.manage_right") : error.message);
      return data.id as string;
    },
    onSuccess: () => { invalidate(); toast.success(tr("projects:hooks.project_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useSetProjectStatus() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id: string; status: ProjectStatus; reason?: string }) => {
      if (isApiEnabled()) { await apiPost("/api/v1/projects/actions/project_set_status", { _project: v.id, _status: v.status, _reason: v.reason ?? null }); return; }
      const { error } = await db.rpc("project_set_status", { _project: v.id, _status: v.status, _reason: v.reason ?? null });
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); toast.success(tr("projects:hooks.status_changed")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function useProjectBudget(projectId: string | null) {
  return useQuery({
    queryKey: ["project-budget", projectId],
    enabled: Boolean(projectId),
    queryFn: async (): Promise<ProjectBudgetLine[]> => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any[]>(`/api/v1/projects/${projectId}/budget`), error: null } : await readAll(db.from("project_budget_lines").select("*").eq("project_id", projectId));
      if (error) throw error;
      return (data ?? []).map((l: any) => ({ ...l, amount: Number(l.amount) }));
    },
  });
}

export function useSaveProjectBudgetLine() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id?: string; project_id: string; gl_account_id: string; amount: number; description?: string | null; remove?: boolean }) => {
      if (isApiEnabled()) {
        if (v.remove && v.id) { await apiDelete(`/api/v1/projects/budget-lines/${v.id}`); return; }
        const row = { gl_account_id: v.gl_account_id, amount: v.amount, description: v.description ?? null };
        await (v.id ? apiPatch(`/api/v1/projects/budget-lines/${v.id}`, row) : apiPost("/api/v1/projects/budget-lines", { project_id: v.project_id, ...row }));
        return;
      }
      if (v.remove && v.id) {
        const { data, error } = await db.from("project_budget_lines").delete().eq("id", v.id).select("id");
        if (error) throw error;
        if (!data?.length) throw new Error(tr("projects:hooks.budget_right"));
        return;
      }
      const tenant_id = await fetchTenantId();
      const row = { gl_account_id: v.gl_account_id, amount: v.amount, description: v.description ?? null };
      const { data, error } = v.id
        ? await db.from("project_budget_lines").update(row).eq("id", v.id).select("id")
        : await db.from("project_budget_lines").insert({ tenant_id, project_id: v.project_id, ...row }).select("id");
      if (error) throw new Error(/duplicate key|unique/i.test(error.message) ? tr("projects:hooks.account_in_budget") : error.message);
      if (!data?.length) throw new Error(tr("projects:hooks.budget_right"));
    },
    onSuccess: () => { invalidate(); toast.success(tr("projects:hooks.budget_saved")); },
    onError: (e: Error) => toast.error(e.message),
  });
}

/** Grand livre du projet (V472), sur une période facultative (dates AAAA-MM-JJ ; vide = sans borne). */
export function useProjectLedger(projectId: string | null, from?: string | null, to?: string | null) {
  const _from = from || null;
  const _to = to || null;
  return useQuery({
    queryKey: ["project-ledger", projectId, _from, _to],
    enabled: Boolean(projectId),
    retry: false,
    queryFn: async (): Promise<ProjectLedgerRow[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiPost<any[]>("/api/v1/projects/actions/project_ledger", { _project: projectId, _from, _to }), error: null }
        // Sans période, seul le projet est envoyé : la lecture reste possible sur une base qui n'a pas encore V472.
        : await readAll(db.rpc("project_ledger", { _project: projectId, ...(_from ? { _from } : {}), ...(_to ? { _to } : {}) })
          .order("entry_date", { ascending: false }).order("piece_number", { ascending: false }), "entry_id", "account_code", "debit", "credit", "description");
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, debit: Number(r.debit), credit: Number(r.credit) }));
    },
  });
}

/** Pièces en cours du projet (V473) : demandes, commandes, factures, notes de frais, écritures non soldées. Droit projects.close ou projects.manage. */
export function useProjectOpenDocuments(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["project-open-documents", projectId],
    enabled: Boolean(projectId) && enabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    queryFn: async (): Promise<ProjectOpenDocument[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiPost<any[]>("/api/v1/projects/actions/project_open_documents", { _project: projectId }), error: null }
        : await readAll(db.rpc("project_open_documents", { _project: projectId }), "kind", "doc_number", "doc_id");
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, amount: Number(r.amount ?? 0) }));
    },
  });
}

/** Budgets approuvés du module Budget portant la section du projet (V473) : le contrôle bloquant est le leur. */
export function useProjectSectionBudgets(projectId: string | null) {
  return useQuery({
    queryKey: ["project-section-budgets", projectId],
    enabled: Boolean(projectId),
    retry: false,
    queryFn: async (): Promise<ProjectSectionBudget[]> => {
      const { data, error } = isApiEnabled()
        ? { data: await apiPost<any[]>("/api/v1/projects/actions/project_section_budgets", { _project: projectId }), error: null }
        : await db.rpc("project_section_budgets", { _project: projectId });
      if (error) throw error;
      return (data ?? []).map((r: any) => ({ ...r, is_control: Boolean(r.is_control), planned: Number(r.planned ?? 0) }));
    },
  });
}
