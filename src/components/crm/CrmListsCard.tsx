import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCrmLists, useSaveCrmList } from "@/hooks/use-crm-data";
import { addDraft, CRM_LIST_KINDS, draftError, fromDraft, isClosedStage, moveDraft, toDraft, type CrmListDraft, type CrmListKind } from "@/lib/crm-lists";

/** Étapes, sources, motifs de perte et types d'activité de la société (crm_list_values, V623). */
export function CrmListsCard() {
  const { t } = useTranslation("crm");
  const { lists, isError } = useCrmLists();
  const save = useSaveCrmList();
  // La saisie garde l'empreinte de la liste dont elle part : la base refuse si un collègue l'a changée depuis.
  const [drafts, setDrafts] = useState<Partial<Record<CrmListKind, { seen: string; rows: CrmListDraft[] }>>>({});
  if (isError) return <p role="alert" className="text-xs text-destructive">{t("lists.unavailable")}</p>;
  if (!lists) return null;
  const reset = (kind: CrmListKind) => setDrafts((d) => ({ ...d, [kind]: undefined }));

  return (
    <Card data-testid="crm-lists">
      <CardHeader className="py-2">
        <CardTitle className="text-xs">{t("lists.title")}</CardTitle>
        <p className="text-[11px] text-muted-foreground">{t("lists.help")}</p>
      </CardHeader>
      <CardContent className="text-xs">
        <Tabs defaultValue="stage">
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
            {CRM_LIST_KINDS.map((kind) => <TabsTrigger key={kind} value={kind} className="text-xs">{t(`lists.${kind}`)}</TabsTrigger>)}
          </TabsList>
          {CRM_LIST_KINDS.map((kind) => {
            const draft = drafts[kind] ?? { seen: lists[kind].seen, rows: toDraft(kind, lists[kind].rows) };
            const set = (rows: CrmListDraft[]) => setDrafts((d) => ({ ...d, [kind]: { seen: draft.seen, rows } }));
            const patch = (key: string, change: Partial<CrmListDraft>) => set(draft.rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
            const error = draftError(kind, draft.rows);
            return (
              <TabsContent key={kind} value={kind} className="space-y-2">
                <ul className="space-y-2" aria-label={t(`lists.${kind}`)}>
                  {draft.rows.map((row, index) => {
                    const fixed = kind === "stage" && !!row.code && isClosedStage(row.code);
                    const name = row.label || t("lists.new_value");
                    return (
                      <li key={row.key} className="flex flex-wrap items-center gap-2 border-b border-border/50 pb-2">
                        <div className="flex shrink-0 gap-1 sm:w-[4.25rem]">
                          {!fixed && ([-1, 1] as const).map((step) => (
                            <Button key={step} type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t(step < 0 ? "lists.up" : "lists.down", { name })}
                              disabled={moveDraft(kind, draft.rows, index, step)[index].key === row.key} onClick={() => set(moveDraft(kind, draft.rows, index, step))}>
                              {step < 0 ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
                            </Button>
                          ))}
                        </div>
                        <Input aria-label={t("lists.label", { n: index + 1 })} maxLength={60} value={row.label} aria-invalid={!row.label.trim()}
                          onChange={(e) => patch(row.key, { label: e.target.value })} className="order-first h-8 basis-full text-xs sm:order-none sm:flex-1 sm:basis-0" />
                        {kind === "stage" && (
                          <span className="flex items-center gap-1">
                            <Input type="number" min={0} max={100} aria-label={t("lists.probability", { name })} value={row.probability} disabled={fixed}
                              onChange={(e) => patch(row.key, { probability: e.target.value })} className="h-8 w-16 text-xs" /> %
                          </span>
                        )}
                        <Switch aria-label={t("lists.active", { name })} checked={row.is_active} disabled={fixed} onCheckedChange={(is_active) => patch(row.key, { is_active })} />
                        <Button type="button" size="icon" variant="ghost" className={`h-8 w-8 ${fixed ? "invisible" : ""}`} aria-label={t("lists.remove", { name })}
                          disabled={fixed} onClick={() => set(draft.rows.filter((r) => r.key !== row.key))}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
                {drafts[kind] && error && <p role="alert" className="text-[11px] text-destructive">{t(`lists.error_${error}`)}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={draft.rows.length >= 50}
                    onClick={() => set(addDraft(kind, draft.rows, crypto.randomUUID()))}><Plus className="mr-1 h-3.5 w-3.5" /> {t("lists.add")}</Button>
                  <Button type="button" size="sm" className="h-8 text-xs" disabled={!drafts[kind] || !!error || save.isPending}
                    onClick={() => save.mutate({ kind, rows: fromDraft(kind, draft.rows), seen: draft.seen }, { onSuccess: () => reset(kind) })}>{t("lists.save")}</Button>
                  {drafts[kind] && <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => reset(kind)}>{t("common:actions.cancel")}</Button>}
                </div>
              </TabsContent>
            );
          })}
        </Tabs>
        <p className="mt-3 text-[11px] text-muted-foreground">
          {t("lists.numbering")} <Link className="underline" to="/settings?tab=numbering">{t("lists.numbering_link")}</Link>
        </p>
      </CardContent>
    </Card>
  );
}
