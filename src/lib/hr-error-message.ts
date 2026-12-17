import { isTranslationKey } from "@/i18n/errors";

import { tr } from "@/i18n";
export function hrErrorMessage(error: unknown): string | null {
  if (error instanceof Error) return error.message;
  if (!error || typeof error !== "object") return null;
  const detail = error as { message?: unknown; code?: unknown; hint?: unknown };
  if (typeof detail.message !== "string" || !detail.message.trim()) return null;
  if (detail.code === "PGRST202") {
    const target = /list_hr_payroll_components/.test(detail.message)
      ? tr("hr:hr_error_message.v84_rubriques_de_paie")
      : /employee_number|movement_references/.test(detail.message)
        ? tr("hr:hr_error_message.v95_matricules_et_referentiels_de_mouvem")
        : tr("hr:hr_error_message.la_migration_rh_paie_correspondante");
    return tr("hr:hr_error_message.rpc_non_trouvee_par_supabase_data", { target: target });
  }
  if (detail.code === "42501") return tr("hr:hr_error_message.acces_refuse_par_postgresql_attribuer_le");
  const code = typeof detail.code === "string" && detail.code ? ` (${detail.code})` : "";
  // Une clé de traduction (V155, ex. « errors:posting.account_missing ») n'est pas un conseil à afficher.
  const hint = typeof detail.hint === "string" && detail.hint.trim() && !isTranslationKey(detail.hint) ? ` — ${detail.hint}` : "";
  return `${detail.message}${code}${hint}`;
}
