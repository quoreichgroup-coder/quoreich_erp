import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CustomerDraft } from "@/hooks/use-crm-data";

const FIELDS = ["name", "email", "phone", "address", "tax_id"] as const;

/** Champs d'un client proposé : les mêmes à la proposition et à la validation. */
export function CustomerFields({ value, onChange }: { value: CustomerDraft; onChange: (patch: Partial<CustomerDraft>) => void }) {
  const { t } = useTranslation("crm");
  const id = useId();
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {FIELDS.map((key) => (
        <div key={key} className={`space-y-1 ${key === "name" ? "sm:col-span-2" : ""}`}>
          <Label htmlFor={`${id}-${key}`} className="text-[11px]">{t(`customer.${key}`)}</Label>
          <Input id={`${id}-${key}`} value={value[key]} maxLength={key === "name" ? 200 : 500} required={key === "name"}
            onChange={(e) => onChange({ [key]: e.target.value })} className="h-8 text-xs" />
        </div>
      ))}
    </div>
  );
}
