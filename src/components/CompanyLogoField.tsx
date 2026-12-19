import { useId } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoFileError, readLogoFile } from "@/lib/company-logo";

/**
 * Logo de la société (V331) : aperçu, choix d'un fichier PNG ou JPEG, retrait. Contrôlé : l'écran parent
 * garde la valeur et ne l'envoie à set_company_identity que si elle a changé (clé absente = logo conservé).
 */
export function CompanyLogoField({ value, onChange, disabled = false }: {
  value: string | null;
  onChange: (logo: string | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation("setup");
  const id = useId();
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      onChange(await readLogoFile(file));
    } catch (e) {
      toast.error(t(`logo.errors.${e instanceof LogoFileError ? e.reason : "read"}`));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3" data-testid="company-logo">
      <div className="flex h-14 w-40 shrink-0 items-center justify-center rounded border border-dashed border-border bg-muted/30">
        {value ? <img src={value} alt={t("logo.alt")} className="max-h-12 max-w-[9.5rem] object-contain" />
          : <span className="text-[11px] text-muted-foreground">{t("logo.none")}</span>}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <Label className="text-xs" htmlFor={id}>{t("logo.label")}</Label>
        <Input id={id} type="file" accept="image/png,image/jpeg" className="h-8 text-xs" disabled={disabled}
          onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
        <p className="text-[11px] text-muted-foreground">{t("logo.help")}</p>
      </div>
      {!disabled && value && <Button type="button" size="sm" variant="outline" className="text-xs" onClick={() => onChange(null)}>{t("logo.remove")}</Button>}
    </div>
  );
}
