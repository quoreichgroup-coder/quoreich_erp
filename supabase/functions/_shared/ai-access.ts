// Accès aux analyses IA demandées par une personne : même règle que la route Java /api/v1/ai
// (services/api/src/main/resources/module-access.json) : administrateur de la société et module Reporting actif.
// Le planificateur (clé de service) n'y passe pas : la planification est déjà réservée à l'administrateur.
interface RpcClient {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

export const AI_REFUSED = "Accès refusé à ce module dans la société courante";

export async function mayRunAi(user: RpcClient): Promise<boolean> {
  const [access, active] = await Promise.all([
    user.rpc("my_access"),
    user.rpc("company_module_active", { _module: "Reporting" }),
  ]);
  const roles = (access.data as { roles?: unknown } | null)?.roles;
  return !access.error && !active.error && active.data === true && Array.isArray(roles) && roles.includes("admin");
}
