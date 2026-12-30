import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";
import { useAPGeneralSettings, useUpdateAPGeneralSettings } from "@/hooks/use-ap-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";
import { APPROVAL_SEPARATIONS, approvalSeparation } from "@/lib/approval-separation";

/** Qui ne peut pas approuver une pièce (V610). Seul l'administrateur change la règle ; la base trace le changement. */
function SeparationField({ id, label = "approval_separation.label", value, disabled, onChange }: { id: string; label?: string; value: unknown; disabled: boolean; onChange: (v: string) => void }) {
  const { t } = useTranslation("settings");
  const { data: access } = useMyAccess();
  const isAdmin = (access?.roles ?? []).includes("admin");
  return (
    <div className="mb-4 max-w-2xl space-y-1.5 rounded-lg border border-border bg-card p-4">
      <Label htmlFor={id} className="text-xs font-medium">{t(label)}</Label>
      <select id={id} className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-xs disabled:opacity-60"
        value={approvalSeparation(value)} disabled={disabled || !isAdmin} onChange={(e) => onChange(e.target.value)}>
        {APPROVAL_SEPARATIONS.map((v) => <option key={v} value={v}>{t(`approval_separation.${v}`)}</option>)}
      </select>
      <p className="text-[11px] text-muted-foreground">{t(isAdmin ? "approval_separation.hint" : "approval_separation.admin_only")}</p>
    </div>
  );
}

export function ProcurementSeparationSetting() {
  const { data: s } = useProcurementSettings();
  const update = useUpdateProcurementSettings();
  return <SeparationField id="procurement-approval-separation" value={s?.approval_separation} disabled={!s?.id || update.isPending}
    onChange={(approval_separation) => update.mutate({ id: s.id, approval_separation })} />;
}

export function APSeparationSetting() {
  const { data: s } = useAPGeneralSettings();
  const update = useUpdateAPGeneralSettings();
  return <SeparationField id="ap-approval-separation" value={s?.approval_separation} disabled={!s || update.isPending}
    onChange={(approval_separation) => update.mutate({ approval_separation })} />;
}

/** Propositions de paiement (V627) : même choix, même garde en base. */
export function APPaymentSeparationSetting() {
  const { data: s } = useAPGeneralSettings();
  const update = useUpdateAPGeneralSettings();
  return <SeparationField id="ap-payment-separation" label="approval_separation.payment_label" value={s?.payment_separation} disabled={!s || update.isPending}
    onChange={(payment_separation) => update.mutate({ payment_separation })} />;
}
