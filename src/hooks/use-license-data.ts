import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import type { ModuleName, ModuleStatus, PlanTier, LicenseType } from "@/lib/module-manager";
import { canonicalModule, canonicalModules } from "@/lib/module-catalog";
import { useTenantId } from "./use-tenant";
import { tr } from "@/i18n";

const db = supabase as any;
const source = () => isApiEnabled() ? "api" : "supabase";

function requireModule(value: string): ModuleName {
  const code = canonicalModule(value);
  if (!code) throw new Error(tr("modules:errors.unknownModule"));
  return code;
}

export interface ModuleActivationPreview {
  requested: ModuleName;
  modules: ModuleName[];
  already_active: ModuleName[];
}

function checkedPreview(value: ModuleActivationPreview, requested: ModuleName): ModuleActivationPreview {
  if (!value || canonicalModule(value.requested) !== requested || !Array.isArray(value.modules)
    || value.modules.some((code) => !canonicalModule(code)) || !canonicalModules(value.modules).includes(requested)
    || !Array.isArray(value.already_active) || value.already_active.some((code) => !canonicalModule(code))) {
    throw new Error(tr("modules:errors.invalidPreview"));
  }
  return { requested, modules: canonicalModules(value.modules), already_active: canonicalModules(value.already_active) };
}

// ─── Types mapped from DB rows ───

export interface LicenseRow {
  id: string;
  tenant_id: string;
  module_name: string;
  plan: string;
  license_type: string;
  start_date: string;
  end_date: string;
  max_users: number | null;
  active_users: number | null;
  is_active: boolean;
  created_at: string;
}

export interface TenantModuleRow {
  id: string;
  tenant_id: string;
  module_name: string;
  status: string;
  activated_at: string | null;
  deactivated_at: string | null;
  activated_by: string | null;
  license_id: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Hooks ───

export function useLicenses() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["licenses", tenantId, source()],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<LicenseRow[]>("/api/v1/admin/licenses");
      const { data, error } = await supabase
        .from("licenses")
        .select("*")
        .eq("tenant_id", tenantId!)
        .order("module_name");
      if (error) throw error;
      return (data || []) as LicenseRow[];
    },
  });
}

export function useTenantModules() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["tenant-modules", tenantId, source()],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async () => {
      let rows: TenantModuleRow[];
      if (isApiEnabled()) rows = await apiGet<TenantModuleRow[]>("/api/v1/admin/modules");
      else {
        const { data, error } = await supabase.from("tenant_modules").select("*").eq("tenant_id", tenantId!).order("module_name");
        if (error) throw error;
        rows = (data || []) as TenantModuleRow[];
      }
      return rows.flatMap((row) => {
        const code = canonicalModule(row.module_name);
        return code ? [{ ...row, module_name: code }] : [];
      });
    },
  });
}

export function usePreviewModuleActivation() {
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationKey: ["preview-module-activation", tenantId, source()],
    retry: false,
    mutationFn: async ({ moduleName }: { moduleName: string }) => {
      const code = requireModule(moduleName);
      if (!tenantId) throw new Error(tr("modules:errors.noTenant"));
      if (isApiEnabled()) return checkedPreview(await apiPost<ModuleActivationPreview>(`/api/v1/admin/modules/${code}/preview`, {}), code);
      const { data, error } = await db.rpc("preview_module_activation", { _module: code });
      if (error?.code === "22023" && /inconnu|unknown/i.test(error.message ?? "")) {
        throw new Error(tr("modules:errors.backendModuleUnavailable", { module: code }));
      }
      if (error) throw error;
      return checkedPreview(data, code);
    },
  });
}

function useInvalidateModules() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const dataSource = source();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ["tenant-modules", tenantId, dataSource] }),
    qc.invalidateQueries({ queryKey: ["active-modules", tenantId, dataSource] }),
  ]);
}

export function useActivateModule() {
  const invalidate = useInvalidateModules();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationKey: ["activate-module", tenantId, source()],
    retry: false,
    mutationFn: async ({ moduleName, modules }: { moduleName: string; modules: string[] }) => {
      const code = requireModule(moduleName);
      if (!tenantId) throw new Error(tr("modules:errors.noTenant"));
      if (!Array.isArray(modules) || modules.some((module) => !canonicalModule(module))) throw new Error(tr("modules:errors.invalidPreview"));
      const confirmed = canonicalModules(modules);
      if (!confirmed.includes(code)) throw new Error(tr("modules:errors.invalidPreview"));
      if (isApiEnabled()) {
        return apiPost(`/api/v1/admin/modules/${code}/activate`, { modules: confirmed });
      }
      const { data, error } = await db.rpc("activate_module_group", { _module: code, _modules: confirmed });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
}

export function useDeactivateModule() {
  const invalidate = useInvalidateModules();
  const { data: tenantId } = useTenantId();
  return useMutation({
    mutationKey: ["deactivate-module", tenantId, source()],
    retry: false,
    mutationFn: async ({ moduleName }: { moduleName: string }) => {
      const code = requireModule(moduleName);
      if (!tenantId) throw new Error(tr("modules:errors.noTenant"));
      if (isApiEnabled()) {
        return apiPost(`/api/v1/admin/modules/${code}/deactivate`, {});
      }
      const { data, error } = await db.rpc("deactivate_company_module", { _module: code });
      if (error) throw error;
      return data;
    },
    onSuccess: invalidate,
  });
}

// ─── Adapter: convert DB rows to module-manager License type ───

export function toLicense(row: LicenseRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    moduleName: canonicalModule(row.module_name) ?? row.module_name as ModuleName,
    plan: row.plan as PlanTier,
    licenseType: row.license_type as LicenseType,
    startDate: row.start_date,
    endDate: row.end_date,
    maxUsers: row.max_users ?? undefined,
    activeUsers: row.active_users ?? undefined,
    isActive: row.is_active,
  };
}

export function toModuleState(row: TenantModuleRow) {
  return {
    moduleName: canonicalModule(row.module_name) ?? row.module_name as ModuleName,
    status: row.status as ModuleStatus,
    activatedAt: row.activated_at ?? undefined,
    deactivatedAt: row.deactivated_at ?? undefined,
    activatedBy: row.activated_by ?? undefined,
    licenseId: row.license_id ?? undefined,
  };
}
