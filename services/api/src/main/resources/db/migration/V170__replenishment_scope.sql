-- Warehouse scope is independent of the warehouse's logistical kind.
ALTER TABLE public.warehouses ADD COLUMN purpose text NOT NULL DEFAULT 'stock'
  CHECK (purpose IN ('stock','equipment_custody'));

ALTER TABLE public.purchase_requisitions
  ADD COLUMN warehouse_id uuid REFERENCES public.warehouses(id),
  ADD COLUMN required_date date,
  ADD COLUMN supplier_id uuid REFERENCES public.suppliers(id);
ALTER TABLE public.purchase_orders
  ADD COLUMN warehouse_id uuid REFERENCES public.warehouses(id),
  ADD COLUMN required_date date;
-- Legacy sales commitments have no persistent source. Keep them unallocated
-- until an explicit assignment is present on a line.
ALTER TABLE public.so_lines ADD COLUMN warehouse_id uuid REFERENCES public.warehouses(id);

-- Omitted supplier catalogue prices are unknown. A literal zero remains valid.
ALTER TABLE public.supplier_items ALTER COLUMN unit_price DROP DEFAULT, ALTER COLUMN unit_price DROP NOT NULL;
ALTER TABLE public.supplier_items ADD COLUMN price_needs_confirmation boolean NOT NULL DEFAULT false;
-- Before V170, both an omitted price and an intentional zero were stored as zero.
UPDATE public.supplier_items s SET price_needs_confirmation=true WHERE s.unit_price=0;
ALTER TABLE public.supplier_items ADD CONSTRAINT supplier_items_unconfirmed_zero
  CHECK (NOT price_needs_confirmation OR unit_price IS NOT DISTINCT FROM 0);

CREATE FUNCTION qerp_module_internal.clear_legacy_supplier_price_confirmation()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF NEW.unit_price IS DISTINCT FROM OLD.unit_price THEN NEW.price_needs_confirmation:=false; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aa_supplier_price_confirmation BEFORE UPDATE OF unit_price ON public.supplier_items
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.clear_legacy_supplier_price_confirmation();

ALTER TABLE public.replenishment_proposals
  ALTER COLUMN unit_price DROP DEFAULT,
  ALTER COLUMN unit_price DROP NOT NULL,
  ALTER COLUMN currency DROP DEFAULT,
  ALTER COLUMN currency DROP NOT NULL,
  ADD COLUMN available_on_hand numeric,
  ADD COLUMN required_date date,
  ADD COLUMN expected_date date,
  ADD COLUMN price_amount text CHECK (price_amount ~ '^[0-9]+([.][0-9]+)?$'),
  ADD COLUMN price_unit text,
  ADD COLUMN price_source text CHECK (price_source IN ('manual','supplier_item')),
  ADD COLUMN supplier_item_id uuid,
  ADD COLUMN price_issue text,
  ADD COLUMN offered_price_amount text,
  ADD COLUMN offered_currency text;
-- Earlier proposals contain unverifiable default zeroes and nominal offers.
-- Preserve their history and require a fresh or explicitly entered estimate.
UPDATE public.replenishment_proposals p
SET unit_price=NULL,currency=NULL,price_issue='legacy_price',required_date=p.needed_by
WHERE p.status='proposed';

CREATE FUNCTION qerp_module_internal.check_planned_warehouse(_tenant uuid,_warehouse uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF _warehouse IS NULL THEN RETURN; END IF;
  PERFORM FROM public.warehouses w WHERE w.id=_warehouse AND w.tenant_id=_tenant
    AND w.status='active' AND w.purpose='stock' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choisissez un dépôt de stock actif dans la société' USING ERRCODE='QG015';
  END IF;
END $$;

CREATE FUNCTION qerp_module_internal.guard_replenishment_destination()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid;
BEGIN
  IF TG_TABLE_NAME='so_lines' THEN
    SELECT h.tenant_id INTO tenant FROM public.sales_orders h WHERE h.id=NEW.so_id;
  ELSE
    tenant:=NEW.tenant_id;
  END IF;
  IF NEW.warehouse_id IS NOT NULL AND
      (TG_OP='INSERT' OR NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id OR
        (to_jsonb(NEW)->>'tenant_id') IS DISTINCT FROM (to_jsonb(OLD)->>'tenant_id') OR
        (to_jsonb(NEW)->>'so_id') IS DISTINCT FROM (to_jsonb(OLD)->>'so_id')) THEN
    PERFORM qerp_module_internal.check_planned_warehouse(tenant,NEW.warehouse_id);
  END IF;
  IF TG_TABLE_NAME='purchase_requisitions' THEN
    IF NEW.supplier_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT FROM public.suppliers s WHERE s.id=NEW.supplier_id AND s.tenant_id=tenant) THEN
        RAISE EXCEPTION 'Fournisseur hors de la société' USING ERRCODE='QG017';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_replenishment_destination BEFORE INSERT OR UPDATE OF warehouse_id,tenant_id,supplier_id
  ON public.purchase_requisitions FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_replenishment_destination();
CREATE TRIGGER trg_replenishment_destination BEFORE INSERT OR UPDATE OF warehouse_id,tenant_id
  ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_replenishment_destination();
CREATE TRIGGER trg_replenishment_destination BEFORE INSERT OR UPDATE OF warehouse_id,so_id
  ON public.so_lines FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_replenishment_destination();

CREATE FUNCTION qerp_module_internal.lock_replenishment(_tenant uuid)
RETURNS void LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('replenishment:'||_tenant::text,0))
$$;

CREATE FUNCTION qerp_module_internal.guard_replenishment_rule_scope()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    PERFORM qerp_module_internal.lock_replenishment(OLD.tenant_id);
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND NEW.tenant_id IS DISTINCT FROM OLD.tenant_id THEN
    RAISE EXCEPTION 'La société de la règle ne peut pas changer' USING ERRCODE='QG017';
  END IF;
  PERFORM qerp_module_internal.lock_replenishment(NEW.tenant_id);
  IF NEW.active THEN
    PERFORM qerp_module_internal.check_planned_warehouse(NEW.tenant_id,NEW.warehouse_id);
    IF EXISTS (SELECT FROM public.item_replenishment_rules r WHERE r.tenant_id=NEW.tenant_id
        AND r.item_id=NEW.item_id AND r.id<>NEW.id AND r.active
        AND (r.warehouse_id IS NULL)<>(NEW.warehouse_id IS NULL)) THEN
      RAISE EXCEPTION 'Une règle globale active ne peut pas coexister avec une règle par dépôt active'
        USING ERRCODE='QG016';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION qerp_module_internal.lock_replenishment_rule_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  PERFORM qerp_module_internal.lock_replenishment(public.get_user_tenant_id(auth.uid()));
  RETURN NULL;
END $$;
CREATE TRIGGER aa_replenishment_rule_write BEFORE INSERT OR UPDATE OR DELETE
  ON public.item_replenishment_rules FOR EACH STATEMENT EXECUTE FUNCTION qerp_module_internal.lock_replenishment_rule_write();

CREATE TRIGGER aa_replenishment_rule_scope BEFORE INSERT OR UPDATE OR DELETE
  ON public.item_replenishment_rules FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_replenishment_rule_scope();

-- Inventory planning may read company-level reservations even if Sales
-- document RLS denies the caller the underlying customer/order details.
CREATE FUNCTION public.stock_planning_reservations()
RETURNS TABLE(tenant_id uuid,item_id uuid,warehouse_id uuid,remaining numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT h.tenant_id,l.item_id,l.warehouse_id,sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0))
  FROM public.so_lines l JOIN public.sales_orders h ON h.id=l.so_id
  WHERE h.status IN ('confirmed','partially_delivered') AND l.item_id IS NOT NULL
    AND (
      (auth.uid() IS NULL AND session_user=current_user)
      OR (h.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
        AND (SELECT public.company_module_active('Inventory')) AND (SELECT public.company_module_active('Sales'))
        AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
    )
  GROUP BY h.tenant_id,l.item_id,l.warehouse_id
$$;
REVOKE ALL ON FUNCTION public.stock_planning_reservations() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.stock_planning_reservations() TO authenticated;

-- Purchase snapshots refer to the declared destination only. Receipts change
-- quantity remaining, never the planning destination of the unreceived balance.
CREATE VIEW public.stock_projection_by_warehouse_view WITH (security_invoker=on) AS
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
), facts (tenant_id,item_id,warehouse_id,physical,orders,requisitions,reserved,late_orders,late_requisitions) AS (
  SELECT l.tenant_id,l.item_id,l.warehouse_id,l.physical,0,0,0,0,0 FROM locations l
  UNION ALL SELECT u.tenant_id,u.item_id,u.warehouse_id,u.physical,0,0,0,0,0 FROM unallocated u
  UNION ALL SELECT r.tenant_id,r.item_id,r.warehouse_id,0,0,0,0,0,0
    FROM public.item_replenishment_rules r CROSS JOIN active_company c
    WHERE r.warehouse_id IS NOT NULL AND (c.internal OR r.tenant_id=c.tenant_id)
  UNION ALL SELECT o.tenant_id,o.item_id,o.warehouse_id,0,o.remaining,0,0,
      CASE WHEN o.due<CURRENT_DATE THEN o.remaining ELSE 0 END,0
    FROM orders o WHERE o.status<>'received'
  UNION ALL SELECT r.tenant_id,r.item_id,r.warehouse_id,0,0,r.remaining,0,0,
      CASE WHEN r.required_date<CURRENT_DATE THEN r.remaining ELSE 0 END FROM requisitions r
  UNION ALL SELECT s.tenant_id,s.item_id,s.warehouse_id,0,0,0,s.remaining,0,0 FROM public.stock_planning_reservations() s
), totals AS (
  SELECT f.tenant_id,f.item_id,f.warehouse_id,sum(f.physical) AS on_hand,sum(f.orders) AS orders,
    sum(f.requisitions) AS requisitions,sum(f.reserved) AS sales_reserved,
    sum(f.late_orders) AS late_orders,sum(f.late_requisitions) AS late_requisitions
  FROM facts f GROUP BY f.tenant_id,f.item_id,f.warehouse_id
), available AS (
  SELECT x.tenant_id,x.item_id,x.warehouse_id,x.on_hand,x.orders,x.requisitions,x.sales_reserved,
    (x.warehouse_id IS NULL OR (w.status='active' AND w.purpose='stock')) IS TRUE AS available_scope,
    coalesce(ps.replenishment_include_requisitions,true) AS count_requisitions,
    coalesce(ps.replenishment_include_reservations,true) AS count_reservations,
    x.late_orders,x.late_requisitions
  FROM totals x JOIN public.items i ON i.id=x.item_id AND i.tenant_id=x.tenant_id AND i.item_type='stock'
  LEFT JOIN public.warehouses w ON w.id=x.warehouse_id AND w.tenant_id=x.tenant_id
  LEFT JOIN public.procurement_settings ps ON ps.tenant_id=x.tenant_id
    AND (auth.uid() IS NULL OR (SELECT public.company_module_active('Procurement')))
  WHERE auth.uid() IS NULL OR ((SELECT public.company_module_active('Inventory'))
    AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
), quantities AS (
  SELECT a.tenant_id,a.item_id,a.warehouse_id,a.on_hand,
    CASE WHEN a.available_scope THEN a.on_hand ELSE 0 END AS available_on_hand,
    a.orders+CASE WHEN a.count_requisitions THEN a.requisitions ELSE 0 END AS on_order,
    CASE WHEN a.count_reservations THEN a.sales_reserved ELSE 0 END AS reserved,
    a.orders,a.requisitions,a.sales_reserved,a.available_scope,
    a.late_orders+CASE WHEN a.count_requisitions THEN a.late_requisitions ELSE 0 END AS overdue_on_order
  FROM available a
)
SELECT q.tenant_id,q.item_id,q.warehouse_id,q.on_hand,q.available_on_hand,q.on_order,q.reserved,
  q.available_on_hand+q.on_order-q.reserved AS projected,
  q.orders AS on_order_purchase_orders,q.requisitions AS on_order_requisitions,q.sales_reserved,
  q.available_scope,q.overdue_on_order
FROM quantities q;
GRANT SELECT ON public.stock_projection_by_warehouse_view TO authenticated;

-- Keep the original columns and types for legacy callers.
CREATE OR REPLACE VIEW public.stock_projection_view WITH (security_invoker=on) AS
SELECT p.tenant_id,p.item_id,i.code,i.name,i.unit,sum(p.on_hand)::numeric(18,2) AS on_hand,
  coalesce(sum(p.on_order) FILTER (WHERE p.available_scope),0) AS on_order,
  coalesce(sum(p.reserved) FILTER (WHERE p.available_scope),0) AS reserved,
  coalesce(sum(p.projected) FILTER (WHERE p.available_scope),0) AS projected,
  coalesce(sum(p.on_order_purchase_orders) FILTER (WHERE p.available_scope),0) AS on_order_purchase_orders,
  coalesce(sum(p.on_order_requisitions) FILTER (WHERE p.available_scope),0) AS on_order_requisitions,
  coalesce(sum(p.sales_reserved) FILTER (WHERE p.available_scope),0) AS sales_reserved,
  sum(p.available_on_hand) AS available_on_hand,
  coalesce(sum(p.overdue_on_order) FILTER (WHERE p.available_scope),0) AS overdue_on_order
FROM public.stock_projection_by_warehouse_view p JOIN public.items i ON i.id=p.item_id AND i.tenant_id=p.tenant_id
GROUP BY p.tenant_id,p.item_id,i.code,i.name,i.unit;

-- The same row per rule supplies both interactive preview and generation.
-- Existing overlapping rules stay visible until explicitly resolved.
CREATE VIEW public.replenishment_rule_scope_view WITH (security_invoker=on) AS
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
  ) AS scope_conflict
FROM public.item_replenishment_rules r
JOIN public.items i ON i.id=r.item_id AND i.tenant_id=r.tenant_id AND i.item_type='stock'
LEFT JOIN public.stock_projection_view g ON g.item_id=r.item_id AND g.tenant_id=r.tenant_id AND r.warehouse_id IS NULL
LEFT JOIN public.stock_projection_by_warehouse_view w ON w.item_id=r.item_id AND w.tenant_id=r.tenant_id AND w.warehouse_id=r.warehouse_id
WHERE auth.uid() IS NULL OR (r.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
  AND (SELECT public.company_module_active('Inventory'))
  AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))));
GRANT SELECT ON public.replenishment_rule_scope_view TO authenticated;

-- A single transaction lock per company orders rule edits, generation, price
-- acceptance and conversion. Lock the active profile before taking that lock.
CREATE FUNCTION qerp_module_internal.replenishment_tenant()
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid;
BEGIN
  SELECT p.tenant_id INTO tenant FROM public.profiles p WHERE p.id=auth.uid() FOR SHARE;
  IF tenant IS NULL OR public.has_permission(auth.uid(),'procurement.replenish') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : Paramétrer et lancer le réapprovisionnement' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Inventory');
  PERFORM qerp_module_internal.lock_replenishment(tenant);
  RETURN tenant;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.generate_replenishment_proposals()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=qerp_module_internal.replenishment_tenant();
  company_currency text;
  generated integer;
BEGIN
  PERFORM public.require_company_module('Procurement');
  IF EXISTS (SELECT FROM public.replenishment_rule_scope_view r WHERE r.tenant_id=tenant AND r.scope_conflict) THEN
    RAISE EXCEPTION 'Conflit de règles de réapprovisionnement : suspendez la règle globale ou les règles par dépôt' USING ERRCODE='QG016';
  END IF;
  SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=tenant FOR SHARE;
  IF company_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Devise de la société invalide' USING ERRCODE='QG016';
  END IF;

  DELETE FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.status='proposed';
  INSERT INTO public.replenishment_proposals
    (tenant_id,rule_id,item_id,warehouse_id,supplier_id,on_hand,available_on_hand,on_order,reserved,projected,
     reorder_point,quantity,unit_price,currency,needed_by,required_date,expected_date,created_by,
     price_amount,price_unit,price_source,supplier_item_id,price_issue,offered_price_amount,offered_currency)
  SELECT tenant,r.rule_id,r.item_id,r.warehouse_id,v.supplier_id,r.on_hand,r.available_on_hand,r.on_order,r.reserved,r.projected,
    r.reorder_point,q.qty,(p.price->>'amount')::numeric,company_currency,d.eta,CURRENT_DATE,d.eta,auth.uid(),
    p.price->>'amount',p.price->>'unit',p.price->>'source',(p.price->>'supplier_item_id')::uuid,p.price->>'reason',
    CASE WHEN v.currency<>company_currency THEN trim_scale(v.unit_price)::text END,
    CASE WHEN v.currency<>company_currency THEN v.currency END
  FROM public.replenishment_rule_scope_view r
  LEFT JOIN public.procurement_settings cfg ON cfg.tenant_id=r.tenant_id
  LEFT JOIN LATERAL (
    SELECT s.supplier_id,CASE WHEN NOT s.price_needs_confirmation THEN s.unit_price END AS unit_price,
      s.currency,s.lead_time_days,s.min_order_qty,s.order_multiple
    FROM public.supplier_items s JOIN public.suppliers h ON h.id=s.supplier_id AND h.tenant_id=s.tenant_id
    WHERE s.tenant_id=r.tenant_id AND s.item_id=r.item_id AND s.active
      AND (s.valid_from IS NULL OR s.valid_from<=CURRENT_DATE) AND (s.valid_to IS NULL OR s.valid_to>=CURRENT_DATE)
    ORDER BY (s.currency=company_currency AND s.unit_price IS NOT NULL AND NOT s.price_needs_confirmation) DESC,s.is_preferred DESC,
      CASE WHEN s.currency=company_currency AND NOT s.price_needs_confirmation THEN s.unit_price END NULLS LAST,s.supplier_id
    LIMIT 1
  ) v ON true
  CROSS JOIN LATERAL (SELECT public.replenishment_quantity(r.method,r.projected,r.reorder_point,r.order_qty,
      r.max_qty,v.min_order_qty,v.order_multiple) AS qty) q
  CROSS JOIN LATERAL (SELECT CURRENT_DATE+coalesce(v.lead_time_days,cfg.default_lead_time_days,0) AS eta) d
  CROSS JOIN LATERAL (SELECT public.resolve_item_price(r.item_id,'purchase',v.supplier_id,company_currency,CURRENT_DATE,q.qty) AS price) p
  WHERE r.tenant_id=tenant AND r.active AND r.available_scope AND r.item_status='active'
    AND r.procurement_mode IN ('purchased','mixed') AND q.qty>0;
  GET DIAGNOSTICS generated=ROW_COUNT;
  RETURN generated;
END $$;

-- The manual estimate is in the actual company currency. A foreign offer
-- remains visible as supplier information and is never relabelled or converted.
CREATE FUNCTION public.resolve_replenishment_proposal_price(_id uuid,_amount text,_currency text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=qerp_module_internal.replenishment_tenant();
  company_currency text;
BEGIN
  PERFORM public.require_company_module('Procurement');
  SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=tenant FOR SHARE;
  IF company_currency IS DISTINCT FROM _currency OR company_currency !~ '^[A-Z]{3}$'
      OR _amount IS NULL OR _amount !~ '^[0-9]{1,14}([.][0-9]{1,4})?$' THEN
    RAISE EXCEPTION 'Confirmez un prix positif ou nul avec au plus quatre décimales dans la devise de la société (%)',company_currency
      USING ERRCODE='QG016';
  END IF;
  UPDATE public.replenishment_proposals p
    SET unit_price=_amount::numeric,currency=company_currency,price_amount=trim_scale(_amount::numeric)::text,
      price_unit=i.unit,price_source='manual',supplier_item_id=NULL,price_issue=NULL
  FROM public.items i WHERE p.id=_id AND p.tenant_id=tenant AND p.status='proposed'
    AND i.tenant_id=p.tenant_id AND i.id=p.item_id AND i.status='active' AND i.procurement_mode IN ('purchased','mixed');
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposition introuvable ou déjà traitée' USING ERRCODE='QG016'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.resolve_replenishment_proposal_price(uuid,text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.resolve_replenishment_proposal_price(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.convert_replenishment_proposals(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  tenant uuid:=qerp_module_internal.replenishment_tenant();
  company_currency text;
  grouped record;
  pr uuid;
  converted integer:=0;
BEGIN
  PERFORM public.require_company_module('Procurement');
  IF coalesce(cardinality(_ids),0)=0 THEN
    RAISE EXCEPTION 'Sélectionner au moins une proposition' USING ERRCODE='QG016';
  END IF;
  PERFORM FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.id=ANY(_ids) ORDER BY p.id FOR UPDATE;
  IF EXISTS (
    SELECT FROM unnest(_ids) x(id) LEFT JOIN public.replenishment_proposals p ON p.id=x.id AND p.tenant_id=tenant
    WHERE p.id IS NULL OR p.status<>'proposed'
  ) THEN
    RAISE EXCEPTION 'Proposition introuvable ou déjà traitée : relancer le calcul' USING ERRCODE='QG016';
  END IF;

  SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=tenant FOR SHARE;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p WHERE p.tenant_id=tenant AND p.id=ANY(_ids)
      AND (p.price_amount IS NULL OR p.price_source IS NULL OR p.currency IS DISTINCT FROM company_currency)
  ) THEN
    RAISE EXCEPTION 'Prix de la demande incomplet : confirmez une estimation dans la devise de la société' USING ERRCODE='QG016';
  END IF;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p
    LEFT JOIN public.replenishment_rule_scope_view r ON r.rule_id=p.rule_id AND r.tenant_id=p.tenant_id
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND (
      r.rule_id IS NULL OR NOT r.active OR r.scope_conflict OR NOT r.available_scope OR r.item_status<>'active'
      OR r.procurement_mode NOT IN ('purchased','mixed') OR r.item_id<>p.item_id
      OR r.warehouse_id IS DISTINCT FROM p.warehouse_id OR r.projected>r.reorder_point
    )
  ) THEN
    RAISE EXCEPTION 'Le besoin d’achat ou la portée a changé : relancez le calcul' USING ERRCODE='QG016';
  END IF;
  IF EXISTS (
    SELECT FROM public.replenishment_proposals p
    CROSS JOIN LATERAL (SELECT public.resolve_item_price(p.item_id,'purchase',p.supplier_id,company_currency,CURRENT_DATE,p.quantity) AS value) s
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND p.price_source='supplier_item'
      AND (s.value->>'amount' IS DISTINCT FROM p.price_amount OR s.value->>'unit' IS DISTINCT FROM p.price_unit
        OR (s.value->>'supplier_item_id')::uuid IS DISTINCT FROM p.supplier_item_id)
  ) THEN
    RAISE EXCEPTION 'Prix fournisseur modifié : relancez le calcul ou confirmez une estimation' USING ERRCODE='QG016';
  END IF;

  FOR grouped IN
    SELECT p.supplier_id,s.name AS supplier_name,p.warehouse_id,p.required_date,
      sum(p.quantity*p.unit_price) AS total
    FROM public.replenishment_proposals p LEFT JOIN public.suppliers s ON s.id=p.supplier_id AND s.tenant_id=p.tenant_id
    WHERE p.tenant_id=tenant AND p.id=ANY(_ids)
    GROUP BY p.supplier_id,s.name,p.warehouse_id,p.required_date
    ORDER BY p.supplier_id,p.warehouse_id,p.required_date
  LOOP
    INSERT INTO public.purchase_requisitions
      (tenant_id,requested_by,request_date,description,status,warehouse_id,required_date,supplier_id,estimated_total)
    VALUES (tenant,auth.uid(),CURRENT_DATE,
      'Réapprovisionnement' || coalesce(' — '||grouped.supplier_name,' — fournisseur à choisir'),
      'draft',grouped.warehouse_id,grouped.required_date,grouped.supplier_id,grouped.total)
    RETURNING id INTO pr;
    WITH picked AS (
      UPDATE public.replenishment_proposals p SET status='converted',requisition_id=pr,decided_by=auth.uid(),decided_at=now()
      WHERE p.tenant_id=tenant AND p.id=ANY(_ids) AND p.supplier_id IS NOT DISTINCT FROM grouped.supplier_id
        AND p.warehouse_id IS NOT DISTINCT FROM grouped.warehouse_id AND p.required_date IS NOT DISTINCT FROM grouped.required_date
      RETURNING p.*
    )
    INSERT INTO public.requisition_lines
      (requisition_id,item_id,description,quantity,estimated_unit_cost,price_amount,price_unit,price_currency,price_source,supplier_item_id)
    SELECT pr,p.item_id,i.name,p.quantity,p.unit_price,p.price_amount,p.price_unit,p.currency,p.price_source,p.supplier_item_id
    FROM picked p JOIN public.items i ON i.id=p.item_id AND i.tenant_id=p.tenant_id;
    converted:=converted+1;
  END LOOP;
  RETURN converted;
END $$;

-- Restrict normal sales delivery, without changing stock transfers or custody
-- movements. Warehouse rows are locked against status/purpose changes.
CREATE OR REPLACE FUNCTION public.resolve_inventory_outbound_warehouse(_tenant uuid,_item uuid,_quantity numeric,_requested uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE i public.items%ROWTYPE; preferred uuid; available uuid[]; located numeric;
BEGIN
  i:=public.stock_item_of_tenant(_tenant,_item,NULL);
  IF _requested IS NOT NULL THEN
    PERFORM qerp_module_internal.check_planned_warehouse(_tenant,_requested);
    PERFORM public.stock_item_of_tenant(_tenant,_item,_requested);
    RETURN _requested;
  END IF;
  IF i.item_type<>'stock' THEN RETURN NULL; END IF;
  SELECT w.id INTO preferred FROM public.warehouses w
  WHERE w.tenant_id=_tenant AND w.status='active' AND w.purpose='stock'
    AND (w.id=i.default_warehouse_id OR w.id=(SELECT s.default_warehouse_id FROM public.inventory_settings s WHERE s.tenant_id=_tenant))
  ORDER BY (w.id IS NOT DISTINCT FROM i.default_warehouse_id) DESC LIMIT 1 FOR SHARE;
  IF preferred IS NOT NULL THEN RETURN preferred; END IF;

  SELECT array_agg(d.id ORDER BY d.id) INTO available FROM (
    SELECT w.id FROM public.item_locations l
    JOIN public.warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
    WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.quantity_on_hand>=_quantity AND w.status='active' AND w.purpose='stock'
    ORDER BY w.id FOR SHARE OF w
  ) d;
  IF cardinality(available)=1 THEN RETURN available[1]; END IF;
  IF cardinality(available)>1 THEN
    RAISE EXCEPTION 'Choisissez le dépôt de livraison : plusieurs dépôts disposent de cet article' USING ERRCODE='QG015';
  END IF;
  SELECT coalesce(sum(l.quantity_on_hand),0) INTO located
    FROM public.item_locations l WHERE l.tenant_id=_tenant AND l.item_id=_item;
  IF i.quantity_on_hand-located>=_quantity THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM public.item_locations l WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.quantity_on_hand<>0) THEN
    RAISE EXCEPTION 'Stock insuffisant dans un dépôt de stock actif' USING ERRCODE='QG015';
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.resolve_item_price(_item_id uuid,_side text,_supplier_id uuid DEFAULT NULL,
    _currency text DEFAULT NULL,_date date DEFAULT CURRENT_DATE,_quantity numeric DEFAULT 1) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  tenant uuid := public.document_item_tenant(_side);
  item public.items%ROWTYPE;
  supplier_price public.supplier_items%ROWTYPE;
  amount numeric;
  currency text;
  source text;
  reason text;
BEGIN
  SELECT i.* INTO item FROM public.items i WHERE i.id=_item_id AND i.tenant_id=tenant AND i.status='active';
  IF NOT FOUND THEN reason := 'unavailable_item';
  ELSIF _quantity IS NULL OR _quantity<=0 OR _quantity::text IN ('NaN','Infinity') THEN reason := 'invalid_quantity';
  ELSIF _date IS NULL THEN reason := 'missing_date';
  ELSIF _side IN ('sale','sales','ar') THEN
    IF item.sales_price_currency IS NULL OR item.selling_price IS NULL THEN reason := 'missing_price';
    ELSIF _currency IS NOT NULL AND _currency<>item.sales_price_currency THEN reason := 'currency_mismatch';
    ELSE amount := item.selling_price; currency := item.sales_price_currency; source := 'sales_default'; END IF;
  ELSIF _supplier_id IS NULL THEN reason := 'missing_supplier';
  ELSE
    SELECT s.* INTO supplier_price FROM public.supplier_items s
      JOIN public.suppliers v ON v.id=s.supplier_id AND v.tenant_id=tenant
      WHERE s.tenant_id=tenant AND s.item_id=item.id AND s.supplier_id=_supplier_id AND s.active;
    IF NOT FOUND OR supplier_price.unit_price IS NULL THEN reason := 'missing_price';
    ELSIF supplier_price.price_needs_confirmation THEN reason := 'unconfirmed_legacy_price';
    ELSIF _currency IS NOT NULL AND supplier_price.currency<>_currency THEN reason := 'currency_mismatch';
    ELSIF _date<supplier_price.valid_from OR _date>supplier_price.valid_to THEN reason := 'date_mismatch';
    ELSIF _quantity<supplier_price.min_order_qty OR mod(_quantity,nullif(supplier_price.order_multiple,0))<>0 THEN reason := 'quantity_mismatch';
    ELSE amount := supplier_price.unit_price; currency := supplier_price.currency; source := 'supplier_item'; END IF;
  END IF;
  RETURN jsonb_build_object('matched',amount IS NOT NULL,'amount',trim_scale(amount)::text,'unit',item.unit,
    'source',source,'currency',currency,'supplier_item_id',CASE WHEN source='supplier_item' THEN supplier_price.id END,'reason',reason);
END $$;

-- Extend V169's snapshot check to an explicitly named requisition supplier.
-- The private evidence remains bound to the originating document.
CREATE TABLE qerp_module_internal.accepted_requisition_supplier_price (
  requisition_id uuid NOT NULL REFERENCES public.purchase_requisitions(id) ON DELETE CASCADE,
  supplier_item_id uuid NOT NULL,
  snapshot_digest bytea NOT NULL,
  PRIMARY KEY (requisition_id,supplier_item_id,snapshot_digest)
);
REVOKE ALL ON qerp_module_internal.accepted_requisition_supplier_price FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.check_document_price_currency() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE document_currency text; document_tenant uuid; document_supplier uuid; po uuid; invoice uuid; requisition uuid; digest bytea; row_data jsonb := to_jsonb(NEW); submitted numeric;
BEGIN
  EXECUTE format('SELECT coalesce(to_jsonb(h)->>''currency'',t.currency),h.tenant_id,(to_jsonb(h)->>''supplier_id'')::uuid FROM public.%I h
    JOIN public.tenants t ON t.id=h.tenant_id WHERE h.id=$1',TG_ARGV[0])
    INTO document_currency,document_tenant,document_supplier USING (to_jsonb(NEW)->>TG_ARGV[1])::uuid;
  NEW.price_currency:=coalesce(NEW.price_currency,document_currency);
  IF NEW.price_currency IS DISTINCT FROM document_currency THEN
    RAISE EXCEPTION 'Devise du prix différente de la devise de la pièce' USING ERRCODE='22023';
  END IF;
  submitted := coalesce(row_data->>'fx_unit_price',row_data->>'fx_unit_cost',row_data->>'unit_price',
    row_data->>'unit_cost',row_data->>'estimated_unit_cost')::numeric;
  IF NEW.price_amount IS NOT NULL AND NEW.price_amount::numeric IS DISTINCT FROM submitted THEN
    RAISE EXCEPTION 'Montant du prix différent du montant retenu sur la ligne' USING ERRCODE='22023';
  END IF;
  NEW.price_amount:=trim_scale(submitted)::text;
  IF (NEW.price_source IS NOT DISTINCT FROM 'supplier_item') <> (NEW.supplier_item_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Référence et source du prix fournisseur incompatibles' USING ERRCODE='QG017';
  END IF;
  IF NEW.supplier_item_id IS NOT NULL THEN
    po:=(row_data->>'po_id')::uuid;
    IF TG_TABLE_NAME='ap_invoice_lines' THEN invoice:=NEW.invoice_id; END IF;
    IF TG_TABLE_NAME='requisition_lines' THEN requisition:=NEW.requisition_id; END IF;
    IF num_nonnulls(po,invoice,requisition)<>1 OR document_supplier IS NULL THEN
      RAISE EXCEPTION 'Prix fournisseur sans document fournisseur' USING ERRCODE='QG017';
    END IF;
    digest:=sha256(convert_to(jsonb_build_array(document_tenant,document_supplier,NEW.item_id,NEW.price_amount,
        NEW.price_currency,NEW.price_unit)::text,'UTF8'));
    IF NOT EXISTS (SELECT 1 FROM public.supplier_items s WHERE s.id=NEW.supplier_item_id AND s.tenant_id=document_tenant
          AND s.item_id=NEW.item_id AND s.supplier_id=document_supplier)
        AND NOT EXISTS (SELECT 1 FROM qerp_module_internal.accepted_supplier_price a
          WHERE a.po_id IS NOT DISTINCT FROM po AND a.invoice_id IS NOT DISTINCT FROM invoice
            AND a.supplier_item_id=NEW.supplier_item_id AND a.snapshot_digest=digest)
        AND NOT EXISTS (SELECT FROM qerp_module_internal.accepted_requisition_supplier_price a
          WHERE a.requisition_id=requisition AND a.supplier_item_id=NEW.supplier_item_id AND a.snapshot_digest=digest)
        AND NOT EXISTS (
          SELECT FROM public.requisition_lines l JOIN public.purchase_requisitions h ON h.id=l.requisition_id
          JOIN qerp_module_internal.accepted_requisition_supplier_price a ON a.requisition_id=h.id
          WHERE po IS NOT NULL AND l.id=(row_data->>'requisition_line_id')::uuid
            AND h.tenant_id=document_tenant AND h.supplier_id=document_supplier AND l.item_id=NEW.item_id
            AND l.supplier_item_id=NEW.supplier_item_id AND l.price_amount=NEW.price_amount
            AND l.price_currency=NEW.price_currency AND l.price_unit IS NOT DISTINCT FROM NEW.price_unit
            AND a.supplier_item_id=NEW.supplier_item_id AND a.snapshot_digest=digest
        )
        AND NOT EXISTS (SELECT 1 FROM public.po_lines pl JOIN public.purchase_orders h ON h.id=pl.po_id
          WHERE pl.id=(row_data->>'po_line_id')::uuid AND invoice IS NOT NULL
            AND h.tenant_id=document_tenant AND h.supplier_id=document_supplier AND pl.item_id=NEW.item_id
            AND pl.supplier_item_id=NEW.supplier_item_id AND pl.price_amount=NEW.price_amount
            AND pl.price_currency=NEW.price_currency AND pl.price_unit IS NOT DISTINCT FROM NEW.price_unit) THEN
      RAISE EXCEPTION 'Référence de prix fournisseur incompatible avec la ligne' USING ERRCODE='QG017';
    END IF;
    IF requisition IS NOT NULL THEN
      INSERT INTO qerp_module_internal.accepted_requisition_supplier_price(requisition_id,supplier_item_id,snapshot_digest)
        VALUES(requisition,NEW.supplier_item_id,digest) ON CONFLICT DO NOTHING;
    ELSE
      INSERT INTO qerp_module_internal.accepted_supplier_price(po_id,invoice_id,supplier_item_id,snapshot_digest)
        VALUES(po,invoice,NEW.supplier_item_id,digest) ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.save_document_draft(_kind text, _id uuid, _expected_tenant uuid,
    _header jsonb, _lines jsonb, _analytics jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE
  tenant uuid := public.get_user_tenant_id(auth.uid());
  module_name text; permission_name text; doc_table text; line_table text; parent_key text;
  doc_sections text; line_sections text; header_keys text[]; line_keys text[];
  doc_id uuid := _id; doc jsonb; payload jsonb; raw_line jsonb; cols text;
  saved_line_id uuid; line_no integer := 0; linked_pr_lines uuid[] := ARRAY[]::uuid[];
BEGIN
  CASE _kind
  WHEN 'PR' THEN
    module_name:='Procurement'; permission_name:='procurement.requisition';
    doc_table:='purchase_requisitions'; line_table:='requisition_lines'; parent_key:='requisition_id';
    doc_sections:='purchase_requisition_analytics'; line_sections:='requisition_line_analytics';
    header_keys:=ARRAY['pr_number','description','request_date','estimated_total','warehouse_id','required_date','supplier_id']; line_keys:=ARRAY['estimated_unit_cost'];
  WHEN 'PO' THEN
    module_name:='Procurement'; permission_name:='procurement.order';
    doc_table:='purchase_orders'; line_table:='po_lines'; parent_key:='po_id';
    doc_sections:='purchase_order_analytics'; line_sections:='po_line_analytics';
    header_keys:=ARRAY['po_number','supplier_id','order_date','expected_date','incoterm','total','currency','exchange_rate','warehouse_id','required_date'];
    line_keys:=ARRAY['unit_cost','expected_date','fx_unit_cost','requisition_line_id'];
  WHEN 'AP' THEN
    module_name:='AP'; permission_name:='ap.invoice';
    doc_table:='ap_invoices'; line_table:='ap_invoice_lines'; parent_key:='invoice_id';
    doc_sections:='ap_invoice_analytics'; line_sections:='ap_invoice_line_analytics';
    header_keys:=ARRAY['supplier_id','po_id','invoice_number','invoice_date','due_date','control_total','currency','exchange_rate','withholding_rate_id'];
    line_keys:=ARRAY['unit_price','discount_pct','tax_code_id','po_line_id','expense_account_id','fx_unit_price'];
  ELSE RAISE EXCEPTION 'Type de pièce inconnu' USING ERRCODE='22023';
  END CASE;
  IF tenant IS NULL OR tenant IS DISTINCT FROM _expected_tenant OR public.can_access_alert_module(module_name) IS NOT TRUE
      OR public.has_permission(auth.uid(),permission_name) IS NOT TRUE THEN
    RAISE EXCEPTION 'Écriture de la pièce interdite dans la société active' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(_header) IS DISTINCT FROM 'object' OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'En-tête ou lignes invalides' USING ERRCODE='22023';
  END IF;
  IF _kind='AP' AND jsonb_array_length(_lines)=0 THEN RAISE EXCEPTION 'Au moins une ligne de facture' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO payload FROM jsonb_each(_header) WHERE key=ANY(header_keys);
  IF _id IS NULL THEN
    payload:=payload || jsonb_build_object('tenant_id',tenant,CASE _kind WHEN 'PR' THEN 'requested_by' ELSE 'created_by' END,auth.uid());
    IF _kind='AP' THEN payload:=payload || '{"status":"draft","approval_status":"draft","amount_paid":0,"subtotal":0,"tax_amount":0,"total":0}'; END IF;
    SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
    EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) RETURNING id',doc_table,cols)
      INTO doc_id USING payload;
  ELSE
    EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE id=$1 AND tenant_id=$2 FOR UPDATE',doc_table) INTO doc USING doc_id,tenant;
    IF doc IS NULL THEN RAISE EXCEPTION 'Pièce introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF (_kind='AP' AND (doc->>'status'<>'draft' OR doc->>'approval_status' NOT IN ('draft','rejected','pending') OR doc->>'journal_entry_id' IS NOT NULL))
        OR (_kind<>'AP' AND doc->>'status' NOT IN ('draft','rejected')) THEN
      RAISE EXCEPTION 'La pièce ne peut plus être modifiée' USING ERRCODE='QG008';
    END IF;
    IF _kind='PR' THEN
      -- A PO source foreign key takes a key-share lock on its PR line. Lock
      -- these rows before checking references so a concurrent link cannot be cleared by deletion.
      PERFORM l.id FROM public.requisition_lines l WHERE l.requisition_id=doc_id ORDER BY l.id FOR UPDATE;
      IF EXISTS (
        SELECT FROM jsonb_array_elements(_lines) AS x(line)
        WHERE x.line->>'id' IS NOT NULL AND NOT EXISTS (
          SELECT FROM public.requisition_lines l WHERE l.requisition_id=doc_id AND l.id=(x.line->>'id')::uuid)
      ) THEN RAISE EXCEPTION 'Identifiant de ligne de la demande invalide' USING ERRCODE='QG017'; END IF;
      IF EXISTS (
        SELECT FROM jsonb_array_elements(_lines) AS x(line) WHERE x.line->>'id' IS NOT NULL
        GROUP BY (x.line->>'id')::uuid HAVING count(*)>1
      ) THEN RAISE EXCEPTION 'Une ligne de la demande figure en double' USING ERRCODE='QG017'; END IF;
      SELECT coalesce(array_agg(l.id),ARRAY[]::uuid[]) INTO linked_pr_lines
      FROM public.requisition_lines l WHERE l.requisition_id=doc_id AND EXISTS (
        SELECT FROM public.po_lines p JOIN public.purchase_orders o ON o.id=p.po_id
        WHERE p.requisition_line_id=l.id AND o.tenant_id=tenant);
      IF EXISTS (
        SELECT FROM public.requisition_lines l WHERE l.id=ANY(linked_pr_lines) AND NOT EXISTS (
          SELECT FROM jsonb_array_elements(_lines) AS x(line)
          WHERE (x.line->>'id')::uuid=l.id AND nullif(x.line->>'item_id','')::uuid IS NOT DISTINCT FROM l.item_id
            AND (x.line->>'quantity')::numeric IS NOT DISTINCT FROM l.quantity)
      ) THEN
        RAISE EXCEPTION 'Une ligne liée à une commande doit garder son article et sa quantité. Conservez la ligne et enregistrez le besoin supplémentaire séparément.'
          USING ERRCODE='QG016';
      END IF;
    END IF;
    IF payload<>'{}'::jsonb THEN
      SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
      EXECUTE format('UPDATE public.%1$I SET (%2$s)=(SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1)) WHERE id=$2 AND tenant_id=$3 RETURNING id',doc_table,cols)
        INTO doc_id USING payload,_id,tenant;
      IF doc_id IS NULL THEN RAISE EXCEPTION 'Écriture de la pièce interdite' USING ERRCODE='42501'; END IF;
    END IF;
    EXECUTE format('DELETE FROM public.%I WHERE %I=$1 AND NOT (id=ANY($2))',line_table,parent_key) USING doc_id,linked_pr_lines;
  END IF;
  IF _analytics IS NOT NULL AND _analytics <> 'null'::jsonb THEN
    EXECUTE format('DELETE FROM public.%I WHERE document_id=$1 AND tenant_id=$2',doc_sections) USING doc_id,tenant;
    EXECUTE format('INSERT INTO public.%I (tenant_id,document_id,axis_id,value_id)
      SELECT $1,$2,key::uuid,value::uuid FROM jsonb_each_text($3) WHERE nullif(btrim(value),'''') IS NOT NULL',doc_sections)
      USING tenant,doc_id,_analytics;
  END IF;
  line_keys:=line_keys || ARRAY['item_id','description','quantity','price_amount','price_unit','price_currency','price_source','supplier_item_id'];
  FOR raw_line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) INTO payload FROM jsonb_each(raw_line) WHERE key=ANY(line_keys);
    payload:=payload || jsonb_build_object(parent_key,doc_id);
    IF payload->>'item_id'='' THEN payload:=payload-'item_id'; END IF;
    IF _kind='AP' THEN
      line_no:=line_no+1;
      payload:=payload || jsonb_build_object('tenant_id',tenant,'line_no',line_no,'discount_pct',coalesce(payload->>'discount_pct','0'));
    END IF;
    SELECT string_agg(quote_ident(k),',' ORDER BY k) INTO cols FROM jsonb_object_keys(payload) k;
    IF _kind='PR' AND (raw_line->>'id')::uuid=ANY(linked_pr_lines) THEN
      EXECUTE format('UPDATE public.requisition_lines SET (%1$s)=(SELECT %1$s FROM jsonb_populate_record(NULL::public.requisition_lines,$1))
        WHERE id=$2 AND requisition_id=$3 RETURNING id',cols) INTO saved_line_id USING payload,(raw_line->>'id')::uuid,doc_id;
      IF saved_line_id IS NULL THEN RAISE EXCEPTION 'Écriture de la ligne de demande interdite' USING ERRCODE='42501'; END IF;
      IF raw_line ? 'analytics' AND jsonb_typeof(raw_line->'analytics')='object' THEN
        DELETE FROM public.requisition_line_analytics a WHERE a.line_id=saved_line_id AND a.tenant_id=tenant;
      END IF;
    ELSE
      EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I,$1) RETURNING id',line_table,cols)
        INTO saved_line_id USING payload;
    END IF;
    IF jsonb_typeof(raw_line->'analytics') IS DISTINCT FROM 'null' AND raw_line ? 'analytics' THEN
      EXECUTE format('INSERT INTO public.%I (tenant_id,line_id,axis_id,value_id)
        SELECT $1,$2,key::uuid,value::uuid FROM jsonb_each_text($3) WHERE nullif(btrim(value),'''') IS NOT NULL
        ON CONFLICT (line_id,axis_id) DO UPDATE SET value_id=excluded.value_id',line_sections) USING tenant,saved_line_id,raw_line->'analytics';
    END IF;
  END LOOP;
  EXECUTE format('SELECT to_jsonb(h) FROM public.%I h WHERE id=$1 AND tenant_id=$2',doc_table) INTO doc USING doc_id,tenant;
  RETURN doc;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.convert_pr_to_po(_pr_id uuid, _supplier_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _pr public.purchase_requisitions%ROWTYPE;
  _po_id uuid;
  _po_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF NOT public.has_procurement_perm(auth.uid(), 'convert') THEN
    RAISE EXCEPTION 'Droit insuffisant : la conversion d''une demande en commande est réservée au contrôleur des achats ou à un approbateur de niveau 2 et plus'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _pr FROM public.purchase_requisitions WHERE id = _pr_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _pr.tenant_id IS DISTINCT FROM _tenant THEN
    RAISE EXCEPTION 'Demande d''achat introuvable' USING ERRCODE = '22023';
  END IF;
  IF _pr.status <> 'approved' THEN
    RAISE EXCEPTION 'La demande % doit être approuvée pour être convertie (statut : %)', _pr.pr_number, _pr.status
      USING ERRCODE = '23514';
  END IF;
  IF _pr.po_id IS NOT NULL THEN
    RAISE EXCEPTION 'La demande % est déjà convertie en commande', _pr.pr_number USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = _supplier_id AND s.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Fournisseur introuvable dans la société' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.requisition_lines rl WHERE rl.requisition_id = _pr_id) THEN
    RAISE EXCEPTION 'La demande % n''a aucune ligne : rien à commander', _pr.pr_number USING ERRCODE = '23514';
  END IF;

  IF _pr.supplier_id IS DISTINCT FROM _supplier_id AND EXISTS (
    SELECT FROM public.requisition_lines l WHERE l.requisition_id=_pr_id AND l.price_source='supplier_item'
  ) THEN
    RAISE EXCEPTION 'La demande comporte un prix fournisseur accepté : confirmez le même fournisseur ou négociez un nouveau prix'
      USING ERRCODE='QG016';
  END IF;
  IF EXISTS (
    SELECT FROM public.requisition_lines l JOIN public.po_lines p ON p.requisition_line_id=l.id
    JOIN public.purchase_orders h ON h.id=p.po_id AND h.tenant_id=_tenant
    WHERE l.requisition_id=_pr_id AND h.status NOT IN ('cancelled','rejected')
  ) THEN
    RAISE EXCEPTION 'Une commande reprend déjà des lignes de cette demande' USING ERRCODE='QG016';
  END IF;

  -- Numéro : séquence de la table (valeur par défaut de po_number).
  INSERT INTO public.purchase_orders (tenant_id, supplier_id, order_date, total, status, created_by, warehouse_id, required_date, expected_date)
  VALUES (_pr.tenant_id, _supplier_id, CURRENT_DATE, COALESCE(_pr.estimated_total, 0), 'draft', auth.uid(),
    _pr.warehouse_id,_pr.required_date,(SELECT CURRENT_DATE+max(p.expected_date-p.created_at::date)
      FROM public.replenishment_proposals p WHERE p.tenant_id=_tenant AND p.requisition_id=_pr_id AND p.supplier_id=_supplier_id))
  RETURNING id, po_number INTO _po_id, _po_number;

  -- total : colonne calculée par la base ; le total de la commande est recalculé par recompute_po_total.
  INSERT INTO public.po_lines (po_id, item_id, description, quantity, unit_cost, requisition_line_id)
  SELECT _po_id, rl.item_id, rl.description, rl.quantity, rl.estimated_unit_cost, rl.id
    FROM public.requisition_lines rl WHERE rl.requisition_id = _pr_id;

  UPDATE public.purchase_requisitions SET po_id = _po_id, status = 'converted' WHERE id = _pr_id;

  PERFORM public.notify_procurement(_pr.tenant_id, 'info',
    'Demande convertie en commande', _pr.pr_number || ' → ' || _po_number, _po_id::text);
  RETURN _po_id;
END;
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.award_rfq(_rfq uuid, _awards jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _t uuid := public.rfq_require('procurement.rfq_award');
  _r public.rfqs%ROWTYPE; _s public.rfq_settings; _a jsonb; _l public.rfq_lines%ROWTYPE; _q public.rfq_quotes%ROWTYPE;
  _best numeric; _mine numeric; _quotes integer; _sup record; _po uuid; _pos jsonb := '[]'; _rate numeric; _rs public.rfq_suppliers%ROWTYPE; _pr public.purchase_requisitions%ROWTYPE;
BEGIN
  SELECT * INTO _r FROM public.rfqs WHERE id = _rfq AND tenant_id = _t FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Demande de prix introuvable dans la société' USING ERRCODE = 'QG036'; END IF;
  IF _r.status <> 'sent' THEN RAISE EXCEPTION 'Demande de prix % : seule une demande envoyée s''attribue', _r.rfq_number USING ERRCODE = 'QG036'; END IF;
  IF _r.requisition_id IS NOT NULL THEN
    SELECT h.* INTO _pr FROM public.purchase_requisitions h
      WHERE h.id=_r.requisition_id AND h.tenant_id=_t FOR UPDATE;
    IF NOT FOUND OR _pr.status<>'approved' OR _pr.po_id IS NOT NULL OR EXISTS (
      SELECT FROM public.requisition_lines l JOIN public.po_lines p ON p.requisition_line_id=l.id
      JOIN public.purchase_orders h ON h.id=p.po_id AND h.tenant_id=_t
      WHERE l.requisition_id=_pr.id AND h.status NOT IN ('cancelled','rejected')
    ) THEN RAISE EXCEPTION 'La demande d’origine doit être approuvée et disponible pour attribution' USING ERRCODE='QG036'; END IF;
  END IF;
  _s := public.rfq_setting(_t);
  IF _s.award_second_person AND _r.created_by = auth.uid() THEN
    RAISE EXCEPTION 'Demande de prix % : l''attribution revient à une autre personne que son auteur', _r.rfq_number USING ERRCODE = '42501';
  END IF;
  IF jsonb_array_length(COALESCE(_awards, '[]')) <> (SELECT count(*) FROM public.rfq_lines WHERE rfq_id = _rfq) THEN
    RAISE EXCEPTION 'Demande de prix % : attribuez chaque ligne, une seule fois', _r.rfq_number USING ERRCODE = 'QG036';
  END IF;
  FOR _a IN SELECT * FROM jsonb_array_elements(_awards) LOOP
    SELECT * INTO _l FROM public.rfq_lines WHERE id = NULLIF(_a ->> 'line_id', '')::uuid AND rfq_id = _rfq;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne inconnue sur la demande %', _r.rfq_number USING ERRCODE = 'QG036'; END IF;
    SELECT * INTO _q FROM public.rfq_quotes WHERE rfq_line_id = _l.id AND supplier_id = NULLIF(_a ->> 'supplier_id', '')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne % : ce fournisseur n''a pas fait d''offre', _l.line_no USING ERRCODE = 'QG036'; END IF;
    SELECT * INTO _rs FROM public.rfq_suppliers WHERE rfq_id = _rfq AND supplier_id = _q.supplier_id;
    IF _rs.valid_until IS NOT NULL AND _rs.valid_until < CURRENT_DATE THEN
      RAISE EXCEPTION 'Ligne % : l''offre retenue a expiré le %', _l.line_no, _rs.valid_until USING ERRCODE = 'QG036';
    END IF;
    SELECT count(*), min(unit_price_base) INTO _quotes, _best FROM public.rfq_comparison WHERE rfq_line_id = _l.id AND NOT expired;
    IF _s.min_quotes IS NOT NULL AND _quotes < _s.min_quotes THEN
      RAISE EXCEPTION 'Ligne % : % offre(s) valable(s), la société en exige % avant attribution', _l.line_no, _quotes, _s.min_quotes USING ERRCODE = 'QG036';
    END IF;
    _mine := _q.unit_price * COALESCE(public.exchange_rate_at(_t, _q.currency, CURRENT_DATE), 1);
    INSERT INTO public.rfq_awards (tenant_id, rfq_id, rfq_line_id, supplier_id, unit_price, currency, cheapest, reason)
    VALUES (_t, _rfq, _l.id, _q.supplier_id, _q.unit_price, _q.currency, _mine <= _best, NULLIF(btrim(COALESCE(_a ->> 'reason', '')), ''));
  END LOOP;
  -- Une commande brouillon par fournisseur retenu, au prix et dans la devise de son offre.
  FOR _sup IN SELECT DISTINCT a.supplier_id, a.currency FROM public.rfq_awards a WHERE a.rfq_id = _rfq LOOP
    SELECT * INTO _rs FROM public.rfq_suppliers WHERE rfq_id = _rfq AND supplier_id = _sup.supplier_id;
    _rate := COALESCE(public.exchange_rate_at(_t, _sup.currency, CURRENT_DATE), 1);
    INSERT INTO public.purchase_orders (tenant_id, supplier_id, order_date, total, status, created_by, currency, exchange_rate, incoterm, warehouse_id, required_date)
    VALUES (_t, _sup.supplier_id, CURRENT_DATE, 0, 'draft', auth.uid(), _sup.currency, CASE WHEN _sup.currency IS NULL THEN NULL ELSE _rate END,
      _rs.incoterm,_pr.warehouse_id,_pr.required_date)
    RETURNING id INTO _po;
    INSERT INTO public.po_lines (po_id, item_id, description, quantity, unit_cost, fx_unit_cost, requisition_line_id,price_source,price_unit)
    SELECT _po,l.item_id,l.description,l.quantity,round(a.unit_price*_rate,4),
      CASE WHEN a.currency IS NULL THEN NULL ELSE a.unit_price END,l.requisition_line_id,'manual',i.unit
      FROM public.rfq_awards a JOIN public.rfq_lines l ON l.id = a.rfq_line_id
      LEFT JOIN public.items i ON i.id=l.item_id AND i.tenant_id=_t
     WHERE a.rfq_id = _rfq AND a.supplier_id = _sup.supplier_id AND a.currency IS NOT DISTINCT FROM _sup.currency
     ORDER BY l.line_no;
    UPDATE public.rfq_awards SET po_id = _po WHERE rfq_id = _rfq AND supplier_id = _sup.supplier_id AND currency IS NOT DISTINCT FROM _sup.currency;
    _pos := _pos || jsonb_build_object('po_id', _po, 'supplier_id', _sup.supplier_id);
  END LOOP;
  UPDATE public.rfqs SET status = 'awarded', awarded_by = auth.uid(), awarded_at = now() WHERE id = _rfq;
  IF _r.requisition_id IS NOT NULL THEN
    UPDATE public.purchase_requisitions SET status = 'converted', po_id = (_pos -> 0 ->> 'po_id')::uuid WHERE id = _r.requisition_id;
  END IF;
  RETURN jsonb_build_object('purchase_orders', _pos);
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
