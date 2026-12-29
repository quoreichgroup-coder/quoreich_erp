-- V558 : le réapprovisionnement compte les ordres de fabrication lancés (Production, lot 5 B).
-- Besoins : composants encore à sortir, même règle que le contrôle de disponibilité (V384).
-- Entrées attendues : quantité moins reçu et moins rebut confirmé, au dépôt d'entrée. Un ordre seulement créé ne compte pas.
-- Réglage par société, activé par défaut (décision du propriétaire, 29/12/2026). Aucune proposition de fabrication (pas de MRP).

ALTER TABLE public.procurement_settings ADD COLUMN replenishment_include_production boolean NOT NULL DEFAULT true;

SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)',
$o$_s.replenishment_include_reservations := true;$o$,
$n$_s.replenishment_include_reservations := true; _s.replenishment_include_production := true;$n$);

SELECT qerp_module_internal.patch_function('public.stock_planning_reservations()',
$o$  ) x
  GROUP BY x.tenant_id,x.item_id,x.warehouse_id$o$,
$n$    UNION ALL
    SELECT o.tenant_id,c.item_id,o.issue_warehouse_id,greatest(c.planned_quantity-c.issued_quantity+c.returned_quantity,0)
    FROM public.production_order_components c JOIN public.production_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
    WHERE o.status='released'
      AND NOT EXISTS (SELECT 1 FROM public.procurement_settings ps WHERE ps.tenant_id=o.tenant_id AND NOT ps.replenishment_include_production)
      AND (
        (auth.uid() IS NULL AND session_user=current_user)
        OR (o.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
          AND (SELECT public.company_module_active('Inventory')) AND (SELECT public.company_module_active('Production'))
          AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
      )
  ) x
  GROUP BY x.tenant_id,x.item_id,x.warehouse_id$n$);

-- Les tables de Production sont fermées : la vue, qui s'exécute avec les droits de l'appelant, passe par cette lecture.
CREATE FUNCTION public.stock_expected_production()
RETURNS TABLE(tenant_id uuid, item_id uuid, warehouse_id uuid, remaining numeric, late numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $function$ /* company_module_guard : contrôle du module dans le corps */
  SELECT x.tenant_id,x.item_id,x.warehouse_id,sum(x.remaining),coalesce(sum(x.remaining) FILTER (WHERE x.due<CURRENT_DATE),0) FROM (
    SELECT o.tenant_id,o.item_id,o.receipt_warehouse_id AS warehouse_id,greatest(o.quantity-o.received_quantity
        -(SELECT coalesce(sum(p.scrap_quantity),0) FROM public.production_order_operations p WHERE p.tenant_id=o.tenant_id AND p.order_id=o.id),0) AS remaining,o.due_date AS due
    FROM public.production_orders o
    WHERE o.status='released'
      AND NOT EXISTS (SELECT 1 FROM public.procurement_settings ps WHERE ps.tenant_id=o.tenant_id AND NOT ps.replenishment_include_production)
      AND (
        (auth.uid() IS NULL AND session_user=current_user)
        OR (o.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
          AND (SELECT public.company_module_active('Inventory')) AND (SELECT public.company_module_active('Production'))
          AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
      )
  ) x
  GROUP BY x.tenant_id,x.item_id,x.warehouse_id
$function$;
REVOKE ALL ON FUNCTION public.stock_expected_production() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.stock_expected_production() TO authenticated;

-- Vues de V170 : une source de plus et la colonne on_order_production, en fin de liste.
CREATE OR REPLACE VIEW public.stock_projection_by_warehouse_view WITH (security_invoker=on) AS
WITH active_company AS (
  SELECT public.get_user_tenant_id(auth.uid()) AS tenant_id,auth.uid() IS NULL AS internal
), locations AS (
  SELECT l.tenant_id,l.item_id,l.warehouse_id,sum(l.quantity_on_hand) AS physical
  FROM public.item_locations l CROSS JOIN active_company c
  WHERE c.internal OR l.tenant_id=c.tenant_id
  GROUP BY l.tenant_id,l.item_id,l.warehouse_id
), unallocated AS (
  SELECT i.tenant_id,i.id AS item_id,NULL::uuid AS warehouse_id,
    i.quantity_on_hand-coalesce(sum(l.physical),0) AS physical
  FROM public.items i LEFT JOIN locations l ON l.item_id=i.id AND l.tenant_id=i.tenant_id
  CROSS JOIN active_company c
  WHERE i.item_type='stock' AND (c.internal OR i.tenant_id=c.tenant_id) GROUP BY i.id
), receipts AS (
  SELECT h.tenant_id,g.po_line_id,sum(g.quantity_received) AS qty
  FROM public.gr_lines g JOIN public.goods_receipts h ON h.id=g.gr_id
  CROSS JOIN active_company c
  WHERE h.status='completed' AND (c.internal OR h.tenant_id=c.tenant_id)
  GROUP BY h.tenant_id,g.po_line_id
), replacements AS (
  SELECT r.tenant_id,r.po_line_id,sum(r.quantity) AS qty
  FROM public.supplier_return_lines r CROSS JOIN active_company c
  WHERE r.replacement_expected AND (c.internal OR r.tenant_id=c.tenant_id)
  GROUP BY r.tenant_id,r.po_line_id
), orders AS (
  SELECT h.tenant_id,l.item_id,h.warehouse_id,l.requisition_line_id,l.quantity,h.status,
    greatest(l.quantity-coalesce(r.qty,0)+coalesce(x.qty,0),0) AS remaining,
    coalesce(h.supplier_confirmed_date,l.expected_date,h.expected_date,h.required_date) AS due
  FROM public.po_lines l JOIN public.purchase_orders h ON h.id=l.po_id
  LEFT JOIN receipts r ON r.po_line_id=l.id AND r.tenant_id=h.tenant_id
  LEFT JOIN replacements x ON x.po_line_id=l.id AND x.tenant_id=h.tenant_id
  CROSS JOIN active_company c
  WHERE l.item_id IS NOT NULL AND h.status IN ('draft','submitted','pending_approval','approved','ordered','partially_received','received')
    AND (c.internal OR (h.tenant_id=c.tenant_id AND (SELECT public.company_module_active('Procurement'))))
), sourced AS (
  SELECT o.tenant_id,o.requisition_line_id,sum(o.quantity) AS quantity
  FROM orders o WHERE o.requisition_line_id IS NOT NULL
  GROUP BY o.tenant_id,o.requisition_line_id
), requisitions AS (
  SELECT h.tenant_id,l.item_id,h.warehouse_id,h.required_date,
    greatest(l.quantity-coalesce(s.quantity,0),0) AS remaining
  FROM public.requisition_lines l JOIN public.purchase_requisitions h ON h.id=l.requisition_id
  LEFT JOIN sourced s ON s.requisition_line_id=l.id AND s.tenant_id=h.tenant_id
  CROSS JOIN active_company c
  WHERE h.status IN ('draft','submitted','pending_approval','approved') AND h.po_id IS NULL AND l.item_id IS NOT NULL
    AND (c.internal OR (h.tenant_id=c.tenant_id AND (SELECT public.company_module_active('Procurement'))))
), facts (tenant_id,item_id,warehouse_id,physical,orders,requisitions,reserved,late_orders,late_requisitions,production,late_production) AS (
  SELECT l.tenant_id,l.item_id,l.warehouse_id,l.physical,0,0,0,0,0,0,0 FROM locations l
  UNION ALL SELECT u.tenant_id,u.item_id,u.warehouse_id,u.physical,0,0,0,0,0,0,0 FROM unallocated u
  UNION ALL SELECT r.tenant_id,r.item_id,r.warehouse_id,0,0,0,0,0,0,0,0
    FROM public.item_replenishment_rules r CROSS JOIN active_company c
    WHERE r.warehouse_id IS NOT NULL AND (c.internal OR r.tenant_id=c.tenant_id)
  UNION ALL SELECT o.tenant_id,o.item_id,o.warehouse_id,0,o.remaining,0,0,
      CASE WHEN o.due<CURRENT_DATE THEN o.remaining ELSE 0 END,0,0,0
    FROM orders o WHERE o.status<>'received'
  UNION ALL SELECT r.tenant_id,r.item_id,r.warehouse_id,0,0,r.remaining,0,0,
      CASE WHEN r.required_date<CURRENT_DATE THEN r.remaining ELSE 0 END,0,0 FROM requisitions r
  UNION ALL SELECT s.tenant_id,s.item_id,s.warehouse_id,0,0,0,s.remaining,0,0,0,0 FROM public.stock_planning_reservations() s
  UNION ALL SELECT e.tenant_id,e.item_id,e.warehouse_id,0,0,0,0,0,0,e.remaining,e.late FROM public.stock_expected_production() e
), totals AS (
  SELECT f.tenant_id,f.item_id,f.warehouse_id,sum(f.physical) AS on_hand,sum(f.orders) AS orders,
    sum(f.requisitions) AS requisitions,sum(f.reserved) AS sales_reserved,
    sum(f.late_orders) AS late_orders,sum(f.late_requisitions) AS late_requisitions,
    sum(f.production) AS production,sum(f.late_production) AS late_production
  FROM facts f GROUP BY f.tenant_id,f.item_id,f.warehouse_id
), available AS (
  SELECT x.tenant_id,x.item_id,x.warehouse_id,x.on_hand,x.orders,x.requisitions,x.sales_reserved,
    (x.warehouse_id IS NULL OR (w.status='active' AND w.purpose='stock')) IS TRUE AS available_scope,
    coalesce(ps.replenishment_include_requisitions,true) AS count_requisitions,
    coalesce(ps.replenishment_include_reservations,true) AS count_reservations,
    x.late_orders,x.late_requisitions,x.production,x.late_production
  FROM totals x JOIN public.items i ON i.id=x.item_id AND i.tenant_id=x.tenant_id AND i.item_type='stock'
  LEFT JOIN public.warehouses w ON w.id=x.warehouse_id AND w.tenant_id=x.tenant_id
  LEFT JOIN public.procurement_settings ps ON ps.tenant_id=x.tenant_id
    AND (auth.uid() IS NULL OR (SELECT public.company_module_active('Procurement')))
  WHERE auth.uid() IS NULL OR ((SELECT public.company_module_active('Inventory'))
    AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
), quantities AS (
  SELECT a.tenant_id,a.item_id,a.warehouse_id,a.on_hand,
    CASE WHEN a.available_scope THEN a.on_hand ELSE 0 END AS available_on_hand,
    a.orders+a.production+CASE WHEN a.count_requisitions THEN a.requisitions ELSE 0 END AS on_order,
    CASE WHEN a.count_reservations THEN a.sales_reserved ELSE 0 END AS reserved,
    a.orders,a.requisitions,a.sales_reserved,a.available_scope,
    a.late_orders+a.late_production+CASE WHEN a.count_requisitions THEN a.late_requisitions ELSE 0 END AS overdue_on_order,a.production
  FROM available a
)
SELECT q.tenant_id,q.item_id,q.warehouse_id,q.on_hand,q.available_on_hand,q.on_order,q.reserved,
  q.available_on_hand+q.on_order-q.reserved AS projected,
  q.orders AS on_order_purchase_orders,q.requisitions AS on_order_requisitions,q.sales_reserved,
  q.available_scope,q.overdue_on_order,q.production AS on_order_production
FROM quantities q;

CREATE OR REPLACE VIEW public.stock_projection_view WITH (security_invoker=on) AS
SELECT p.tenant_id,p.item_id,i.code,i.name,i.unit,sum(p.on_hand)::numeric(18,2) AS on_hand,
  coalesce(sum(p.on_order) FILTER (WHERE p.available_scope),0) AS on_order,
  coalesce(sum(p.reserved) FILTER (WHERE p.available_scope),0) AS reserved,
  coalesce(sum(p.projected) FILTER (WHERE p.available_scope),0) AS projected,
  coalesce(sum(p.on_order_purchase_orders) FILTER (WHERE p.available_scope),0) AS on_order_purchase_orders,
  coalesce(sum(p.on_order_requisitions) FILTER (WHERE p.available_scope),0) AS on_order_requisitions,
  coalesce(sum(p.sales_reserved) FILTER (WHERE p.available_scope),0) AS sales_reserved,
  sum(p.available_on_hand) AS available_on_hand,
  coalesce(sum(p.overdue_on_order) FILTER (WHERE p.available_scope),0) AS overdue_on_order,
  coalesce(sum(p.on_order_production) FILTER (WHERE p.available_scope),0) AS on_order_production
FROM public.stock_projection_by_warehouse_view p JOIN public.items i ON i.id=p.item_id AND i.tenant_id=p.tenant_id
GROUP BY p.tenant_id,p.item_id,i.code,i.name,i.unit;

CREATE OR REPLACE VIEW public.replenishment_rule_scope_view WITH (security_invoker=on) AS
SELECT r.tenant_id,r.id AS rule_id,r.item_id,r.warehouse_id,r.active,r.method,
  r.reorder_point,r.order_qty,r.max_qty,i.procurement_mode,i.status AS item_status,
  CASE WHEN r.warehouse_id IS NULL THEN g.on_hand ELSE coalesce(w.on_hand,0) END AS on_hand,
  CASE WHEN r.warehouse_id IS NULL THEN g.available_on_hand ELSE coalesce(w.available_on_hand,0) END AS available_on_hand,
  CASE WHEN r.warehouse_id IS NULL THEN g.on_order ELSE coalesce(w.on_order,0) END AS on_order,
  CASE WHEN r.warehouse_id IS NULL THEN g.reserved ELSE coalesce(w.reserved,0) END AS reserved,
  CASE WHEN r.warehouse_id IS NULL THEN g.projected ELSE coalesce(w.projected,0) END AS projected,
  CASE WHEN r.warehouse_id IS NULL THEN g.overdue_on_order ELSE coalesce(w.overdue_on_order,0) END AS overdue_on_order,
  CASE WHEN r.warehouse_id IS NULL THEN true ELSE coalesce(w.available_scope,false) END AS available_scope,
  r.active AND EXISTS (
    SELECT FROM public.item_replenishment_rules other WHERE other.tenant_id=r.tenant_id
      AND other.item_id=r.item_id AND other.active AND (other.warehouse_id IS NULL)<>(r.warehouse_id IS NULL)
  ) AS scope_conflict,
  CASE WHEN r.warehouse_id IS NULL THEN g.on_order_production ELSE coalesce(w.on_order_production,0) END AS on_order_production
FROM public.item_replenishment_rules r
JOIN public.items i ON i.id=r.item_id AND i.tenant_id=r.tenant_id AND i.item_type='stock'
LEFT JOIN public.stock_projection_view g ON g.item_id=r.item_id AND g.tenant_id=r.tenant_id AND r.warehouse_id IS NULL
LEFT JOIN public.stock_projection_by_warehouse_view w ON w.item_id=r.item_id AND w.tenant_id=r.tenant_id AND w.warehouse_id=r.warehouse_id
WHERE auth.uid() IS NULL OR (r.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
  AND (SELECT public.company_module_active('Inventory'))
  AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))));
