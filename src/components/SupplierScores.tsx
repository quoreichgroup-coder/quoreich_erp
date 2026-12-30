import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ExportMenu } from "@/components/ExportMenu";
import { LedgerList, quantity, text } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useAddSupplierOpinion, useSupplierOpinions, useSupplierScores } from "@/hooks/use-purchase-contracts";
import { dateFr } from "@/lib/document-pdf";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { SCORE_LEVEL, type SupplierScore } from "@/lib/purchase-contracts";
import { exportTable } from "@/lib/table-export";

/* Note des fournisseurs (V655) : calculée par la base sur douze mois. Elle informe, elle ne bloque rien. */
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
const rate = (n: number | null) => (n == null ? "—" : `${fmt(n)} %`);

/** « 78 / 100 · À surveiller » ; rien tant qu'il n'y a pas assez de réceptions pour juger. */
export function ScoreBadge({ score }: { score: SupplierScore | undefined }) {
  const { t } = useTranslation("procurement");
  if (score?.score == null) return null;
  return <StatusBadge className="ml-1" status={SCORE_LEVEL[score.level].tone} label={t("score.badge", { score: fmt(score.score), level: SCORE_LEVEL[score.level].label })} />;
}

function Failed({ error, retry }: { error: Error | null; retry: () => void }) {
  const { t } = useTranslation("procurement");
  return <div role="alert" className="flex flex-wrap items-center gap-3 p-3 text-sm text-destructive">{error?.message}<Button size="sm" variant="outline" className="max-md:min-h-11" onClick={retry}>{t("common:actions.retry")}</Button></div>;
}

/** Rapports : tous les fournisseurs livrés sur douze mois, du mieux noté au moins bien noté. */
export function SupplierScoresCard() {
  const { t } = useTranslation(["procurement", "maintenance"]);
  const scores = useSupplierScores();
  return <Card className="mt-4 border-border" data-testid="supplier-scores">
    <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("score.title")}</CardTitle><p className="text-xs text-muted-foreground">{t("score.intro")}</p></CardHeader>
    <CardContent className="p-0">{scores.isError ? <Failed error={scores.error} retry={() => void scores.refetch()} /> : <LedgerList<SupplierScore> id="supplier-scores" rows={scores.data ?? []} rowKey={(s) => s.supplier_id} rowTestId="supplier-score-row" label={t("score.title")}
      empty={scores.isPending ? t("shared.loading") : t("score.empty")} columns={[
        { key: "supplier", label: t("shared.supplier"), kind: "primary", text: (s) => s.supplier_name, cell: (s) => <Link className="inline-flex min-h-11 items-center break-words text-primary underline-offset-4 hover:underline md:min-h-0" to={`/suppliers?supplier=${s.supplier_id}&section=evaluation`}>{s.supplier_name}</Link> },
        { key: "score", label: t("score.score"), headClassName: "text-right", cellClassName: "text-right tabular-nums", text: (s) => (s.score == null ? "" : fmt(s.score)), sort: (s) => s.score, cell: (s) => (s.score == null ? "—" : fmt(s.score)) },
        { key: "level", label: t("score.level"), filter: "values", text: (s) => SCORE_LEVEL[s.level].label, cell: (s) => <StatusBadge status={SCORE_LEVEL[s.level].tone} label={SCORE_LEVEL[s.level].label} /> },
        ...([["delay", "delay_rate"], ["quantity", "quantity_rate"], ["quality", "quality_rate"], ["price", "price_rate"]] as const).map(([key, field]) => ({ key, label: t(`score.${key}`), headClassName: "text-right", cellClassName: "text-right tabular-nums",
          text: (s: SupplierScore) => rate(s[field]), sort: (s: SupplierScore) => s[field] })),
        quantity("receipts", t("score.receipts"), (s) => s.receipts),
        text("opinion", t("score.opinion"), (s) => (s.opinion == null ? null : t("score.opinion_of", { rating: fmt(s.opinion), count: s.opinions }))),
      ]} tools={(rows) => <ExportMenu size="sm" variant="outline" className="px-2 text-xs" disabled={!rows.length} onPick={(format) => exportTable(format, rows.map((s) => ({ ...s, level_label: SCORE_LEVEL[s.level].label })), [
        { key: "supplier_name", header: t("shared.supplier") }, { key: "score", header: t("score.score") }, { key: "level_label", header: t("score.level") }, { key: "delay_rate", header: t("score.delay") }, { key: "quantity_rate", header: t("score.quantity") },
        { key: "quality_rate", header: t("score.quality") }, { key: "price_rate", header: t("score.price") }, { key: "receipts", header: t("score.receipts") }, { key: "opinion", header: t("score.opinion") }], "evaluation-fournisseurs", t("score.title"))}>{t("shared.export")}</ExportMenu>} />}</CardContent>
  </Card>;
}

/** Fiche fournisseur : la note, ce qui la compose, et les avis des services. */
export function SupplierEvaluation({ supplierId }: { supplierId: string }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const scores = useSupplierScores(supplierId);
  const s = scores.data?.[0];
  if (scores.isPending) return <p role="status" className="p-4 text-sm text-muted-foreground">{t("shared.loading")}</p>;
  if (scores.isError || !s) return <Failed error={scores.error} retry={() => void scores.refetch()} />;
  const criteria: [string, number | null, string][] = [
    ["delay", s.delay_rate, t("score.delay_detail", { done: s.lines_on_time, count: s.lines_due })],
    ["quantity", s.quantity_rate, t("score.quantity_detail", { done: s.lines_complete, count: s.lines_settled })],
    ["quality", s.quality_rate, t("score.quality_detail", { returned: fmt(s.returned_value), received: fmt(s.received_value), base })],
    ["price", s.price_rate, t("score.price_detail", { over: fmt(s.overcharged_value), expected: fmt(s.invoiced_value), base })],
  ];
  return <div className="space-y-6" data-testid="supplier-evaluation">
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-3"><p className="text-2xl font-semibold tabular-nums" data-testid="supplier-score">{s.score == null ? "—" : t("score.out_of", { score: fmt(s.score) })}</p>
        <StatusBadge status={SCORE_LEVEL[s.level].tone} label={SCORE_LEVEL[s.level].label} /></div>
      <p className="text-xs text-muted-foreground">{t("score.period", { from: dateFr(s.period_from), to: dateFr(s.period_to), count: s.receipts })}{!s.enough && ` ${t("score.not_enough")}`}</p>
    </section>
    <dl className="grid gap-3 sm:grid-cols-2">{criteria.map(([key, value, detail]) => <div key={key} className="rounded-md border border-border p-3" data-testid={`score-${key}`}>
      <dt className="text-xs text-muted-foreground">{t(`score.${key}`)}</dt><dd className="font-semibold tabular-nums">{rate(value)}</dd><dd className="text-xs text-muted-foreground">{value == null ? t("score.no_data") : detail}</dd></div>)}</dl>
    <p className="text-xs text-muted-foreground">{t("score.information")}</p>
    <Opinions supplierId={supplierId} average={s.opinion} />
  </div>;
}

function Opinions({ supplierId, average }: { supplierId: string; average: number | null }) {
  const { t } = useTranslation("procurement");
  const opinions = useSupplierOpinions(supplierId);
  const add = useAddSupplierOpinion(supplierId, t("score.opinion_saved"));
  const [rating, setRating] = useState("");
  const [comment, setComment] = useState("");
  return <section className="space-y-3"><h3 className="text-sm font-semibold">{t("score.opinions")}{average != null && ` · ${t("score.average", { rating: fmt(average) })}`}</h3>
    <p className="text-xs text-muted-foreground">{t("score.opinions_help")}</p>
    <form className="grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (rating) add.mutate({ rating: Number(rating), comment: comment.trim() || null }, { onSuccess: () => { setRating(""); setComment(""); } }); }}>
      <div className="space-y-1.5"><Label className="text-xs" htmlFor="opinion-rating">{t("score.rating")}</Label><select id="opinion-rating" className="h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm" value={rating} onChange={(e) => setRating(e.target.value)}>
        <option value="">{t("shared.select")}</option>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{t(`score.rating_${n}`)}</option>)}</select></div>
      <div className="min-w-0 space-y-1.5"><Label className="text-xs" htmlFor="opinion-comment">{t("shared.comment")}</Label><Input id="opinion-comment" maxLength={1000} className="h-11 text-base sm:h-9 sm:text-sm" value={comment} onChange={(e) => setComment(e.target.value)} /></div>
      <Button type="submit" size="sm" className="min-h-11 sm:min-h-9" disabled={!rating || add.isPending}>{t("score.give_opinion")}</Button></form>
    {opinions.isError ? <Failed error={opinions.error} retry={() => void opinions.refetch()} /> : <ul className="space-y-2 text-sm">{(opinions.data ?? []).map((o) => <li key={o.id} className="rounded-md border border-border p-2" data-testid="supplier-opinion">
      <p className="text-xs"><span className="font-medium">{t(`score.rating_${o.rating}`)}</span> · {o.author_name ?? "—"} · {formatDateTime(o.created_at)}</p>{o.comment && <p className="break-words text-xs text-muted-foreground">{o.comment}</p>}</li>)}</ul>}
  </section>;
}
