-- V524 : la disponibilité des pièces d'un ordre de travail compte tous les besoins du dépôt (Maintenance).
-- Avant : ventes et autres ordres de travail seulement. Une pièce promise à la fabrication ou réservée dans Stocks
-- s'affichait « en stock », et une pièce bloquée ou en contrôle qualité aussi, alors que sa sortie est refusée (V346).
-- Même règle que le contrôle de disponibilité de Stocks (V349, V384) : libre = physique - contrôle qualité - bloqué ;
-- réservé = ventes confirmées + ordres de fabrication lancés + réservations ouvertes + autres ordres de travail.

-- 1. Besoins des autres modules pour un article dans un dépôt : une seule règle pour la fiche et la sortie directe.
CREATE FUNCTION qerp_module_internal.eam_reserved_outside(_tenant uuid,_item uuid,_warehouse uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0)) FROM public.so_lines l JOIN public.sales_orders s ON s.id=l.so_id
      WHERE s.tenant_id=_tenant AND s.status IN ('confirmed','partially_delivered') AND l.item_id=_item AND l.warehouse_id=_warehouse),0)
    +coalesce((SELECT sum(greatest(c.planned_quantity-c.issued_quantity+c.returned_quantity,0)) FROM public.production_order_components c
      JOIN public.production_orders o ON o.tenant_id=c.tenant_id AND o.id=c.order_id
      WHERE c.tenant_id=_tenant AND c.item_id=_item AND o.issue_warehouse_id=_warehouse AND o.status='released'),0)
    +coalesce((SELECT sum(r.quantity-r.issued_quantity) FROM public.stock_reservations r
      WHERE r.tenant_id=_tenant AND r.item_id=_item AND r.warehouse_id=_warehouse AND r.status='open'),0)
$$;
-- Lecture par article : la seule clé des composants portait sur l'ordre.
CREATE INDEX production_order_components_item ON public.production_order_components(tenant_id,item_id);

-- 2. Fiche, liste, planning, libération et demande d'achat lisent tous cette fonction.
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_availability(uuid,uuid)',
$o$      coalesce((SELECT sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0)) FROM public.so_lines l JOIN public.sales_orders s ON s.id=l.so_id
        WHERE s.tenant_id=n.tenant_id AND s.status IN ('confirmed','partially_delivered') AND l.item_id=n.item_id AND l.warehouse_id=n.warehouse_id),0)$o$,
$n$      qerp_module_internal.eam_reserved_outside(n.tenant_id,n.item_id,n.warehouse_id)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_availability(uuid,uuid)',
$o$        AND l.warehouse_id=m.warehouse_id),0) AS on_hand,$o$,
$n$        AND l.warehouse_id=m.warehouse_id),0) AS on_hand,
      coalesce((SELECT t.quality_qty+t.blocked_qty FROM public.item_stock_types t WHERE t.tenant_id=m.tenant_id AND t.item_id=m.item_id
        AND t.warehouse_id=m.warehouse_id),0) AS not_free,$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_availability(uuid,uuid)',
$o$greatest(n.on_hand-o.reserved_by_others,0) AS available,
      greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0),0) AS shortage,
      greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0)-n.requested,0) AS residual,$o$,
$n$greatest(n.on_hand-n.not_free-o.reserved_by_others,0) AS available,
      greatest(n.to_issue-greatest(n.on_hand-n.not_free-o.reserved_by_others,0),0) AS shortage,
      greatest(n.to_issue-greatest(n.on_hand-n.not_free-o.reserved_by_others,0)-n.requested,0) AS residual,$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_availability(uuid,uuid)',
$o$'on_hand',j.on_hand,'reserved_by_others'$o$,$n$'on_hand',j.on_hand,'not_free',j.not_free,'reserved_by_others'$n$);

-- 3. Sortie directe : « déjà réservé » compte aussi les autres modules.
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_read_issue_stock(uuid,jsonb)',
$o$'reserved',coalesce(r.qty,0))$o$,
$n$'reserved',coalesce(r.qty,0)+qerp_module_internal.eam_reserved_outside(_tenant,i.id,_wh))$n$);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
