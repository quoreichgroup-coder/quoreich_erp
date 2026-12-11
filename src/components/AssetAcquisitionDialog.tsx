import { useId, useState } from "react";
import { FilePlus2 } from "lucide-react";
import { toast } from "sonner";
import { useAssetCategoriesV75 } from "@/hooks/use-asset-accounting";
import { useAssetAcquisitionSources, useCancelAssetAcquisition, useCreateAssetFromInvoice } from "@/hooks/use-asset-acquisition";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AssetAcquisitionDialog({ disabled = false, primary = false }: { disabled?: boolean; primary?: boolean } = {}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState({ tenantId: undefined as string | undefined, lineId: "", categoryId: "", date: "" });
  const sources = useAssetAcquisitionSources(open);
  const categories = useAssetCategoriesV75();
  const create = useCreateAssetFromInvoice();
  const loading = sources.isLoading || categories.isLoading;
  const failed = sources.isError || categories.isError;
  const line = choice.tenantId === sources.tenantId ? sources.data?.find(row => row.line_id === choice.lineId) : undefined;
  const matchingCategories = categories.data?.filter(category => category.gl_asset_account_id === line?.account_id
    && (category.useful_life_years ?? 0) > 0) ?? [];
  const categoryId = matchingCategories.some(category => category.id === choice.categoryId)
    ? choice.categoryId : matchingCategories.length === 1 ? matchingCategories[0].id : "";
  const category = matchingCategories.find(row => row.id === categoryId);
  const date = choice.date || line?.invoice_date || "";

  return (
    <Dialog open={open} onOpenChange={next => {
      if (create.isPending) return;
      if (next) {
        setChoice({ tenantId: sources.tenantId, lineId: "", categoryId: "", date: "" });
        create.reset();
      }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant={primary ? "default" : "outline"} disabled={disabled}>
          <FilePlus2 aria-hidden="true" className="mr-2 size-4" /> Depuis une facture fournisseur
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Créer depuis une facture fournisseur</DialogTitle>
          <DialogDescription>La fiche reprend la ligne déjà comptabilisée. Le code est attribué à la création.</DialogDescription>
        </DialogHeader>
        {failed ? (
          <div className="space-y-2" role="alert">
            {sources.isError && <p className="text-sm text-destructive">{sources.error?.message ?? "Les lignes de facture sont indisponibles."}</p>}
            {categories.isError && <p className="text-sm text-destructive">{categories.error?.message ?? "Les catégories sont indisponibles."}</p>}
            <Button type="button" variant="outline" onClick={() => {
              if (sources.isError) void sources.refetch();
              if (categories.isError) void categories.refetch();
            }}>Réessayer</Button>
          </div>
        ) : loading ? (
          <p role="status" className="text-sm text-muted-foreground">Chargement des lignes et catégories…</p>
        ) : !sources.data?.length ? (
          <p className="text-sm text-muted-foreground">Aucune ligne de facture comptabilisée sur un compte d’immobilisation n’est disponible.</p>
        ) : (
          <form className="grid gap-4" onSubmit={event => {
            event.preventDefault();
            if (!line || !category || date < line.invoice_date || create.isPending) return;
            create.mutate({ _line: line.line_id, _category: category.id, _in_service_date: date }, {
              onSuccess: ({ asset_code }) => {
                toast.success(`Immobilisation ${asset_code} créée`);
                setOpen(false);
              },
            });
          }}>
            <div className="grid gap-2">
              <Label htmlFor={`${id}-source`}>Ligne de facture</Label>
              <select id={`${id}-source`} className={selectClass} value={line?.line_id ?? ""} required disabled={create.isPending}
                onChange={event => {
                  setChoice({ tenantId: sources.tenantId, lineId: event.target.value, categoryId: "", date: "" });
                  create.reset();
                }}>
                <option value="">Sélectionner une ligne</option>
                {sources.data.map(row => (
                  <option key={row.line_id} value={row.line_id}>
                    {row.invoice_number} · {row.supplier_name} · Ligne {row.line_no} · {row.description}
                  </option>
                ))}
              </select>
            </div>
            {line && (
              <>
                <dl className="grid grid-cols-2 gap-3 rounded-md border p-3 text-sm">
                  <div><dt className="text-muted-foreground">Coût d’acquisition</dt><dd className="font-medium">{formatNumber(Number(line.acquisition_cost), { maximumFractionDigits: 2 })} {line.currency}</dd></div>
                  <div><dt className="text-muted-foreground">Date d’acquisition</dt><dd>{formatDate(line.invoice_date)}</dd></div>
                  <div><dt className="text-muted-foreground">Compte</dt><dd>{line.account_code}</dd></div>
                  <div><dt className="text-muted-foreground">Quantité de la ligne</dt><dd>{formatNumber(Number(line.quantity), { maximumFractionDigits: 4 })}</dd></div>
                </dl>
                {matchingCategories.length === 0 ? (
                  <p className="text-sm text-destructive" role="alert">Configurez une catégorie sur le compte {line.account_code} pour utiliser cette ligne.</p>
                ) : (
                  <div className="grid gap-2">
                    <Label htmlFor={`${id}-category`}>Catégorie</Label>
                    <select id={`${id}-category`} className={selectClass} required value={categoryId} disabled={create.isPending}
                      onChange={event => { setChoice(current => ({ ...current, categoryId: event.target.value })); create.reset(); }}>
                      <option value="">Sélectionner une catégorie</option>
                      {matchingCategories.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                    </select>
                    {category && <p className="text-sm text-muted-foreground">
                      {category.depreciation_method === "declining_balance" ? "Dégressif" : "Linéaire"} · {category.useful_life_years} an(s)
                    </p>}
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor={`${id}-date`}>Date de mise en service</Label>
                  <Input id={`${id}-date`} type="date" min={line.invoice_date} value={date} required disabled={create.isPending}
                    onChange={event => { setChoice(current => ({ ...current, date: event.target.value })); create.reset(); }} />
                </div>
              </>
            )}
            {create.error && <p className="text-sm text-destructive" role="alert">{create.error.message}</p>}
            <DialogFooter>
              <DialogClose asChild><Button type="button" variant="outline" disabled={create.isPending}>Fermer</Button></DialogClose>
              <Button type="submit" disabled={!line || !category || date < line.invoice_date || create.isPending}>
                {create.isPending ? "Création…" : "Créer l’immobilisation"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AssetAcquisitionCancellation({ asset, onDone, disabled = false }: {
  asset: { id: string; source_ap_invoice_line_id?: string | null };
  onDone?: () => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const cancel = useCancelAssetAcquisition();
  if (!asset.source_ap_invoice_line_id) return null;

  return (
    <Dialog open={open} onOpenChange={next => {
      if (cancel.isPending) return;
      if (next) { setReason(""); cancel.reset(); }
      setOpen(next);
    }}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>Annuler la création depuis la facture</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Annuler la création de l’immobilisation</DialogTitle>
          <DialogDescription>Si la fiche est encore inutilisée, cette opération la retire du registre et rend la ligne de facture disponible.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={event => {
          event.preventDefault();
          if (!reason.trim() || cancel.isPending) return;
          cancel.mutate({ _asset: asset.id, _reason: reason.trim() }, {
            onSuccess: () => {
              toast.success("Création annulée");
              setOpen(false);
              onDone?.();
            },
          });
        }}>
          <div className="grid gap-2">
            <Label htmlFor={id}>Motif</Label>
            <Textarea id={id} value={reason} onChange={event => { setReason(event.target.value); cancel.reset(); }} required disabled={cancel.isPending} />
          </div>
          {cancel.error && <p className="text-sm text-destructive" role="alert">{cancel.error.message}</p>}
          <DialogFooter>
            <DialogClose asChild><Button type="button" variant="outline" disabled={cancel.isPending}>Fermer</Button></DialogClose>
            <Button type="submit" variant="destructive" disabled={!reason.trim() || cancel.isPending}>
              {cancel.isPending ? "Annulation…" : "Confirmer l’annulation"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
