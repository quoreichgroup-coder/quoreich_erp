import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AssetReadError } from "@/components/AssetReadError";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { useTreasuryAccounts } from "@/hooks/use-treasury-accounts";
import {
  useAssetAccounts, useAssetCategoriesV75, useAssetSettings, useDisposeAsset, useSaveAssetCategory, useSaveAssetSettings, type AssetCategory, type AssetSettings,
} from "@/hooks/use-asset-accounting";

/*
 * Immobilisations (V75) : catégories (comptes 2x / 28x / 68x), paramètres de l'amortissement dégressif
 * et du prorata, sortie d'une immobilisation (cession ou mise au rebut) comptabilisée selon SYSCOHADA.
 */
const today = () => new Date().toISOString().slice(0, 10);

export function AssetDisposalForm({ asset, onDone }: { asset: { id: string; asset_code: string; status: string }; onDone?: () => void }) {
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("assets.dispose");
  const dispose = useDisposeAsset();
  const { data: treasury = [] } = useTreasuryAccounts();
  const accounts = treasury.filter((a) => a.is_active);
  const [f, setF] = useState({ date: today(), type: "sale" as "sale" | "scrap", price: "", proceeds: "receivable" as "receivable" | "bank", notes: "", bankAccount: "" });
  const cashed = f.type === "sale" && f.proceeds === "bank";
  if (!can || asset.status === "disposed") return null;
  const price = f.type === "scrap" ? 0 : Number(f.price.replace(",", "."));
  return (
    <section aria-label="Sortie de l'immobilisation" className="border border-border rounded-md p-3 space-y-2 text-xs">
      <p className="font-medium">Sortie de l'immobilisation {asset.asset_code}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-type">Type</Label>
          <select id="dsp-type" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as "sale" | "scrap" })}>
            <option value="sale">Cession (vente)</option><option value="scrap">Mise au rebut</option></select></div>
        <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-date">Date de sortie</Label><Input id="dsp-date" type="date" className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
        {f.type === "sale" && <>
          <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-price">Prix de cession</Label><Input id="dsp-price" inputMode="decimal" className="h-8 text-xs text-right" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="dsp-proceeds">Prix</Label>
            <select id="dsp-proceeds" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.proceeds} onChange={(e) => setF({ ...f, proceeds: e.target.value as "receivable" | "bank" })}>
              <option value="receivable">À encaisser (créance sur cession)</option><option value="bank">Encaissé (compte de trésorerie)</option></select></div>
          {cashed && <div className="col-span-1 sm:col-span-2 space-y-1"><Label className="text-xs" htmlFor="dsp-bank">Compte de trésorerie qui reçoit le prix</Label>
            <select id="dsp-bank" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.bankAccount} onChange={(e) => setF({ ...f, bankAccount: e.target.value })}>
              <option value="">— choisir —</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            {accounts.length === 0 && <p className="text-[11px] text-muted-foreground">Aucun compte de trésorerie actif : créez-le dans Trésorerie → Données de base, ou laissez le prix à encaisser.</p>}</div>}
        </>}
        <div className="col-span-1 sm:col-span-2 space-y-1"><Label className="text-xs" htmlFor="dsp-notes">Observations</Label><Input id="dsp-notes" className="h-8 text-xs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
      </div>
      <p className="text-[11px] text-muted-foreground">Comptabilise la dotation du mois jusqu'à la date, la sortie (amortissements, valeur nette en 81, coût) et le prix en 82 par la créance sur cession. Un prix encaissé crée en plus le mouvement de trésorerie sur le compte choisi. Les mois précédents doivent être amortis.</p>
      <Button size="sm" className="h-8 text-xs" disabled={dispose.isPending || !f.date || (f.type === "sale" && !(price > 0)) || (cashed && !f.bankAccount)}
        onClick={() => dispose.mutate({ asset: asset.id, date: f.date, type: f.type, price, proceeds: f.proceeds, notes: f.notes, bankAccount: f.bankAccount }, { onSuccess: onDone })}>
        {f.type === "sale" ? "Comptabiliser la cession" : "Comptabiliser la mise au rebut"}</Button>
    </section>
  );
}

export function AssetCategoriesPanel() {
  const { data: tenantId } = useTenantId();
  return <AssetCategoriesBody key={tenantId ?? "pending"} />;
}

function AssetCategoriesBody() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("assets.settings");
  const categoriesQuery = useAssetCategoriesV75();
  const accountsQuery = useAssetAccounts();
  const { data: categories = [] } = categoriesQuery;
  const { data: gl = [] } = accountsQuery;
  const save = useSaveAssetCategory();
  const [edit, setEdit] = useState<(Omit<AssetCategory, "id"> & { id?: string }) | null>(null);
  const label = (id: string | null) => { const g = gl.find((x) => x.id === id); return g ? `${g.code} — ${g.name}` : "—"; };
  const pick = (prefix: RegExp) => gl.filter((g) => prefix.test(g.code)).sort((a, b) => a.code.localeCompare(b.code));
  const usable = (id: string | null, prefix: RegExp) => gl.some(g => g.id === id && g.is_active && !g.is_header && prefix.test(g.code));
  if (categoriesQuery.isError) return <AssetReadError title="Catégories indisponibles" query={categoriesQuery} />;
  if (accountsQuery.isError) return <AssetReadError title="Comptes des immobilisations indisponibles" query={accountsQuery} />;
  if (categoriesQuery.isLoading || accountsQuery.isLoading) return <Skeleton className="h-48" />;
  return (
    <Card className="border-border max-w-4xl">
      <CardHeader className="p-4 pb-2 flex flex-wrap flex-row items-center justify-between gap-2"><CardTitle className="text-sm">Catégories et comptes</CardTitle>
        {canEdit && <Button size="sm" className="h-8 text-xs" onClick={() => setEdit({ name: "", depreciation_method: "straight_line", useful_life_years: 5, gl_asset_account_id: null, gl_depreciation_account_id: null, gl_expense_account_id: null })}>Nouvelle catégorie</Button>}</CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <Table aria-label="Catégories et comptes" className="w-full" data-testid="asset-categories" mobileColumns={[
          { label: "Catégorie", kind: "primary" }, { label: "Durée" }, { label: "Immobilisation", wide: true },
          { label: "Amortissements", wide: true }, { label: "Dotation", wide: true }, { label: "Actions", kind: "actions" },
        ]}>
          <TableHeader><TableRow><TableHead>Catégorie</TableHead><TableHead>Durée</TableHead><TableHead>Immobilisation</TableHead><TableHead>Amortissements</TableHead><TableHead>Dotation</TableHead><TableHead>Actions</TableHead></TableRow></TableHeader>
          <TableBody>{categories.map((c) => (
            <TableRow key={c.id} data-testid="asset-category-row"><TableCell className="font-medium">{c.name}</TableCell>
              <TableCell>{c.useful_life_years == null ? "—" : `${c.useful_life_years} an(s)`}</TableCell>
              <TableCell>{label(c.gl_asset_account_id)}</TableCell><TableCell>{label(c.gl_depreciation_account_id)}</TableCell><TableCell>{label(c.gl_expense_account_id)}</TableCell>
              <TableCell className="text-right">{canEdit && <Button size="sm" variant="ghost" className="text-xs" onClick={() => setEdit(c)}>Modifier</Button>}</TableCell></TableRow>))}
            {categories.length === 0 && <TableRow><TableCell colSpan={6} className="p-3 text-center text-muted-foreground">Aucune catégorie : créez-en une par famille d'immobilisations (matériel, mobilier, véhicules…).</TableCell></TableRow>}</TableBody>
        </Table>
        {edit && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border border-border rounded-md p-3 [&>div]:min-w-0">
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-name">Nom de la catégorie</Label><Input id="cat-name" className="h-8 text-xs" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-method">Méthode par défaut</Label>
              <select id="cat-method" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={edit.depreciation_method} onChange={(e) => setEdit({ ...edit, depreciation_method: e.target.value })}>
                <option value="straight_line">Linéaire</option><option value="declining_balance">Dégressif</option></select></div>
            <div className="space-y-1"><Label className="text-xs" htmlFor="cat-life">Durée par défaut (années)</Label>
              <Input id="cat-life" type="number" min="1" step="1" required className="h-8 text-xs" value={edit.useful_life_years ?? ""}
                onChange={(e) => setEdit({ ...edit, useful_life_years: e.target.value === "" ? null : Number(e.target.value) })} /></div>
            {([["gl_asset_account_id", "Compte d'immobilisation (2x)", /^2[0-7]/, "2x (hors 28 et 29)"], ["gl_depreciation_account_id", "Compte d'amortissements (28x)", /^28/, "28x"], ["gl_expense_account_id", "Compte de dotation (68x)", /^68/, "68x"]] as const).map(([k, l, re, family]) => (
              <div key={k} className="min-w-0 space-y-1"><Label className="text-xs" htmlFor={`cat-${k}`}>{l}</Label>
                <select id={`cat-${k}`} aria-describedby={`cat-${k}-help`} className="w-full min-w-0 max-w-full h-9 rounded-md border border-input bg-background px-2 text-xs" value={edit[k] ?? ""} onChange={(e) => setEdit({ ...edit, [k]: e.target.value || null })}>
                  <option value="">— choisir —</option>{pick(re).map((g) => <option key={g.id} value={g.id} disabled={!g.is_active || g.is_header}>{g.code} — {g.name}{g.is_header ? " (regroupement)" : !g.is_active ? " (inactif)" : ""}</option>)}</select>
                <p id={`cat-${k}-help`} className="text-muted-foreground">{pick(re).some(g => g.is_active && !g.is_header) ? "Comptes actifs de détail de la société sélectionnée." : `Aucun compte actif de détail en ${family} dans le plan comptable de cette société.`}</p>
              </div>))}
            <p className="col-span-1 sm:col-span-2 text-muted-foreground">Les comptes de regroupement et les comptes inactifs ne sont pas imputables. <a className="text-primary underline underline-offset-2" href="/journal/charts?tab=import">Compléter le plan comptable par import</a> ou <a className="text-primary underline underline-offset-2" href="/journal/master-data">consulter les comptes existants</a>.</p>
            <div className="col-span-1 sm:col-span-2 flex flex-wrap gap-2"><Button size="sm" className="h-auto min-h-9 whitespace-normal text-xs" disabled={!edit.name.trim() || !Number.isInteger(edit.useful_life_years) || !(Number(edit.useful_life_years) > 0) || !usable(edit.gl_asset_account_id, /^2[0-7]/) || !usable(edit.gl_depreciation_account_id, /^28/) || !usable(edit.gl_expense_account_id, /^68/) || save.isPending}
              onClick={() => save.mutate(edit, { onSuccess: () => setEdit(null) })}>Enregistrer la catégorie</Button>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setEdit(null)}>Annuler</Button></div>
          </div>
        )}
        {!canEdit && <p className="text-[11px] text-muted-foreground">Lecture seule : le droit « Modifier les catégories et paramètres des immobilisations » est requis.</p>}
      </CardContent>
    </Card>
  );
}

export function AssetSettingsCard() {
  const { data: tenantId } = useTenantId();
  return <AssetSettingsBody key={tenantId ?? "pending"} />;
}

function AssetSettingsBody() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("assets.settings");
  const settingsQuery = useAssetSettings();
  const { data } = settingsQuery;
  const save = useSaveAssetSettings();
  const [f, setF] = useState<AssetSettings | null>(null);
  const v = f ?? data;
  if (settingsQuery.isError) return <AssetReadError title="Paramètres indisponibles" query={settingsQuery} />;
  if (settingsQuery.isLoading) return <Skeleton className="h-48" />;
  if (!v) return null;
  return (
    <Card className="border-border max-w-2xl">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Amortissements</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3 text-xs">
        <label className="flex items-center gap-2"><Switch aria-label="Prorata du premier mois" checked={v.first_month_prorata} disabled={!canEdit} onCheckedChange={(x) => setF({ ...v, first_month_prorata: x })} />
          Premier mois au prorata des jours (sinon : mois entier)</label>
        <p className="text-muted-foreground">Coefficients du dégressif selon la durée d'utilisation (pratique UEMOA courante 1,5 / 2 / 2,5 — à valider avec l'expert-comptable).</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {([["declining_coef_short", "Jusqu'à 4 ans"], ["declining_coef_mid", "5 à 6 ans"], ["declining_coef_long", "Plus de 6 ans"]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1"><Label className="text-xs" htmlFor={`as-${k}`}>{l}</Label>
              <Input id={`as-${k}`} type="number" step="0.25" min="1" className="h-8 text-xs" value={v[k]} disabled={!canEdit} onChange={(e) => setF({ ...v, [k]: Number(e.target.value) })} /></div>))}
        </div>
        <p className="text-muted-foreground">Ces règles servent aux prochaines dotations et aux prévisions. Les dotations déjà enregistrées sont conservées. La durée, la méthode, la mise en service et la valeur résiduelle se définissent sur la fiche à sa création ; la catégorie fournit les valeurs par défaut.</p>
        <div className="space-y-1 border-t border-border pt-3"><Label className="text-xs" htmlFor="as-close-control">Clôture d'un mois sans dotation</Label>
          <select id="as-close-control" className="w-full sm:w-80 h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canEdit}
            value={v.depreciation_close_control} onChange={(e) => setF({ ...v, depreciation_close_control: e.target.value as AssetSettings["depreciation_close_control"] })}>
            <option value="off">Aucun contrôle</option><option value="info">Information dans le cockpit de clôture</option>
            <option value="warning">Avertissement dans le cockpit de clôture</option><option value="block">Bloquer la clôture de la période Immobilisations</option></select>
          <p className="text-muted-foreground">Une immobilisation en service, amortissable et non soldée doit avoir sa dotation du mois avant la clôture.</p></div>
        <label className="flex items-center gap-2"><Switch aria-label="Comptes d'immobilisations réservés au module" checked={v.reserve_gl_accounts} disabled={!canEdit} onCheckedChange={(x) => setF({ ...v, reserve_gl_accounts: x })} />
          Réserver les comptes d'immobilisations et d'amortissements des catégories au module (écriture manuelle refusée)</label>
        <p className="text-muted-foreground">Activé, le grand livre et le registre ne peuvent plus diverger par une écriture manuelle. Les reprises de soldes et les écritures des modules restent admises.</p>
        {canEdit && <Button size="sm" className="h-8 text-xs" disabled={!f || save.isPending} onClick={() => save.mutate(v, { onSuccess: () => setF(null) })}>Enregistrer</Button>}
      </CardContent>
    </Card>
  );
}
