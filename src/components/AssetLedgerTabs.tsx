import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { AssetReadError } from "@/components/AssetReadError";
import { useAssets, type AssetDepreciationEntry } from "@/hooks/use-asset-read";
import { useAssetDisposals, useMyFixedAssetRoles } from "@/hooks/use-fixed-assets-data";
import { useAssetDepreciationEntries, useAssetDepreciationGaps, useCancelAssetDisposal, useDepreciationRuns } from "@/hooks/use-asset-accounting";
import { canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { statusLabel } from "@/lib/gl-labels";

/*
 * Immobilisations et grand livre (V454, V455) : calculs d'amortissements, cessions avec leur résultat et leur
 * annulation, écritures du module. Chaque pièce mène à son écriture dans le grand livre.
 */

/** Numéro de pièce cliquable : ouvre l'écriture dans Grand livre → Transactions. */
export function EntryLink({ entryId, children }: { entryId?: string | null; children: React.ReactNode }) {
  if (!entryId) return <>{children}</>;
  return <Link className="text-primary underline underline-offset-2" to={`/journal/transactions?entry=${entryId}`} title="Ouvrir l'écriture dans le grand livre">{children}</Link>;
}

const RUN_STATUS: Record<string, string> = { posted: "Comptabilisé", reversed: "Contre-passé" };
const DISPOSAL_TYPE: Record<string, string> = { sale: "Cession", scrap: "Mise au rebut" };

/** Historique des calculs d'amortissements : période, fiches, total, écriture, motif de contre-passation. */
export function AssetRunsTable() {
  const perms = useMyFixedAssetRoles();
  const runs = useDepreciationRuns();
  if (runs.isError) return <AssetReadError title="Calculs d'amortissements indisponibles" query={runs as never} />;
  if (runs.isPending) return <Skeleton className="h-40" />;
  const rows = (runs.data ?? []) as (NonNullable<typeof runs.data>[number] & { journal_entry_id?: string | null })[];
  return (
    <Card className="border-border"><CardContent className="p-0">
      <Table aria-label="Calculs d'amortissements" data-testid="asset-runs" mobileColumns={[
        { label: "Mois", kind: "primary" }, { label: "Immobilisations" }, { label: "Total" }, { label: "État" }, { label: "Écriture" }, { label: "Motif", wide: true }]}>
        <TableHeader><TableRow className="bg-muted/30"><TableHead>Mois</TableHead><TableHead className="text-right">Immobilisations</TableHead>
          <TableHead className="text-right">Total des dotations</TableHead><TableHead>État</TableHead><TableHead>Écriture</TableHead><TableHead>Motif de contre-passation</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">Aucun calcul d'amortissements enregistré.</TableCell></TableRow>}
          {rows.map((r) => (
            <TableRow key={r.id} className="text-xs" data-testid="asset-run-row">
              <TableCell className="font-mono">{r.period}</TableCell>
              <TableCell className="text-right font-mono">{r.assets_count}</TableCell>
              <TableCell className="text-right font-mono">{maskAmount(perms, r.total == null ? null : Number(r.total))}</TableCell>
              <TableCell><StatusBadge status={r.status === "posted" ? "success" : "warning"} label={RUN_STATUS[r.status] ?? statusLabel(r.status)} /></TableCell>
              <TableCell>{r.journal_entry_id ? <EntryLink entryId={r.journal_entry_id}>Voir l'écriture</EntryLink> : "—"}</TableCell>
              <TableCell className="max-w-[320px] whitespace-normal text-muted-foreground">{r.reversal_reason || "—"}</TableCell>
            </TableRow>))}
        </TableBody>
      </Table>
    </CardContent></Card>
  );
}

/** Cessions et mises au rebut : prix, valeur nette, plus ou moins-value, écriture, annulation motivée. */
export function AssetDisposalsTable() {
  const perms = useMyFixedAssetRoles();
  const disposals = useAssetDisposals();
  const assets = useAssets();
  const cancel = useCancelAssetDisposal();
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [target, setTarget] = useState<{ id: string; label: string } | null>(null);
  const [reason, setReason] = useState("");
  const names = useMemo(() => new Map((assets.data ?? []).map((a) => [a.id, `${a.asset_code} · ${a.name}`])), [assets.data]);
  if (disposals.isError) return <AssetReadError title="Cessions indisponibles" query={disposals} />;
  if (disposals.isLoading) return <Skeleton className="h-40" />;
  const rows = (disposals.data ?? []) as (NonNullable<typeof disposals.data>[number] & { source_sale?: unknown })[];
  const total = rows.reduce((s, d) => s + Number(d.gain_loss ?? 0), 0);
  return (
    <>
      <Card className="border-border"><CardContent className="p-0">
        <Table aria-label="Cessions et mises au rebut" data-testid="asset-disposals" mobileColumns={[
          { label: "Immobilisation", kind: "primary" }, { label: "Date" }, { label: "Type" }, { label: "Prix" }, { label: "Valeur nette" },
          { label: "Résultat" }, { label: "Écriture" }, { label: "Actions", kind: "actions" }]}>
          <TableHeader><TableRow className="bg-muted/30"><TableHead>Immobilisation</TableHead><TableHead>Date</TableHead><TableHead>Type</TableHead>
            <TableHead className="text-right">Prix de cession</TableHead><TableHead className="text-right">Valeur nette à la sortie</TableHead>
            <TableHead className="text-right">Plus ou moins-value</TableHead><TableHead>Écriture</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">Aucune cession ni mise au rebut.</TableCell></TableRow>}
            {rows.map((d) => {
              const label = names.get(d.asset_id) ?? d.asset_id;
              const result = d.gain_loss == null ? null : Number(d.gain_loss);
              return (
                <TableRow key={d.id} className="text-xs" data-testid="asset-disposal-row">
                  <TableCell className="font-medium">{label}</TableCell>
                  <TableCell className="font-mono text-muted-foreground">{d.disposal_date}</TableCell>
                  <TableCell>{DISPOSAL_TYPE[d.disposal_type] ?? d.disposal_type}</TableCell>
                  <TableCell className="text-right font-mono">{maskAmount(perms, d.sale_price == null ? null : Number(d.sale_price))}</TableCell>
                  <TableCell className="text-right font-mono">{maskAmount(perms, d.net_book_value_at_disposal == null ? null : Number(d.net_book_value_at_disposal))}</TableCell>
                  <TableCell className={`text-right font-mono ${result != null && result < 0 ? "text-destructive" : ""}`}>{maskAmount(perms, result)}</TableCell>
                  <TableCell><EntryLink entryId={d.journal_entry_id}>{d.entry?.piece_number ?? "—"}</EntryLink></TableCell>
                  <TableCell>{canDo(perms, "dispose") && (d.source_sale
                    ? <span className="text-muted-foreground" title="Cession issue d'une facture client : elle suit la facture">Facture client</span>
                    : <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={(e) => { trigger.current = e.currentTarget; setReason(""); setTarget({ id: d.id, label }); }}>Annuler la cession</Button>)}</TableCell>
                </TableRow>);
            })}
          </TableBody>
        </Table>
        {rows.length > 0 && <p className="border-t border-border p-3 text-xs text-muted-foreground" data-testid="asset-disposals-total">
          Résultat cumulé des sorties : <span className="font-mono text-foreground">{maskAmount(perms, total)}</span></p>}
      </CardContent></Card>
      <Dialog open={!!target} onOpenChange={(open) => { if (!open && !cancel.isPending) setTarget(null); }}>
        <DialogContent returnFocusRef={trigger}>
          <DialogHeader><DialogTitle>Annuler la cession</DialogTitle>
            <DialogDescription>{target?.label} : l'écriture de sortie est contre-passée, l'encaissement repris et la fiche remise en service. Refusé si des amortissements ont été calculés depuis le mois de la cession.</DialogDescription></DialogHeader>
          <div className="grid gap-2"><Label htmlFor="fa-cancel-disposal-reason">Motif (obligatoire)</Label>
            <Input id="fa-cancel-disposal-reason" className="h-11 text-base" value={reason} disabled={cancel.isPending} onChange={(e) => setReason(e.target.value)} /></div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={cancel.isPending} onClick={() => setTarget(null)}>Fermer</Button>
            <Button type="button" variant="destructive" disabled={!reason.trim() || cancel.isPending}
              onClick={() => target && cancel.mutate({ disposal: target.id, reason: reason.trim() }, { onSuccess: () => setTarget(null) })}>
              {cancel.isPending ? "Annulation…" : "Annuler la cession"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

type LedgerRow = { entryId: string; piece: string; date: string; type: string; assets: number; amount: number | null; status: string };

/** Écritures du module : une ligne par écriture (un calcul regroupe ses dotations), avec le lien vers le grand livre. */
export function AssetEntriesTable() {
  const perms = useMyFixedAssetRoles();
  const assets = useAssets();
  const entries = useAssetDepreciationEntries();
  const disposals = useAssetDisposals();
  const rows = useMemo(() => {
    const byEntry = new Map<string, LedgerRow>();
    const add = (entryId: string | null | undefined, piece: string | undefined, date: string, type: string, amount: number | null, status: string | undefined) => {
      if (!entryId) return;
      const row = byEntry.get(entryId);
      if (row) { row.assets += 1; row.amount = row.amount == null || amount == null ? null : row.amount + amount; if (date > row.date) row.date = date; }
      else byEntry.set(entryId, { entryId, piece: piece ?? "—", date, type, assets: 1, amount, status: status ?? "unavailable" });
    };
    for (const a of assets.data ?? []) add(a.source_posting?.journal_entry_id, a.source_posting?.piece_number, a.acquisition_date, "Acquisition", a.acquisition_cost == null ? null : Number(a.acquisition_cost), a.source_posting?.status);
    for (const d of (entries.data ?? []) as (AssetDepreciationEntry & { entry?: { piece_number: string; status: string } | null })[])
      if (d.kind !== "disposal") add(d.journal_entry_id, d.entry?.piece_number, d.period_date, "Dotations", d.amount == null ? null : Number(d.amount), d.entry?.status);
    for (const d of disposals.data ?? []) add(d.journal_entry_id, d.entry?.piece_number, d.disposal_date, d.disposal_type === "scrap" ? "Mise au rebut" : "Cession", d.sale_price == null ? null : Number(d.sale_price), d.entry?.status);
    return [...byEntry.values()].sort((a, b) => b.date.localeCompare(a.date) || b.piece.localeCompare(a.piece));
  }, [assets.data, entries.data, disposals.data]);
  const failed = [assets, entries, disposals].find((q) => q.isError);
  if (failed) return <AssetReadError title="Écritures des immobilisations indisponibles" query={failed} />;
  if ([assets, entries, disposals].some((q) => q.isLoading)) return <Skeleton className="h-40" />;
  return (
    <Card className="border-border"><CardContent className="p-0">
      <Table aria-label="Écritures des immobilisations" data-testid="asset-entries" mobileColumns={[
        { label: "Pièce", kind: "primary" }, { label: "Date" }, { label: "Nature" }, { label: "Immobilisations" }, { label: "Montant" }, { label: "État" }]}>
        <TableHeader><TableRow className="bg-muted/30"><TableHead>Pièce</TableHead><TableHead>Date</TableHead><TableHead>Nature</TableHead>
          <TableHead className="text-right">Immobilisations</TableHead><TableHead className="text-right">Montant</TableHead><TableHead>État</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">Aucune écriture d'immobilisation : les acquisitions saisies au registre sans facture n'en créent pas.</TableCell></TableRow>}
          {rows.slice(0, 200).map((r) => (
            <TableRow key={r.entryId} className="text-xs" data-testid="asset-entry-row">
              <TableCell className="font-mono"><EntryLink entryId={r.entryId}>{r.piece}</EntryLink></TableCell>
              <TableCell className="font-mono text-muted-foreground">{r.date}</TableCell>
              <TableCell>{r.type}</TableCell>
              <TableCell className="text-right font-mono">{r.assets}</TableCell>
              <TableCell className="text-right font-mono">{maskAmount(perms, r.amount)}</TableCell>
              <TableCell><StatusBadge status={r.status === "posted" ? "success" : "warning"} label={statusLabel(r.status)} /></TableCell>
            </TableRow>))}
        </TableBody>
      </Table>
      {rows.length > 200 && <p className="border-t border-border p-3 text-xs text-muted-foreground">Les 200 écritures les plus récentes sont affichées ({rows.length} au total) : le grand livre les liste toutes.</p>}
    </CardContent></Card>
  );
}

/**
 * Confirmation avant de comptabiliser les dotations d'un mois : les immobilisations concernées sont listées,
 * l'écriture n'est passée qu'après accord (le calcul était lancé d'un clic, sans aperçu).
 */
type RunConfirmProps = { period: string; open: boolean; pending: boolean; onClose: () => void; onConfirm: () => void; returnFocusRef?: React.RefObject<HTMLButtonElement | null> };
export function DepreciationRunConfirm(props: RunConfirmProps) {
  // Monté à l'ouverture seulement : l'aperçu n'est lu que lorsqu'il est demandé.
  return props.open ? <DepreciationRunConfirmBody {...props} /> : null;
}
function DepreciationRunConfirmBody({ period, open, pending, onClose, onConfirm, returnFocusRef }: RunConfirmProps) {
  const month = period.slice(0, 7);
  const gaps = useAssetDepreciationGaps(month);
  const list = gaps.data ?? [];
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <DialogContent returnFocusRef={returnFocusRef as never}>
        <DialogHeader><DialogTitle>Calculer les amortissements de {month}</DialogTitle>
          <DialogDescription>Une écriture de dotations est comptabilisée pour le mois. Elle se contre-passe par « Contre-passer le dernier calcul ».</DialogDescription></DialogHeader>
        <div className="space-y-2 text-xs" data-testid="depreciation-preview">
          {gaps.isPending ? <Skeleton className="h-16" /> : gaps.isError ? <p className="text-destructive">Aperçu indisponible : {(gaps.error as Error).message}</p> : list.length === 0
            ? <p>Aucune immobilisation en attente de dotation pour ce mois : le calcul ne comptabilisera rien.</p>
            : <>
              <p><span className="font-semibold">{list.length}</span> immobilisation(s) recevront leur dotation de {month} :</p>
              <ul className="max-h-48 overflow-y-auto rounded-md border border-border p-2">
                {list.slice(0, 50).map((g) => <li key={g.asset_id} className="flex justify-between gap-2"><span className="font-mono">{g.asset_code}</span><span className="truncate text-muted-foreground">{g.name}{g.category ? ` · ${g.category}` : ""}</span></li>)}
              </ul>
              {list.length > 50 && <p className="text-muted-foreground">… et {list.length - 50} autre(s).</p>}
            </>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>Annuler</Button>
          <Button type="button" disabled={pending || gaps.isPending} onClick={onConfirm}>{pending ? "Calcul en cours…" : "Comptabiliser les dotations"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
