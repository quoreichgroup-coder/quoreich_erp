-- V482 — Maintenance, gestion des travaux, lot D : liste de prélèvement des pièces.
--
-- Référence : audit des retours du propriétaire du 25/12/2026 (§ 3.6 et § 8). SAP imprime la liste de prélèvement avec les
-- papiers de l'ordre ; le magasin sort ensuite sur la réservation.
--
--   Lecture seule, pour un ou plusieurs ordres libérés ou en cours : reste à sortir de chaque pièce, stock du dépôt et
--   emplacements où prélever. L'emplacement suit la règle que Stocks applique à la sortie : emplacement fixe de l'article,
--   puis l'entrée la plus ancienne. Un stock commun à plusieurs ordres va d'abord à l'ordre prévu le plus tôt.
--   La sortie elle-même reste l'action existante issue_parts, ordre par ordre : aucune écriture nouvelle ici.

CREATE FUNCTION qerp_module_internal.eam_read_pick_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _ids uuid[]; _found integer;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['ids']);
  IF jsonb_typeof(_data->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'ids') NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Un à cinquante ordres requis' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(DISTINCT qerp_module_internal.eam_uuid(jsonb_build_object('id',x),'id',true)) INTO _ids FROM jsonb_array_elements(_data->'ids') x;
  SELECT count(*) INTO _found FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=ANY(_ids);
  IF _found<>cardinality(_ids) THEN RAISE EXCEPTION 'Ordre de travail introuvable' USING ERRCODE='42501'; END IF;

  RETURN jsonb_build_object(
    'today',CURRENT_DATE,
    'orders',(SELECT jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'status',w.status,'priority',w.priority,
        'version',w.version,'planned_start',w.planned_start,'equipment_code',e.code,'equipment_name',e.name,
        'pickable',w.status IN ('released','in_progress')) ORDER BY w.planned_start NULLS LAST,w.number)
      FROM public.eam_work_orders w JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
      WHERE w.tenant_id=_tenant AND w.id=ANY(_ids)),
    'lines',coalesce((
      WITH need AS (
        SELECT m.id,m.work_order_id,m.item_id,m.warehouse_id,m.planned_quantity,w.number,
          m.planned_quantity-(m.issued_quantity-m.returned_quantity) AS qty,
          -- Part du stock déjà promise aux ordres servis avant celui-ci.
          sum(m.planned_quantity-(m.issued_quantity-m.returned_quantity)) OVER (PARTITION BY m.item_id,m.warehouse_id
            ORDER BY w.planned_start NULLS LAST,w.number,m.id) AS upto
        FROM public.eam_work_order_materials m JOIN public.eam_work_orders w ON w.tenant_id=m.tenant_id AND w.id=m.work_order_id
        WHERE m.tenant_id=_tenant AND m.work_order_id=ANY(_ids) AND w.status IN ('released','in_progress')
          AND m.planned_quantity>m.issued_quantity-m.returned_quantity
      ), bins AS (
        SELECT s.item_id,s.warehouse_id,b.code,s.quantity,
          sum(s.quantity) OVER (PARTITION BY s.item_id,s.warehouse_id ORDER BY (f.bin_id IS NULL),s.first_in_at NULLS LAST,s.bin_id) AS upto
        FROM public.item_bin_stock s JOIN public.warehouse_bins b ON b.tenant_id=s.tenant_id AND b.id=s.bin_id
        LEFT JOIN public.item_fixed_bins f ON f.tenant_id=s.tenant_id AND f.item_id=s.item_id AND f.warehouse_id=s.warehouse_id AND f.bin_id=s.bin_id
        WHERE s.tenant_id=_tenant AND s.quantity>0
          AND EXISTS (SELECT 1 FROM need n WHERE n.item_id=s.item_id AND n.warehouse_id=s.warehouse_id)
      ), stock AS (
        SELECT n.*,(SELECT coalesce(sum(l.quantity_on_hand),0) FROM public.item_locations l
          WHERE l.tenant_id=_tenant AND l.item_id=n.item_id AND l.warehouse_id=n.warehouse_id) AS on_hand FROM need n
      ), picked AS (
        SELECT k.*,h.code AS warehouse_code,h.name AS warehouse_name,h.bin_managed,i.code AS item_code,i.name AS item_name,i.unit,i.tracking_mode,
          CASE WHEN h.bin_managed THEN coalesce((SELECT jsonb_agg(jsonb_build_object('code',b.code,
                'quantity',least(b.upto,k.upto)-greatest(b.upto-b.quantity,k.upto-k.qty)) ORDER BY b.upto,b.code)
              FROM bins b WHERE b.item_id=k.item_id AND b.warehouse_id=k.warehouse_id
                AND least(b.upto,k.upto)>greatest(b.upto-b.quantity,k.upto-k.qty)),'[]') ELSE '[]' END AS places
        FROM stock k JOIN public.warehouses h ON h.tenant_id=_tenant AND h.id=k.warehouse_id JOIN public.items i ON i.tenant_id=_tenant AND i.id=k.item_id
      )
      SELECT jsonb_agg(jsonb_build_object('material_id',p.id,'order_id',p.work_order_id,'order_number',p.number,'item_code',p.item_code,
          'item_name',p.item_name,'unit',p.unit,'tracking_mode',p.tracking_mode,'warehouse_id',p.warehouse_id,'warehouse_code',p.warehouse_code,
          'warehouse_name',p.warehouse_name,'planned_quantity',p.planned_quantity,'to_pick',p.qty,'on_hand',p.on_hand,'bins',p.places,
          'proposed',CASE WHEN p.bin_managed THEN (SELECT coalesce(sum((x->>'quantity')::numeric),0) FROM jsonb_array_elements(p.places) x)
            ELSE least(p.qty,greatest(p.on_hand-(p.upto-p.qty),0)) END)
        ORDER BY p.warehouse_code,p.places->0->>'code' NULLS LAST,p.item_code,p.number,p.id)
      FROM picked p),'[]'));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_pick_list','eam_read_pick_list',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
