import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGlOpeningApConcordance, useGlOpeningSettings, type ApConcordanceMode } from "@/hooks/use-gl-opening";
import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";

const fmt = (n: number | null | undefined) => formatNumber(Number(n) || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const MODES: ApConcordanceMode[] = ["warn", "block", "off"];

/**
 * V369 (coordination C-1) — le 401 repris au grand livre doit concorder avec les factures fournisseurs reprises à la
 * même date. Avertissement par défaut ; « bloquer » refuse la validation de la reprise des soldes ; « désactivé ».
 */
export function GlOpeningConcordance({ balanceDate, importId }: { balanceDate: string | null; importId: string | null }) {
  const { data: access } = useMyAccess();
  const canSet = (access?.permissions ?? []).includes("accounting.controls");
  const { query: settings, save } = useGlOpeningSettings();
  const { data: c, isPending, fetchStatus, error } = useGlOpeningApConcordance(balanceDate, importId);
  const mode = settings.data?.ap_concordance ?? "warn";

  return (
    <Card data-testid="opening-ap-concordance">
      <CardHeader className="pb-2 flex flex-row flex-wrap items-center gap-2">
        {c && (c.concordant ? <CheckCircle2 className="w-4 h-4 text-success" /> : <AlertTriangle className="w-4 h-4 text-destructive" />)}
        <CardTitle className="text-sm">{tr("gl:opening_concordance.titre")}</CardTitle>
        {c && mode !== "off" && (
          <Badge variant={c.concordant ? "secondary" : "destructive"} data-testid="opening-ap-concordance-status">
            {c.concordant ? tr("gl:opening_concordance.concordante") : tr("gl:opening_concordance.ecart", { gap: fmt(c.gap) })}
          </Badge>
        )}
        <CardDescription className="basis-full">{tr("gl:opening_concordance.intro")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 overflow-x-auto">
        <div className="flex flex-col gap-1 max-w-xs">
          <Label htmlFor="opening-ap-mode" className="text-xs">{tr("gl:opening_concordance.controle")}</Label>
          <select id="opening-ap-mode" className="h-11 sm:h-8 px-2 rounded-md border border-input bg-background text-base sm:text-xs"
            value={mode} disabled={!canSet || save.isPending} onChange={(e) => save.mutate(e.target.value as ApConcordanceMode)}>
            {MODES.map((m) => <option key={m} value={m}>{tr(`gl:opening_concordance.mode.${m}`)}</option>)}
          </select>
        </div>
        {!balanceDate && <p className="text-sm text-muted-foreground">{tr("gl:opening_concordance.choisir_une_date")}</p>}
        {balanceDate && isPending && fetchStatus !== "idle" && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
        {error && <p className="text-sm text-destructive">{(error as { message?: string }).message}</p>}
        {c && (
          <>
            <Table aria-label={tr("gl:opening_concordance.titre")}>
              <TableHeader><TableRow>
                <TableHead>{tr("gl:opening_concordance.compte")}</TableHead>
                <TableHead className="text-right">{tr("gl:opening_concordance.grand_livre")}</TableHead>
                <TableHead className="text-right">{tr("gl:opening_concordance.factures_reprises")}</TableHead>
                <TableHead className="text-right">{tr("gl:opening_concordance.ecart_colonne")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {c.accounts.length === 0 && (
                  <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">{tr("gl:opening_concordance.rien_a_comparer")}</TableCell></TableRow>
                )}
                {c.accounts.map((a) => (
                  <TableRow key={a.account_id ?? "sans-compte"}>
                    <TableCell>{a.code} {a.name}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(a.gl)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(a.ap)} <span className="text-xs text-muted-foreground">({a.invoices})</span></TableCell>
                    <TableCell className="text-right tabular-nums">{fmt(a.gap)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {c.other_dates.length > 0 && (
              <p className="text-sm text-destructive" data-testid="opening-ap-other-dates">
                {tr("gl:opening_concordance.autres_dates", {
                  date: formatDate(c.balance_date),
                  lots: c.other_dates.map((b) => `${b.batch_number} (${formatDate(b.cutoff_date)})`).join(", "),
                })}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
