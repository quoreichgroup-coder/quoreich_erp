import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { inheritedTec, TEC, visibleItems, type CustomsRow } from "@/lib/customs-tec";

const db = supabase as any;
const P = "/api/v1/procurement";
const PAGE = 1000;

/** Toutes les pages : une liste tronquée cacherait des articles à la recherche. */
async function readAll(table: string, columns: string, filter: [string, unknown]): Promise<any[]> {
  const all: any[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select(columns).eq(...filter).order("code").order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...data);
    if (data.length < PAGE) return all;
  }
}

/** Classement douanier (V205) : catégorie TEC par catégorie d'articles, exceptions par article. Droit procurement.settings. */
export function CustomsClassification({ canEdit }: { canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const list = useQuery({
    queryKey: ["customs-classification", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<CustomsRow[]> => {
      if (isApiEnabled()) return apiGet<CustomsRow[]>(`${P}/customs-classification`);
      const [categories, items] = await Promise.all([
        readAll("inventory_categories", "id, code, name, customs_tec", ["active", true]),
        readAll("items", "id, code, name, category_id, customs_tec", ["status", "active"])]);
      return [...categories.map((c) => ({ ...c, kind: "category", category_id: null })), ...items.map((i) => ({ ...i, kind: "item" }))];
    },
  });
  const save = useMutation({
    mutationFn: async ({ row, tec }: { row: CustomsRow; tec: number | null }) => {
      if (isApiEnabled()) return apiPost(`${P}/customs-tec`, { kind: row.kind, id: row.id, tec });
      const { error } = await db.rpc("set_customs_tec", { _kind: row.kind, _id: row.id, _tec: tec });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["customs-classification", "import-tec-suggestion"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(t("customs.cet_category_saved"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = list.data ?? [];
  const line = (r: CustomsRow) => {
    const inherited = inheritedTec(r, rows);
    return (
      <tr key={r.id} className="border-t border-border/50" data-testid={`customs-${r.kind}-row`}>
        <td className="py-1 pr-2 break-words">{r.code} · {r.name}</td>
        <td className="py-1 text-right">
          <select aria-label={t("customs.cet_category_of", { code: r.code })} className="h-11 sm:h-8 max-w-full px-2 rounded-md border border-input bg-background text-base sm:text-xs"
            disabled={!canEdit || save.isPending} value={r.customs_tec == null ? "" : String(Number(r.customs_tec))}
            onChange={(e) => save.mutate({ row: r, tec: e.target.value === "" ? null : Number(e.target.value) })}>
            <option value="">{r.kind === "category" ? t("customs.unclassified") : inherited == null ? t("customs.unclassified_2") : t("customs.category_pct", { inherited })}</option>
            {[...new Set([...TEC, ...(r.customs_tec == null ? [] : [Number(r.customs_tec)])])].map((t) => <option key={t} value={t}>{t} %</option>)}
          </select>
        </td>
      </tr>);
  };
  const categories = rows.filter((r) => r.kind === "category");
  const items = visibleItems(rows, search);
  return (
    <div className="space-y-2" data-testid="customs-classification">
      <p className="font-medium">{t("customs.customs_classification_items_cet_category")}</p>
      <p className="text-[11px] text-muted-foreground">{t("customs.import_file_takes_category_when")}</p>
      {list.isError ? <p role="alert" className="text-destructive">{t("customs.classification_could_not_read", { message: (list.error as Error).message })}</p> : list.isLoading ? <p className="text-muted-foreground">{t("shared.loading")}</p> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="min-w-0"><Table aria-label={t("customs.cet_category_item_category")} className="w-full"><tbody>
            {categories.length === 0 && <tr><td className="py-1 text-muted-foreground">{t("customs.no_active_item_categories")}</td></tr>}
            {categories.map(line)}</tbody></Table></div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs" htmlFor="customs-search">{t("customs.exception_for_an_item")}</Label>
            <Input id="customs-search" placeholder={t("customs.item_code_or_name")} className="h-11 sm:h-8 text-base sm:text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Table aria-label={t("customs.cet_category_by_item")} className="w-full"><tbody>
              {items.length === 0 && <tr><td className="py-1 text-muted-foreground">{search.trim() ? t("customs.no_items_found") : t("customs.no_exceptions_items_follow_their")}</td></tr>}
              {items.map(line)}</tbody></Table>
          </div>
        </div>)}
    </div>
  );
}
