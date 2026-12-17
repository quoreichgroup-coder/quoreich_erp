-- V186 — Bon de commande archivé : dates, montants et quantités au format de lecture.
-- V143 figeait dans l'instantané les valeurs brutes de la base (2026-12-03, 135000.00, 25000), et V156 avait
-- volontairement laissé le bon de commande hors de son formatage. Les nouvelles éditions utilisent les mêmes
-- fonctions que la facture client archivée (fr : 135 000 · 03/12/2026). Les éditions déjà archivées gardent
-- leurs octets : la réimpression sert toujours le PDF conservé.
-- L'unité imprimée est celle du catalogue (inventory_units.code) ; à défaut, l'ancienne unité libre de l'article.

CREATE OR REPLACE FUNCTION public.document_purchase_order_snapshot(_order public.purchase_orders,_reference text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('doc_type','purchase_order',
 'company',jsonb_build_object('name',t.name,'legal_name',t.legal_name,'address',t.address,'phone',t.phone,'email',t.email,'rccm',t.rccm,
 'tax_id',t.tax_id,'tax_regime',t.tax_regime,'tax_office',t.tax_office,'bank_details',t.bank_details),
 'supplier',jsonb_build_object('name',s.name,'code',NULL,'address',s.address,'phone',s.phone,'email',s.email,'tax_id',s.tax_id,'contact',s.contact_name),
 'document',jsonb_build_object('number',_order.po_number,
 'order_date',public.document_format_date(to_char(_order.order_date,'YYYY-MM-DD'),'fr'),
 'expected_date',public.document_format_date(to_char(_order.expected_date,'YYYY-MM-DD'),'fr'),
 'reference',_reference,'description',_order.supplier_reference,
 'currency',coalesce(_order.currency,t.currency),'exchange_rate',_order.exchange_rate,
 'subtotal',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN _order.total ELSE _order.fx_total END,coalesce(_order.currency,t.currency),'fr'),
 'tax_amount','Non calculées',
 'total',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN _order.total ELSE _order.fx_total END,coalesce(_order.currency,t.currency),'fr'),
 'incoterm',_order.incoterm,'payment_terms',CASE WHEN s.payment_terms IS NOT NULL THEN s.payment_terms::text||' jours' END,
 'shipping_method',NULL,'delivery_address',t.address,'buyer_name',p.full_name,'buyer_phone',NULL,'buyer_email',t.email,'invoice_email',t.email,'notes',NULL,'footer',NULL),
 'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('article',i.code,'manufacturer',NULL,'description',l.description,
 'quantity',public.document_format_quantity(l.quantity,'fr'),'unit',coalesce(u.code,i.unit),
 'unit_cost',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN l.unit_cost ELSE l.fx_unit_cost END,coalesce(_order.currency,t.currency),'fr'),
 'net_amount',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN l.total ELSE l.fx_total END,coalesce(_order.currency,t.currency),'fr')) ORDER BY l.id)
 FROM public.po_lines l LEFT JOIN public.items i ON i.id=l.item_id AND i.tenant_id=_order.tenant_id
 LEFT JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=_order.tenant_id
 WHERE l.po_id=_order.id),'[]'::jsonb))
 FROM public.tenants t JOIN public.suppliers s ON s.id=_order.supplier_id AND s.tenant_id=t.id
 LEFT JOIN public.profiles p ON p.id=_order.created_by AND p.tenant_id=t.id WHERE t.id=_order.tenant_id
$$;

REVOKE ALL ON FUNCTION public.document_purchase_order_snapshot(public.purchase_orders,text) FROM PUBLIC,anon,authenticated,service_role;
