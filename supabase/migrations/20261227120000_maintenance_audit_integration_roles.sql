-- V402 : Maintenance, audit approfondi du 20/12/2026, tranche C (intégration et rôles).
-- M-08 : la demande d'achat créée depuis un ordre porte la section analytique de l'ordre sur chacune de ses lignes
--        (requisition_line_analytics) ; la chaîne V78 la porte ensuite à la commande puis à la facture, et le contrôle
--        budgétaire par section la voit. La section est celle de l'ordre au moment de la demande.
-- M-10 : « demandé » (disponibilité de l'ordre) est net des quantités déjà reçues sur les commandes issues de la
--        demande : reçues, elles sont dans le stock disponible et ne doivent plus être comptées deux fois.
-- M-20 : avis, ordres et alertes de maintenance signalés en temps réel (déclencheur V118, et publication du nuage
--        dans scripts/schema/supabase-platform.sql).
-- M-24 : trois rôles système, personnalisables par société (V147) : Technicien maintenance, Planificateur
--        maintenance, Responsable maintenance. Le paramétrage reste à l'administrateur.

-- M-08 : SECURITY INVOKER : l'écriture passe la RLS et la garde des sections de ligne (demande en brouillon).
CREATE FUNCTION public.eam_requisition_line_section() RETURNS trigger
LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF NEW.requisition_line_id IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.requisition_line_analytics(tenant_id,line_id,axis_id,value_id)
  SELECT NEW.tenant_id,NEW.requisition_line_id,v.axis_id,v.id
    FROM public.eam_work_orders w JOIN public.analytic_values v ON v.tenant_id=w.tenant_id AND v.id=w.analytic_value_id
   WHERE w.tenant_id=NEW.tenant_id AND w.id=NEW.work_order_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_requisition_line_section AFTER INSERT ON public.eam_order_requisitions
  FOR EACH ROW EXECUTE FUNCTION public.eam_requisition_line_section();
REVOKE ALL ON FUNCTION public.eam_requisition_line_section() FROM PUBLIC,anon;

-- M-10.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_availability(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH need AS (
    SELECT m.*,i.code AS item_code,i.name AS item_name,h.name AS warehouse_name,
      greatest(m.planned_quantity-m.issued_quantity+m.returned_quantity,0) AS to_issue,
      coalesce((SELECT sum(l.quantity_on_hand) FROM public.item_locations l WHERE l.tenant_id=m.tenant_id AND l.item_id=m.item_id
        AND l.warehouse_id=m.warehouse_id),0) AS on_hand,
      -- Demandé encore attendu : quantité demandée moins ce qui a déjà été reçu (réceptions validées) sur les
      -- lignes de commande issues de la ligne de demande.
      coalesce((SELECT sum(greatest(x.quantity-coalesce((SELECT sum(g.quantity_received) FROM public.po_lines pl
            JOIN public.gr_lines g ON g.po_line_id=pl.id JOIN public.goods_receipts r2 ON r2.id=g.gr_id AND r2.status='completed'
           WHERE pl.requisition_line_id=x.requisition_line_id),0),0))
        FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
        WHERE x.tenant_id=m.tenant_id AND x.material_id=m.id AND r.status NOT IN ('rejected','cancelled')),0) AS requested
    FROM public.eam_work_order_materials m
    JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id
    JOIN public.warehouses h ON h.tenant_id=m.tenant_id AND h.id=m.warehouse_id
    WHERE m.tenant_id=_tenant AND m.work_order_id=_order
  ), others AS (
    SELECT n.id,
      coalesce((SELECT sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0)) FROM public.so_lines l JOIN public.sales_orders s ON s.id=l.so_id
        WHERE s.tenant_id=n.tenant_id AND s.status IN ('confirmed','partially_delivered') AND l.item_id=n.item_id AND l.warehouse_id=n.warehouse_id),0)
      +coalesce((SELECT sum(greatest(o.planned_quantity-o.issued_quantity+o.returned_quantity,0)) FROM public.eam_work_order_materials o
        JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
        WHERE o.tenant_id=n.tenant_id AND o.item_id=n.item_id AND o.warehouse_id=n.warehouse_id AND o.id<>n.id
          AND w.status IN ('released','in_progress')),0) AS reserved_by_others
    FROM need n
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('material_id',n.id,'item_id',n.item_id,'item_code',n.item_code,'item_name',n.item_name,
      'warehouse_id',n.warehouse_id,'warehouse_name',n.warehouse_name,'planned',n.planned_quantity,'to_issue',n.to_issue,
      'on_hand',n.on_hand,'reserved_by_others',o.reserved_by_others,
      'available',greatest(n.on_hand-o.reserved_by_others,0),
      'shortage',greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0),0),
      'requested',n.requested,
      'residual',greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0)-n.requested,0)) ORDER BY n.item_code),'[]')
  FROM need n JOIN others o ON o.id=n.id
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

-- M-20.
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE OR DELETE ON public.eam_notifications
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE OR DELETE ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE OR DELETE ON public.eam_alerts
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();

-- M-24.
INSERT INTO public.erp_system_roles(code,label,module) VALUES
  ('maintenance_technician','Technicien maintenance','maintenance'),
  ('maintenance_planner','Planificateur maintenance','maintenance'),
  ('maintenance_manager','Responsable maintenance','maintenance');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT v.r,p.code FROM (VALUES
    ('maintenance_technician',ARRAY['maintenance.notify','maintenance.execute','maintenance.measure']),
    ('maintenance_planner',ARRAY['maintenance.notify','maintenance.measure','maintenance.plan','maintenance.preventive',
      'maintenance.master_data','maintenance.engineering','maintenance.reports','maintenance.export']),
    ('maintenance_manager',ARRAY['maintenance.notify','maintenance.measure','maintenance.execute','maintenance.plan',
      'maintenance.preventive','maintenance.master_data','maintenance.engineering','maintenance.reports','maintenance.export',
      'maintenance.release','maintenance.close','maintenance.financial_close','maintenance.approve_baseline'])) AS v(r,codes)
  JOIN public.erp_permission_catalog p ON p.code=ANY(v.codes);
-- Sociétés existantes : seulement les trois nouveaux rôles. seed_tenant_system_roles réajouterait aussi les droits
-- qu'une société a retirés de ses autres rôles standard (V147).
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_roles(tenant_id,name,description,is_system,code)
SELECT t.id,
       CASE WHEN EXISTS (SELECT 1 FROM public.erp_roles x WHERE x.tenant_id=t.id AND x.name=s.label) THEN s.label||' (système)' ELSE s.label END,
       'Rôle système',true,s.code
  FROM public.tenants t CROSS JOIN public.erp_system_roles s
 WHERE s.code IN ('maintenance_technician','maintenance_planner','maintenance_manager')
   AND NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.tenant_id=t.id AND r.code=s.code);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.code IN ('maintenance_technician','maintenance_planner','maintenance_manager')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);
