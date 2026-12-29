import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { tr } from "@/i18n";

/** Nom d'un membre de la société ; jamais l'identifiant technique : sans nom connu, « Membre de la société ». */
export function useMemberName() {
  const { data: profiles } = useTenantProfiles();
  const { i18n } = useTranslation();
  const language = i18n.language;
  return useCallback((id: string | null | undefined) =>
    id ? profiles?.find((p) => p.id === id)?.full_name?.trim() || tr("inventory:control.member") : "—",
  // La langue change le texte de repli.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [profiles, language]);
}
