import { useQuery } from "@tanstack/react-query";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useTenantId } from "@/hooks/use-tenant";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import type { DocumentModule, DocumentItem, PriceContext, PriceSuggestion } from "@/lib/document-item-price";

const sides = { sales: "sale", procurement: "purchase", ap: "ap", ar: "ar" };

/** A price cannot inherit the temporary display fallback while company settings load. */
export function useDocumentPriceContext(module: DocumentModule, date: string, currency?: string | null, supplierId?: string): PriceContext {
  const company = useTenantInfo();
  return { module, date, baseCurrency: company.data?.currency, currency: currency || company.data?.currency || "", supplierId,
    currencyError: !currency && (company.isError || (company.isFetched && !company.data?.currency)) };
}

export function useDocumentItems(module: DocumentModule) {
  const { data: tenant } = useTenantId();
  const api = isApiEnabled();
  const query = useQuery({
    queryKey: ["items", "document", tenant, module, api], enabled: !!tenant, retry: false,
    queryFn: async ({ signal }) => {
      const items: DocumentItem[] = [];
      let after: string | null = null;
      for (;;) {
        let page: DocumentItem[];
        if (api) {
          const params = new URLSearchParams({ tenant: tenant! });
          if (after) params.set("after", after);
          page = await apiGet<DocumentItem[]>('/api/v1/' + module + '/document-items?' + params, { signal });
        } else {
          const { data, error } = await (supabase as any).rpc("document_item_page", {
            _side: sides[module], _expected_tenant: tenant, _after: after,
          }).abortSignal(signal);
          if (error) throw error;
          page = data;
        }
        if (!page.length) break;
        const next = page[page.length - 1].id;
        if (after && next <= after) throw new Error("Document item pagination");
        items.push(...page);
        after = next;
      }
      return items.sort((a,b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
    },
  });
  return { tenant, query };
}

export function useDocumentPrice(tenant: string | undefined | null, itemId: string | null | undefined, ctx: PriceContext, quantity: string, requestId?: string, unitId?: string | null) {
  const api = isApiEnabled();
  const key = JSON.stringify([tenant,ctx.module,itemId,ctx.date,ctx.currency,ctx.supplierId || null,quantity,unitId || null,api]);
  const query = useQuery({
    queryKey: ["document-price", key, requestId], retry: false, enabled: !!tenant && !!itemId && !!ctx.date && !!ctx.currency && !!quantity && !!requestId,
    queryFn: async ({ signal }) => {
      const body = { itemId, supplierId: ctx.supplierId || null, currency: ctx.currency, date: ctx.date, quantity: quantity.replace(",", "."), ...(unitId ? { unitId } : {}) };
      if (api) return apiPost<PriceSuggestion>('/api/v1/' + ctx.module + '/document-items/resolve-price',body);
      const { data, error } = await (supabase as any).rpc("resolve_item_price", { _item_id: itemId, _side: sides[ctx.module],
        _supplier_id: body.supplierId, _currency: ctx.currency, _date: ctx.date, _quantity: body.quantity, ...(unitId ? { _unit_id: unitId } : {}) }).abortSignal(signal);
      if (error) throw error;
      return data as PriceSuggestion;
    },
  });
  return query;
}
