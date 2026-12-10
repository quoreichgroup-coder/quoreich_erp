import { useAssetRows } from "@/hooks/use-asset-read";
export { useAssets, useAssetCategories, useAssetRegister, useAssetKpis, useAssetDisposals } from "@/hooks/use-asset-read";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { toast } from "sonner";
import type { FixedAssetPerms, FixedAssetRole } from "@/lib/fixed-assets-roles";
import { useTenantRoleMembers } from "@/hooks/use-role-members";
import { moduleRpc } from "@/api/rpc";

const FA_ROLES: FixedAssetRole[] = ["asset_clerk", "asset_accountant", "asset_controller", "asset_admin"];






// V75 : run_depreciation / dispose_asset (les anciennes fonctions, inutilisables, sont supprimées).
export { useRunDepreciation as useRunMonthlyDepreciation, useDisposeAsset as usePostAssetDisposal } from "@/hooks/use-asset-accounting";

/* ===== RBAC ===== */

export function useMyFixedAssetRoles(): FixedAssetPerms {
  // Même catalogue que les contrôles SQL V75, y compris pour un rôle standard personnalisé.
  const can = moduleCan(useMyAccess().data, "assets");
  const any = can("manage") || can("depreciate") || can("dispose") || can("settings");
  return {
    canCreate:           can("manage"),
    canEdit:             can("manage"),
    canPutInService:     can("manage"),
    canRunDepreciation:  can("depreciate"),
    canDispose:          can("dispose"),
    canManageCategories: can("settings"),
    canExport:           can("depreciate") || can("dispose"),
    canViewSensitive:    any,
  };
}

export function useTenantFixedAssetRoles() {
  return useTenantRoleMembers("tenant-fa-roles", FA_ROLES);
}

export function useAssignFixedAssetRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target_user: string; role: FixedAssetRole; action: "assign" | "revoke"; comment?: string }) => {
      const { error } = await moduleRpc("assets", "assign_fixed_asset_role", {
        p_target_user: input.target_user,
        p_role: input.role,
        p_action: input.action,
        p_comment: input.comment ?? null,
      } as never);
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ["tenant-fa-roles"] });
      qc.invalidateQueries({ queryKey: ["fa-role-audit"] });
      // Droits de l'utilisateur (my_access, V27) et matrice de /settings : le rôle y est recopié.
      qc.invalidateQueries({ queryKey: ["my-access"] });
      qc.invalidateQueries({ queryKey: ["authorizations"] });
      toast.success(vars.action === "assign" ? "Rôle attribué" : "Rôle révoqué");
    },
    onError: (e: Error) => toast.error(e.message),
  });
}


export function useFixedAssetRoleAudit() {
  return useAssetRows<{ id: string; created_at: string; actor_user_id: string; target_user_id: string | null; role: string | null; action: string; details: { comment?: string } | null }>({ key: "fa-role-audit", table: "fixed_asset_role_audit", endpoint: "/api/v1/assets/role-audit", order: "created_at", ascending: false });
}
