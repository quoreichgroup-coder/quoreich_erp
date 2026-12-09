import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table } from "@/components/ui/table";
import { useImportAssetOpeningBalances } from "@/hooks/use-asset-data";

type Category = { id: string; name: string };
type ParsedRow = { line: number; row: Record<string, string>; errors: string[] };
const HEADERS = ["asset_code", "name", "category_name", "acquisition_date", "acquisition_cost", "salvage_value", "useful_life_months", "depreciation_method", "in_service_date", "opening_accumulated", "opening_date", "location"];

function csvDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function AssetOpeningImportDialog({ open, onOpenChange, categories, existingCodes, canCreate }: {
  open: boolean; onOpenChange: (open: boolean) => void; categories: Category[]; existingCodes: string[]; canCreate: boolean;
}) {
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [error, setError] = useState("");
  const [filename, setFilename] = useState("");
  const importing = useImportAssetOpeningBalances();
  const categoryByName = useMemo(() => new Map(categories.map(c => [c.name.trim().toLocaleLowerCase("fr"), c.id])), [categories]);
  const valid = rows.filter(row => row.errors.length === 0);
  const invalidCount = rows.length - valid.length;
  const reset = () => { setRows([]); setError(""); setFilename(""); };

  const parse = (file: File) => {
    setFilename(file.name); setError(""); setRows([]);
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: true,
      complete: result => {
        if (result.errors.length) setError(result.errors.map(item => item.message).join(" · "));
        const fields = result.meta.fields ?? [];
        if (!fields.length) { setError("Le fichier doit contenir les en-têtes CSV."); return; }
        const codes = new Set(existingCodes.map(code => code.trim().toLocaleLowerCase("fr")));
        const batchCodes = new Set<string>();
        const parsed = result.data.map((source, index): ParsedRow => {
          const values = Object.fromEntries(Object.entries(source).map(([key, value]) => [key.trim().toLowerCase(), String(value ?? "").trim()]));
          const errors: string[] = [];
          const categoryId = categoryByName.get((values.category_name ?? "").toLocaleLowerCase("fr"));
          const code = (values.asset_code ?? "").toLocaleLowerCase("fr");
          if (!values.name) errors.push("Nom requis");
          if (!categoryId) errors.push("Catégorie inconnue ou absente");
          if (!csvDate(values.acquisition_date ?? "")) errors.push("Date d’acquisition invalide (AAAA-MM-JJ)");
          if (!(Number(values.acquisition_cost) > 0)) errors.push("Coût positif requis");
          if (values.salvage_value && Number(values.salvage_value) < 0) errors.push("Valeur résiduelle négative");
          if (values.useful_life_months && !(Number(values.useful_life_months) > 0)) errors.push("Durée en mois invalide");
          if (values.depreciation_method && !["straight_line", "declining_balance"].includes(values.depreciation_method)) errors.push("Méthode invalide");
          if (values.in_service_date && !csvDate(values.in_service_date)) errors.push("Date de mise en service invalide");
          if (values.opening_accumulated && Number(values.opening_accumulated) < 0) errors.push("Cumul repris négatif");
          if (Number(values.opening_accumulated) > 0 && !csvDate(values.opening_date ?? "")) errors.push("Date d’arrêté requise pour le cumul repris");
          if (values.opening_date && !csvDate(values.opening_date)) errors.push("Date d’arrêté invalide");
          if (code && (codes.has(code) || batchCodes.has(code))) errors.push("Code déjà présent (laissez vide pour une numérotation serveur)");
          if (code) batchCodes.add(code);
          const row: Record<string, string> = { ...values, category_id: categoryId ?? "" };
          delete row.category_name;
          return { line: index + 2, row, errors };
        });
        if (result.data.length > 500) setError("Le fichier dépasse la limite de 500 lignes.");
        setRows(parsed);
      },
    });
  };

  const downloadTemplate = () => {
    const csv = Papa.unparse({ fields: HEADERS, data: [] });
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "modele-reprise-immobilisations.csv"; anchor.click(); URL.revokeObjectURL(url);
  };

  return <Dialog open={open} onOpenChange={value => { if (!value) reset(); onOpenChange(value); }}><DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>Importer une reprise d’immobilisations (CSV)</DialogTitle></DialogHeader>
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">Le modèle attend le nom exact d’une catégorie. Les codes peuvent rester vides pour la numérotation serveur. Les lignes sont validées et enregistrées ensemble; une erreur serveur annule tout l’import. Maximum 500 biens.</p>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={downloadTemplate}>Télécharger le modèle CSV</Button><Button asChild size="sm" variant="outline"><label className="cursor-pointer">Choisir un CSV<input className="sr-only" type="file" accept=".csv,text/csv" onChange={event => { const file = event.target.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} /></label></Button></div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {filename && <p className="text-xs text-muted-foreground">{filename} · {valid.length} lignes prêtes · {invalidCount} à corriger</p>}
      {rows.length > 0 && <div className="max-h-72 overflow-auto rounded border"><Table aria-label="Prévisualisation de la reprise immobilisations" className="min-w-[34rem] text-xs"><thead><tr className="bg-muted text-left"><th className="p-2">Ligne</th><th className="p-2">Code</th><th className="p-2">Nom</th><th className="p-2">Acquisition</th><th className="p-2">Résultat</th></tr></thead><tbody>{rows.map(item => <tr key={item.line} className="border-t"><td className="p-2">{item.line}</td><td className="p-2 font-mono">{item.row.asset_code || "(généré)"}</td><td className="p-2">{item.row.name}</td><td className="p-2">{item.row.acquisition_date} · {item.row.acquisition_cost}</td><td className="p-2">{item.errors.length ? item.errors.join(" · ") : "Prêt"}</td></tr>)}</tbody></Table></div>}
    </div>
    <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Fermer</Button><Button type="button" disabled={!canCreate || Boolean(error) || valid.length === 0 || invalidCount > 0 || rows.length > 500 || importing.isPending} onClick={() => importing.mutate(valid.map(item => item.row), { onSuccess: () => { reset(); onOpenChange(false); } })}>{importing.isPending ? "Import…" : `Importer ${valid.length} bien(s)`}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
