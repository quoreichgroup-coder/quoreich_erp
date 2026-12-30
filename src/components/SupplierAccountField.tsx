import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRevealSupplierAccount } from "@/hooks/use-ap-data";

/**
 * Compte bancaire d'une fiche existante (V616) : la fiche ne porte qu'un masque. `value` indéfini = compte inchangé,
 * null = compte à retirer, texte = nouveau compte complet.
 */
export function SupplierAccountField({ supplierId, masked, value, onChange, canReveal }: {
  supplierId: string; masked: string; value: string | null | undefined; onChange: (v: string | null | undefined) => void; canReveal: boolean;
}) {
  const { t } = useTranslation("payables");
  const reveal = useRevealSupplierAccount();
  const [clear, setClear] = useState<string | null>(null);
  const button = "h-auto min-h-11 px-0 text-xs sm:min-h-0";
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <Label htmlFor="sup-account" className="text-xs">{t("suppliers.account")}</Label>
      <Input id="sup-account" className="h-11 min-w-0 font-mono text-base sm:h-8 sm:text-xs" readOnly={typeof value !== "string"} autoComplete="off"
        placeholder={value === null ? t("suppliers.account_removed") : t("suppliers.account_new_ph")}
        value={typeof value === "string" ? value : value === null ? "" : clear ?? masked} onChange={(e) => onChange(e.target.value)} />
      <div className="flex flex-wrap gap-x-3">
        {value !== undefined ? <Button type="button" variant="link" className={button} onClick={() => onChange(undefined)}>{t("suppliers.account_keep")}</Button> : <>
          {canReveal && <Button type="button" variant="link" className={button} disabled={reveal.isPending}
            onClick={() => (clear ? setClear(null) : reveal.mutate(supplierId, { onSuccess: setClear }))}>{t(clear ? "suppliers.account_hide" : "suppliers.account_show")}</Button>}
          <Button type="button" variant="link" className={button} onClick={() => { setClear(null); onChange(""); }}>{t("suppliers.account_change")}</Button>
          <Button type="button" variant="link" className={`${button} text-destructive`} onClick={() => { setClear(null); onChange(null); }}>{t("suppliers.account_remove")}</Button>
        </>}
      </div>
    </div>
  );
}
