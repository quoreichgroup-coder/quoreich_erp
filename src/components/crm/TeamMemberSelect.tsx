import { useTranslation } from "react-i18next";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTenantProfiles } from "@/hooks/use-rbac-data";

const NONE = "none";

/** Un membre de la société, choisi par son nom : personne ne saisit d'identifiant technique. */
export function TeamMemberSelect({ value, onChange, label, placeholder, emptyLabel, disabled, className, id }: {
  value: string | null;
  onChange: (value: string | null) => void;
  label: string;
  placeholder?: string;
  /** Si fourni, propose « personne » avec ce libellé. */
  emptyLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const { t } = useTranslation("crm");
  const { data: profiles = [], isError } = useTenantProfiles();
  const members = [...profiles].sort((a, b) => (a.full_name ?? "").localeCompare(b.full_name ?? ""));
  const unknown = value && !members.some((m) => m.id === value);
  return (
    <>
      <Select value={value ?? (emptyLabel ? NONE : "")} onValueChange={(v) => onChange(v === NONE ? null : v)} disabled={disabled}>
        <SelectTrigger id={id} aria-label={label} className={className}><SelectValue placeholder={placeholder ?? t("team.choose")} /></SelectTrigger>
        <SelectContent>
          {emptyLabel && <SelectItem value={NONE}>{emptyLabel}</SelectItem>}
          {unknown && <SelectItem value={value}>{t("team.former_member")}</SelectItem>}
          {members.map((m) => <SelectItem key={m.id} value={m.id}>{m.full_name || t("team.unnamed")}</SelectItem>)}
        </SelectContent>
      </Select>
      {isError && <p role="alert" className="text-xs text-destructive">{t("team.unavailable")}</p>}
    </>
  );
}
