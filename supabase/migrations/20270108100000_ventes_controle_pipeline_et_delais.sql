-- V453 : contrôle des ventes aligné sur le grand livre (audit 58, constat 13).
--
-- Pipeline : l'étape « livré » affichait 0 ; « facturé » comptait les brouillons et les factures annulées, en TTC,
--   alors que devis et commandes sont hors taxes. Désormais : livré = valeur HT nette des retours ; facturé = factures
--   émises, hors taxes.
-- Délais : « livraison → facture » était toujours nul, la facture préparée prenant la date de la livraison.
--   Le délai se mesure maintenant jusqu'à l'émission (date de comptabilisation de la facture) ; vide tant que la
--   livraison n'est pas facturée.
-- Mêmes colonnes et mêmes types qu'avant : les écrans et l'API ne changent pas.

CREATE OR REPLACE VIEW public.sales_pipeline_view WITH (security_invoker=true) AS
  SELECT q.tenant_id, 'quote'::text AS stage, count(*) AS docs, coalesce(sum(q.total),0) AS amount
    FROM public.quotations q WHERE q.status NOT IN ('converted','rejected','expired') GROUP BY q.tenant_id
  UNION ALL
  SELECT s.tenant_id, 'sales_order', count(*), coalesce(sum(s.total),0)
    FROM public.sales_orders s WHERE s.status IN ('draft','confirmed','partially_delivered') GROUP BY s.tenant_id
  UNION ALL
  SELECT d.tenant_id, 'delivered', count(*), coalesce(sum(v.amount),0)
    FROM public.delivery_notes d
    CROSS JOIN LATERAL (
      SELECT coalesce(sum(round((x.quantity - x.quantity_returned) * x.unit_price * (1 - coalesce(x.discount_pct, 0) / 100), 2)), 0) AS amount
        FROM public.dn_lines x WHERE x.dn_id = d.id) v
   WHERE d.status='completed' GROUP BY d.tenant_id
  UNION ALL
  SELECT i.tenant_id, 'invoiced', count(*), coalesce(sum(i.subtotal),0)
    FROM public.ar_invoices i WHERE i.so_id IS NOT NULL
      AND i.status NOT IN ('draft','cancelled')
      AND i.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
      AND (SELECT public.can_access_alert_module('Sales')) GROUP BY i.tenant_id;

CREATE OR REPLACE VIEW public.sales_sla_view WITH (security_invoker=true) AS
 SELECT s.tenant_id,
    s.id AS so_id,
    s.so_number,
    s.customer_id,
    s.order_date,
    q.quote_date,
    (EXTRACT(epoch FROM (s.created_at - q.created_at)) / (3600)::numeric) AS quote_to_so_hours,
    ( SELECT (min(dn.delivery_date) - s.order_date)
           FROM public.delivery_notes dn
          WHERE (dn.so_id = s.id)) AS so_to_dn_days,
    ( SELECT ((min(je.created_at))::date - min(dn.delivery_date))
           FROM public.delivery_notes dn
             JOIN public.ar_invoices ar ON ar.dn_id = dn.id AND ar.status NOT IN ('draft','cancelled')
             JOIN public.journal_entries je ON je.id = ar.journal_entry_id
          WHERE (dn.so_id = s.id)) AS dn_to_invoice_days,
    s.status
   FROM (public.sales_orders s
     LEFT JOIN public.quotations q ON ((q.id = s.quotation_id)));
