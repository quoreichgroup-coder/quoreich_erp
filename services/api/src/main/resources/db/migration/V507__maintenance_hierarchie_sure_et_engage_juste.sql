-- V507 : révision finale de la Maintenance.
-- 1. Hiérarchie des emplacements vérifiée sur tous les chemins (fiche, import, code structuré) : pas de boucle,
--    dix niveaux au plus comme dans une structure de codification, rien d'actif sous un emplacement inactif.
-- 2. Coût engagé : ce qui est déjà reçu (pièces) ou facturé (prestations) n'est plus engagé une seconde fois.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_guard_location_tree()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _walk uuid:=NEW.parent_id; _above integer:=0; _below integer:=1; _seen uuid[]:=ARRAY[NEW.id]; _parent_active boolean; _parent_code text; _busy text;
BEGIN
  IF TG_OP='UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id AND NEW.active=OLD.active THEN RETURN NEW; END IF;
  -- Deux déplacements simultanés pourraient former ensemble une boucle que chacun, seul, ne voit pas.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam-location-tree:'||NEW.tenant_id::text,0));
  IF NEW.parent_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
    WHILE _walk IS NOT NULL LOOP
      IF _walk=ANY(_seen) THEN
        RAISE EXCEPTION 'Emplacement % : hiérarchie en boucle refusée',NEW.code USING ERRCODE='QG050';
      END IF;
      _seen:=_seen||_walk; _above:=_above+1;
      SELECT l.parent_id INTO _walk FROM public.eam_functional_locations l WHERE l.tenant_id=NEW.tenant_id AND l.id=_walk;
    END LOOP;
    IF TG_OP='UPDATE' THEN
      WITH RECURSIVE x AS (SELECT NEW.id AS id,1 AS n UNION ALL
        SELECT l.id,x.n+1 FROM public.eam_functional_locations l JOIN x ON l.parent_id=x.id WHERE l.tenant_id=NEW.tenant_id AND x.n<=10)
        SELECT max(n) INTO _below FROM x;
    END IF;
    IF _above+_below>10 THEN
      RAISE EXCEPTION 'Emplacement % : dix niveaux au plus dans la hiérarchie des emplacements',NEW.code USING ERRCODE='QG050';
    END IF;
  END IF;
  IF NEW.active AND NEW.parent_id IS NOT NULL THEN
    SELECT l.active,l.code INTO _parent_active,_parent_code FROM public.eam_functional_locations l WHERE l.tenant_id=NEW.tenant_id AND l.id=NEW.parent_id;
    IF NOT _parent_active THEN
      RAISE EXCEPTION 'Emplacement % : l''emplacement supérieur % est inactif, réactivez-le d''abord',NEW.code,_parent_code USING ERRCODE='QG050';
    END IF;
  END IF;
  IF TG_OP='UPDATE' AND OLD.active AND NOT NEW.active THEN
    SELECT string_agg(c.code,', ' ORDER BY c.code) INTO _busy FROM (
      (SELECT l.code FROM public.eam_functional_locations l WHERE l.tenant_id=NEW.tenant_id AND l.parent_id=NEW.id AND l.active ORDER BY l.code LIMIT 5)
      UNION ALL
      (SELECT e.code FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
        WHERE o.tenant_id=NEW.tenant_id AND o.functional_location_id=NEW.id AND o.technical_status<>'decommissioned' ORDER BY e.code LIMIT 5)) c;
    IF _busy IS NOT NULL THEN
      RAISE EXCEPTION 'Emplacement % : déplacez ou désactivez d''abord ce qu''il porte (%)',NEW.code,_busy USING ERRCODE='QG050';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- Après trg_apply_location_structure, qui déduit le parent du code.
CREATE TRIGGER trg_eam_guard_location_tree BEFORE INSERT OR UPDATE OF parent_id,active ON public.eam_functional_locations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_location_tree();

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_costs(_tenant uuid, _order uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH ops AS (
    SELECT o.id,o.planned_hours,o.added_after_release,c.hourly_rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
    WHERE o.tenant_id=_tenant AND o.work_order_id=_order
  ), common_rate AS (
    SELECT CASE WHEN count(*)>0 AND count(*)=count(hourly_rate) AND count(DISTINCT hourly_rate)=1 THEN max(hourly_rate) END AS rate FROM ops
  ), conf AS (
    SELECT c.hours,coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (SELECT rate FROM common_rate) ELSE o.hourly_rate END) AS hourly_rate
    FROM public.eam_confirmations c LEFT JOIN ops o ON o.id=c.operation_id
    WHERE c.tenant_id=_tenant AND c.work_order_id=_order
  ), req AS (
    SELECT x.*,l.quantity AS req_qty,l.estimated_unit_cost,r.status AS req_status,
      (SELECT jsonb_build_object('qty',pl.quantity,'unit_cost',pl.unit_cost,'status',po.status,'po_line_id',pl.id)
         FROM public.po_lines pl JOIN public.purchase_orders po ON po.id=pl.po_id
        WHERE pl.requisition_line_id=x.requisition_line_id AND po.status NOT IN ('cancelled','rejected') LIMIT 1) AS po
    FROM public.eam_order_requisitions x JOIN public.requisition_lines l ON l.id=x.requisition_line_id
    JOIN public.purchase_requisitions r ON r.id=x.requisition_id
    WHERE x.tenant_id=_tenant AND x.work_order_id=_order
  ), svc_actual AS (
    SELECT coalesce(sum(il.net_amount),0) AS amount FROM req
    JOIN public.ap_invoice_lines il ON il.po_line_id=(req.po->>'po_line_id')::uuid
    JOIN public.ap_invoices ai ON ai.id=il.invoice_id
    WHERE req.service_id IS NOT NULL AND ai.approval_status='approved'
  ), committed AS (
    -- Reste à recevoir (pièces) ou à facturer (prestations) : le reçu est au stock, le facturé est au réel.
    SELECT coalesce(sum(CASE
      WHEN req.po IS NULL AND req.req_status IN ('draft','submitted','pending_approval','approved') THEN req.quantity*coalesce(req.estimated_unit_cost,0)
      WHEN req.po IS NOT NULL AND req.service_id IS NOT NULL AND req.po->>'status' IN ('draft','submitted','pending_approval','approved','ordered','partially_received','received','closed')
        -- En quantité : une prestation facturée moins cher que prévu est soldée, elle ne bloque pas la clôture financière.
        THEN greatest(req.quantity-(SELECT coalesce(sum(il.quantity),0) FROM public.ap_invoice_lines il JOIN public.ap_invoices ai ON ai.id=il.invoice_id
           WHERE il.po_line_id=(req.po->>'po_line_id')::uuid AND ai.approval_status='approved'),0)*coalesce((req.po->>'unit_cost')::numeric,0)
      WHEN req.po IS NOT NULL AND req.po->>'status' IN ('draft','submitted','pending_approval','approved','ordered','partially_received')
        THEN greatest(req.quantity-(SELECT coalesce(sum(g.quantity_received),0) FROM public.gr_lines g JOIN public.goods_receipts r ON r.id=g.gr_id AND r.status='completed'
           WHERE g.po_line_id=(req.po->>'po_line_id')::uuid),0)*coalesce((req.po->>'unit_cost')::numeric,0)
      ELSE 0 END),0) AS amount FROM req
  )
  SELECT jsonb_build_object(
    'planned',jsonb_build_object(
      'labour',(SELECT coalesce(sum(planned_hours*hourly_rate),0) FROM ops WHERE NOT added_after_release),
      'labour_complete',NOT EXISTS (SELECT 1 FROM ops WHERE hourly_rate IS NULL AND planned_hours>0 AND NOT added_after_release),
      'parts',(SELECT coalesce(sum((m.planned_quantity-m.added_quantity)*coalesce(i.average_cost,0)),0) FROM public.eam_work_order_materials m
        JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id WHERE m.tenant_id=_tenant AND m.work_order_id=_order),
      'services',(SELECT coalesce(sum(s.quantity*s.estimated_unit_cost),0) FROM public.eam_work_order_services s
        WHERE s.tenant_id=_tenant AND s.work_order_id=_order)),
    'committed',(SELECT amount FROM committed),
    'actual',jsonb_build_object(
      'labour',(SELECT coalesce(sum(hours*hourly_rate),0) FROM conf),
      'labour_hours',(SELECT coalesce(sum(hours),0) FROM conf),
      'labour_complete',NOT EXISTS (SELECT 1 FROM conf WHERE hourly_rate IS NULL AND hours<>0),
      'parts',(SELECT coalesce(sum(m.issued_value-m.returned_value),0) FROM public.eam_work_order_materials m
        WHERE m.tenant_id=_tenant AND m.work_order_id=_order),
      'services',(SELECT amount FROM svc_actual)))
$function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
