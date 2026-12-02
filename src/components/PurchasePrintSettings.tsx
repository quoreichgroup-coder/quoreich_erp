import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";
import { useAPGeneralSettings, useUpdateAPGeneralSettings } from "@/hooks/use-ap-data";
import { AP_DOCS, DEFAULT_SIGNATURES, DOC_LABELS, TERMS_COLUMN, signatureIssues, signaturesColumn, type PurchasePrintDoc } from "@/lib/purchase-print";

/*
 * Paramètres d'impression des pièces d'achat (V160) : mentions par pièce et cadres de signature.
 * scope « procurement » = demandes, commandes, réceptions, demandes de prix, retours, dossiers d'import
 * (droit procurement.settings) ; scope « ap » = factures, avis de paiement, avances, avoirs (droit ap.settings).
 */
const PROCUREMENT_DOCS: PurchasePrintDoc[] = ["requisition", "po", "receipt", "rfq", "rfq_comparison", "return", "import_file"];
const MAX = 4;

type Form = Record<string, unknown>;

function SignatureFields({ doc, value, onChange, disabled }: { doc: PurchasePrintDoc; value: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  const label = `Signatures — ${DOC_LABELS[doc]}`;
  return (
    <fieldset className="min-w-0 space-y-2" disabled={disabled} data-testid={`print-signatures-${doc}`}>
      <legend className="text-xs font-medium">{label}</legend>
      {value.length === 0 && <p className="text-xs text-muted-foreground">Aucun cadre de signature sur cette pièce.</p>}
      {value.map((s, i) => (
        <div key={i} className="flex min-w-0 flex-wrap gap-2">
          <Input aria-label={`${label}, case ${i + 1}`} maxLength={60} className="h-11 min-w-0 flex-1 text-base sm:h-8 sm:text-xs" value={s}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} />
          <Button type="button" variant="outline" size="sm" className="h-11 text-xs sm:h-8" onClick={() => onChange(value.filter((_, j) => j !== i))}>Retirer</Button>
        </div>
      ))}
      {value.length < MAX && (
        <Button type="button" variant="outline" size="sm" className="h-11 text-xs sm:h-8" onClick={() => onChange([...value, ""])}>Ajouter une case</Button>
      )}
    </fieldset>
  );
}

export function PurchasePrintSettings({ scope }: { scope: "procurement" | "ap" }) {
  const proc = useProcurementSettings();
  const ap = useAPGeneralSettings();
  const updateProc = useUpdateProcurementSettings();
  const updateAp = useUpdateAPGeneralSettings();
  const q = scope === "ap" ? ap : proc;
  const docs = scope === "ap" ? AP_DOCS : PROCUREMENT_DOCS;
  const right = scope === "ap" ? "ap.settings" : "procurement.settings";
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes(right);
  const [form, setForm] = useState<Form | null>(null);
  // Copie une seule fois par ligne de réglages : une relecture en arrière-plan n'écrase pas la saisie.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    const row = q.data as Form | null | undefined;
    if (q.isSuccess && loadedFor.current !== String(row?.id ?? row?.tenant_id ?? "none")) {
      loadedFor.current = String(row?.id ?? row?.tenant_id ?? "none");
      const f: Form = { print_signatures: row?.print_signatures !== false };
      for (const d of docs) {
        const col = signaturesColumn(d);
        f[col] = Array.isArray(row?.[col]) ? [...(row![col] as string[])] : [...DEFAULT_SIGNATURES[d]];
        const t = TERMS_COLUMN[d];
        if (t) f[t] = (row?.[t] as string | null) ?? "";
      }
      setForm(f);
    }
  }, [q.isSuccess, q.data, docs]);

  if (q.isError) return <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>;
  if (!form) return <div className="p-6"><Loader2 className="h-4 w-4 animate-spin" /></div>;
  const row = q.data as Form | null;
  const issue = docs.map((d) => signatureIssues(form[signaturesColumn(d)] as string[])).find(Boolean) ?? null;
  const save = () => {
    const patch: Form = { print_signatures: form.print_signatures };
    for (const d of docs) {
      patch[signaturesColumn(d)] = (form[signaturesColumn(d)] as string[]).map((s) => s.trim());
      const t = TERMS_COLUMN[d];
      if (t) patch[t] = String(form[t] ?? "").trim() || null;
    }
    if (scope === "ap") updateAp.mutate(patch);
    else if (row?.id) updateProc.mutate({ id: String(row.id), ...patch });
  };
  const pending = updateAp.isPending || updateProc.isPending;
  return (
    <section className="min-w-0 max-w-3xl space-y-5 rounded-lg border border-border bg-card p-4 sm:p-5" data-testid={`purchase-print-settings-${scope}`}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold">Impression des pièces</h3>
        <p className="text-xs text-muted-foreground">Mentions imprimées sous les totaux et cadres de signature de chaque pièce. Aucune mention n'est imposée ; jusqu'à quatre cadres par pièce.</p>
        {!canEdit && <p className="text-xs text-muted-foreground">Lecture seule : droit « {right} » requis pour modifier.</p>}
      </div>
      <label className="flex min-h-11 items-center gap-3 text-xs sm:min-h-0">
        <Switch checked={form.print_signatures !== false} disabled={!canEdit} aria-label="Imprimer les cadres de signature"
          onCheckedChange={(v) => setForm({ ...form, print_signatures: v })} />
        Imprimer les cadres de signature
      </label>
      {docs.map((d) => {
        const t = TERMS_COLUMN[d];
        return (
          <div key={d} className="min-w-0 space-y-3 border-t border-border pt-4">
            <h4 className="text-xs font-semibold">{DOC_LABELS[d]}</h4>
            {t && <div className="min-w-0 space-y-1.5">
              <Label htmlFor={`print-terms-${d}`} className="text-xs">Mentions — {DOC_LABELS[d]}</Label>
              <Textarea id={`print-terms-${d}`} maxLength={2000} rows={3} disabled={!canEdit} className="text-base sm:text-xs"
                value={String(form[t] ?? "")} onChange={(e) => setForm({ ...form, [t]: e.target.value })} />
            </div>}
            <SignatureFields doc={d} disabled={!canEdit || form.print_signatures === false} value={form[signaturesColumn(d)] as string[]}
              onChange={(v) => setForm({ ...form, [signaturesColumn(d)]: v })} />
          </div>
        );
      })}
      {issue && <p className="text-xs text-destructive" role="alert">{issue}</p>}
      <Button className="h-11 sm:h-9" disabled={!canEdit || !!issue || pending || (scope === "procurement" && !row?.id)} onClick={save}
        data-testid={`purchase-print-save-${scope}`}>{pending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Enregistrer</Button>
    </section>
  );
}
