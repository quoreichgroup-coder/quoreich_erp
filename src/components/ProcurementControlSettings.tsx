import { useEffect, useState, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";
import { useMyAccess } from "@/hooks/use-my-access";

/*
 * Paramètres « Contrôles et suivi » des achats (V57) : aucune de ces règles n'est figée dans le
 * code ; la base les lit à chaque opération. Modifiables avec le droit procurement.settings.
 */
const METHODES: [string, string][] = [["bank_transfer", "Virement"], ["check", "Chèque"], ["cash", "Espèces"], ["mobile_money", "Mobile money"]];

export function ProcurementControlSettings() {
  const { data: s } = useProcurementSettings();
  const update = useUpdateProcurementSettings();
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("procurement.settings");
  const [dual, setDual] = useState(true);
  const [methods, setMethods] = useState<string[]>(["bank_transfer"]);
  const [grace, setGrace] = useState("0");
  const [lead, setLead] = useState("0");
  const [inclReq, setInclReq] = useState(true);
  const [inclRes, setInclRes] = useState(true);
  const [inclProd, setInclProd] = useState(true);
  const [serviceSecond, setServiceSecond] = useState(false);

  // Copie des réglages dans le formulaire une seule fois par ligne : une relecture en arrière-plan
  // (temps réel, invalidation) ne doit pas effacer une saisie en cours avant « Enregistrer ».
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!s || loadedFor.current === s.id) return;
    loadedFor.current = s.id;
    setDual(s.bank_dual_control ?? true);
    setMethods(s.bank_control_methods ?? ["bank_transfer"]);
    setGrace(String(s.followup_grace_days ?? 0));
    setLead(String(s.default_lead_time_days ?? 0));
    setInclReq(s.replenishment_include_requisitions ?? true);
    setInclRes(s.replenishment_include_reservations ?? true);
    setInclProd(s.replenishment_include_production ?? true);
    setGrni(s.grni_on_receipt ?? false);
    setServiceSecond(s.service_acceptance_second_person ?? false);
  }, [s]);

  const [grni, setGrni] = useState(false);
  const g = Number(grace), l = Number(lead);
  const error = !Number.isInteger(g) || g < 0 || g > 365 ? "Tolérance : de 0 à 365 jours."
    : !Number.isInteger(l) || l < 0 || l > 3650 ? "Délai par défaut : de 0 à 3 650 jours."
    : dual && methods.length === 0 ? "Choisissez au moins un mode de paiement contrôlé, ou désactivez le double contrôle." : null;

  const row = (id: string, label: string, help: string, checked: boolean, set: (v: boolean) => void) => (
    <div className="flex items-center justify-between gap-3 p-3 border border-border rounded">
      <div><Label htmlFor={id} className="text-xs font-medium">{label}</Label><p className="text-[11px] text-muted-foreground">{help}</p></div>
      <Switch id={id} checked={checked} onCheckedChange={set} disabled={!canEdit || !s} aria-label={label} />
    </div>
  );

  return (
    <Card className="border-border max-w-2xl">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Contrôles et suivi</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3">
        {!canEdit && <p className="text-xs text-muted-foreground">Lecture seule : le droit « Modifier les paramètres des achats » est requis.</p>}
        {row("set-dual", "Double contrôle des coordonnées bancaires",
          "Un compte ou un BIC modifié doit être validé par une autre personne avant tout paiement contrôlé.", dual, setDual)}
        <fieldset className="p-3 border border-border rounded space-y-2" disabled={!canEdit || !s || !dual}>
          <legend className="text-xs font-medium px-1">Modes de paiement soumis au double contrôle</legend>
          <div className="flex flex-wrap gap-4">
            {METHODES.map(([v, lbl]) => (
              <label key={v} className="min-h-11 flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={methods.includes(v)}
                  onChange={(e) => setMethods(e.target.checked ? [...methods, v] : methods.filter((m) => m !== v))} />{lbl}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="set-grace" className="text-xs">Tolérance avant « en retard » (jours)</Label>
            <Input id="set-grace" type="number" min={0} className="h-8 text-xs" value={grace} disabled={!canEdit || !s} onChange={(e) => setGrace(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="set-lead" className="text-xs">Délai de livraison par défaut (jours)</Label>
            <Input id="set-lead" type="number" min={0} className="h-8 text-xs" value={lead} disabled={!canEdit || !s} onChange={(e) => setLead(e.target.value)} />
            <p className="text-[10px] text-muted-foreground">Utilisé quand la fiche fournisseur n'a pas de délai.</p></div>
        </div>
        {row("set-req", "Stock prévisionnel : compter les demandes d'achat ouvertes",
          "Une demande non convertie évite de proposer deux fois le même besoin.", inclReq, setInclReq)}
        {row("set-res", "Stock prévisionnel : déduire les commandes clients non livrées",
          "Réserve le stock promis aux clients avant de calculer le besoin.", inclRes, setInclRes)}
        {row("set-prod", "Stock prévisionnel : compter les ordres de fabrication lancés",
          "Ajoute les produits attendus et réserve les composants encore à sortir. La réserve suit aussi le réglage précédent.", inclProd, setInclProd)}
        {row("set-grni", "Comptabiliser les réceptions en factures non parvenues (408)",
          "À la réception : achats / 408 au prix de la commande ; la facture solde le 408 et passe l'écart de prix en charge. À valider avec l'expert-comptable.", grni, setGrni)}
        {row("set-service-second", "Service fait attesté par une autre personne",
          "La réception d'un service doit être validée par une personne habilitée différente de l'auteur de la commande.", serviceSecond, setServiceSecond)}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        {canEdit && (
          <Button size="sm" disabled={!!error || update.isPending || !s?.id} onClick={() => update.mutate({
            id: s.id, bank_dual_control: dual, bank_control_methods: methods, followup_grace_days: g, default_lead_time_days: l,
            replenishment_include_requisitions: inclReq, replenishment_include_reservations: inclRes, replenishment_include_production: inclProd, grni_on_receipt: grni,
            service_acceptance_second_person: serviceSecond,
          })}>Enregistrer</Button>
        )}
      </CardContent>
    </Card>
  );
}
