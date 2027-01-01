-- V763 : Stocks, alertes qui arrivent, stock libre identique partout, pièces critiques protégées, un seul seuil (audit 86 : S-04 à S-16, S-21, S-24, S-25, M17).

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Réglages de la société.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.inventory_settings
  ADD COLUMN critical_part_alerts_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN future_adjustments boolean NOT NULL DEFAULT false,
  ADD COLUMN equipment_stock_control text NOT NULL DEFAULT 'block' CHECK (equipment_stock_control IN ('block','off'));
ALTER TABLE public.procurement_settings ADD COLUMN replenishment_include_quality boolean NOT NULL DEFAULT true;
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)'::regprocedure,
  '_s.replenishment_include_production := true;','_s.replenishment_include_production := true; _s.replenishment_include_quality := true;');

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Une seule définition du stock libre : ni bloqué, ni périmé, ni au parc de garde, ni dans un dépôt inactif.
-- ───────────────────────────────────────────────────────────────────────────────
-- Un lot périmé est souvent aussi bloqué : on prend la plus grande des deux quantités, pas leur somme.
CREATE FUNCTION qerp_module_internal.stock_positions(_tenant uuid, _count_quality boolean)
RETURNS TABLE(item_id uuid, warehouse_id uuid, on_hand numeric, unusable numeric, in_scope boolean)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH late AS (
    SELECT b.item_id,b.warehouse_id,sum(b.quantity) AS qty FROM public.item_batch_stock b JOIN public.stock_batches k ON k.tenant_id=b.tenant_id AND k.id=b.batch_id
    WHERE b.tenant_id=_tenant AND k.expiry_date<CURRENT_DATE
      AND coalesce((SELECT s.expired_batch_policy FROM public.inventory_settings s WHERE s.tenant_id=_tenant),'block_deliveries')<>'allow'
    GROUP BY b.item_id,b.warehouse_id)
  SELECT l.item_id,l.warehouse_id,l.quantity_on_hand,
    greatest(least(greatest(coalesce(t.blocked_qty,0)+CASE WHEN _count_quality THEN 0 ELSE coalesce(t.quality_qty,0) END,coalesce(k.qty,0)),l.quantity_on_hand),0),
    w.status='active' AND w.purpose='stock'
  FROM public.item_locations l JOIN public.warehouses w ON w.id=l.warehouse_id AND w.tenant_id=l.tenant_id
  LEFT JOIN public.item_stock_types t ON t.tenant_id=l.tenant_id AND t.item_id=l.item_id AND t.warehouse_id=l.warehouse_id
  LEFT JOIN late k ON k.item_id=l.item_id AND k.warehouse_id=l.warehouse_id
  WHERE l.tenant_id=_tenant
$$;
-- Niveau de chaque article stocké et actif : libre, seuil, pièce critique.
CREATE FUNCTION qerp_module_internal.stock_levels(_tenant uuid)
RETURNS TABLE(item_id uuid, free_quantity numeric, threshold numeric, critical boolean, low boolean)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH rule AS (SELECT coalesce((SELECT s.replenishment_include_quality FROM public.procurement_settings s WHERE s.tenant_id=_tenant),true) AS quality),
  free AS (SELECT p.item_id,sum(p.on_hand) AS placed,sum(p.on_hand-p.unusable) FILTER (WHERE p.in_scope) AS qty
    FROM rule CROSS JOIN LATERAL qerp_module_internal.stock_positions(_tenant,rule.quality) p GROUP BY p.item_id),
  level AS (SELECT i.id,i.quantity_on_hand-coalesce(f.placed,0)+coalesce(f.qty,0) AS qty,greatest(coalesce(i.reorder_level,0),coalesce(i.safety_stock,0)) AS threshold,
      EXISTS (SELECT 1 FROM public.eam_critical_parts c WHERE c.tenant_id=_tenant AND c.item_id=i.id) AS critical
    FROM public.items i LEFT JOIN free f ON f.item_id=i.id WHERE i.tenant_id=_tenant AND i.item_type='stock' AND i.status='active')
  -- Une pièce critique se surveille même sans seuil : à zéro, elle manque.
  SELECT l.id,l.qty,l.threshold,l.critical,l.threshold>0 AND l.qty<=l.threshold OR l.critical AND l.qty<=0 FROM level l
$$;
-- Passages publics, pour les vues : la société de la personne connectée, avec l'accès Stocks ou Achats.
CREATE FUNCTION public.stock_levels() RETURNS TABLE(tenant_id uuid, item_id uuid, free_quantity numeric, threshold numeric, critical boolean, low boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$ /* company_module_guard : contrôle du module dans le corps */
DECLARE t uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF t IS NULL OR NOT public.company_module_active('Inventory') OR NOT (public.can_access_alert_module('Inventory') OR public.can_access_alert_module('Procurement')) THEN RETURN; END IF;
  RETURN QUERY SELECT t,l.item_id,l.free_quantity,l.threshold,l.critical,l.low FROM qerp_module_internal.stock_levels(t) l;
END $$;
CREATE FUNCTION public.stock_unusable() RETURNS TABLE(tenant_id uuid, item_id uuid, warehouse_id uuid, quantity numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$ /* company_module_guard : contrôle du module dans le corps */
DECLARE t uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF t IS NOT NULL AND (NOT public.company_module_active('Inventory') OR NOT (public.can_access_alert_module('Inventory') OR public.can_access_alert_module('Procurement'))) THEN RETURN; END IF;
  IF t IS NULL AND (auth.uid() IS NOT NULL OR session_user<>current_user) THEN RETURN; END IF;
  RETURN QUERY SELECT c.id,p.item_id,p.warehouse_id,p.unusable FROM public.tenants c
    CROSS JOIN LATERAL qerp_module_internal.stock_positions(c.id,coalesce((SELECT s.replenishment_include_quality FROM public.procurement_settings s WHERE s.tenant_id=c.id),true)) p
    WHERE (t IS NULL OR c.id=t) AND p.unusable>0;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_positions(uuid,boolean), qerp_module_internal.stock_levels(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stock_levels(), public.stock_unusable() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stock_levels(), public.stock_unusable() TO authenticated;

-- Projection : mêmes colonnes ; la part inutilisable sort du disponible, pas du stock physique.
DO $do$
DECLARE _def text := rtrim(pg_get_viewdef('public.stock_projection_by_warehouse_view'::regclass),'; '||chr(10)); _old text; _new text; _pair record;
BEGIN
  FOR _pair IN SELECT * FROM (VALUES
    ('WHEN a.available_scope THEN a.on_hand','WHEN a.available_scope THEN a.on_hand-COALESCE(u.quantity, 0::numeric)'),
    ('FROM available a','FROM available a LEFT JOIN public.stock_unusable() u ON u.tenant_id=a.tenant_id AND u.item_id=a.item_id AND u.warehouse_id=a.warehouse_id')) v(old,new) LOOP
    IF (length(_def)-length(replace(_def,_pair.old,'')))/length(_pair.old)<>1 THEN RAISE EXCEPTION 'Vue de projection inattendue : %',_pair.old; END IF;
    _def := replace(_def,_pair.old,_pair.new);
  END LOOP;
  EXECUTE 'CREATE OR REPLACE VIEW public.stock_projection_by_warehouse_view WITH (security_invoker=on) AS '||_def;
END $do$;

-- Contrôle de disponibilité : même stock libre. La marchandise en route n'est pas encore libre.
-- Les trois retouches ne sont valables qu'ensemble.
SET LOCAL check_function_bodies = off;
SELECT qerp_module_internal.patch_function('qerp_module_internal.availability_shortfalls(uuid,uuid[])'::regprocedure,v.old,v.new) FROM (VALUES
  ('greatest(l.quantity_on_hand - coalesce(t.quality_qty, 0) - coalesce(t.blocked_qty, 0), 0) AS qty','l.on_hand - l.unusable AS qty, l.in_scope AND w.kind NOT IN (''consolidation'',''transit'') AS anywhere'),
  ('FROM public.item_locations l
      LEFT JOIN public.item_stock_types t ON t.tenant_id = l.tenant_id AND t.item_id = l.item_id AND t.warehouse_id = l.warehouse_id
     WHERE l.tenant_id = _tenant AND l.item_id','FROM qerp_module_internal.stock_positions(_tenant, false) l JOIN public.warehouses w ON w.tenant_id = _tenant AND w.id = l.warehouse_id
     WHERE l.item_id'),
  ('FROM free f WHERE f.item_id = r.item_id)','FROM free f WHERE f.item_id = r.item_id AND f.anywhere)')) v(old,new);
SET LOCAL check_function_bodies = on;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Un seul seuil : la règle de réapprovisionnement active. La fiche article la reprend ; sans règle, la fiche garde le sien (S-10).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.follow_replenishment_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _point numeric; _safety numeric;
BEGIN
  IF TG_TABLE_NAME='items' THEN
    SELECT sum(r.reorder_point),sum(r.safety_stock) INTO _point,_safety FROM public.item_replenishment_rules r WHERE r.tenant_id=NEW.tenant_id AND r.item_id=NEW.id AND r.active;
    IF _point IS NOT NULL THEN NEW.reorder_level := _point; NEW.safety_stock := _safety; END IF;
    RETURN NEW;
  END IF;
  -- Réécrire la fiche suffit : le déclencheur ci-dessus y pose le seuil de la règle.
  IF TG_OP<>'INSERT' THEN UPDATE public.items i SET reorder_level=i.reorder_level WHERE i.id=OLD.item_id; END IF;
  IF TG_OP<>'DELETE' THEN UPDATE public.items i SET reorder_level=i.reorder_level WHERE i.id=NEW.item_id; END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.follow_replenishment_rule() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_follow_replenishment_rule AFTER INSERT OR UPDATE OR DELETE ON public.item_replenishment_rules FOR EACH ROW EXECUTE FUNCTION public.follow_replenishment_rule();
CREATE TRIGGER trg_item_threshold_from_rule BEFORE UPDATE OF reorder_level, safety_stock ON public.items FOR EACH ROW EXECUTE FUNCTION public.follow_replenishment_rule();
UPDATE public.items i SET reorder_level=i.reorder_level WHERE EXISTS (SELECT 1 FROM public.item_replenishment_rules r WHERE r.item_id=i.id AND r.active);
SET CONSTRAINTS ALL IMMEDIATE;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Stocks bas, indicateurs et articles lents : les écrans lisent la même règle (S-11, S-24, S-25).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW public.low_stock_alerts_view WITH (security_invoker=on) AS
 SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.unit,i.quantity_on_hand,l.threshold,l.threshold-l.free_quantity AS gap,coalesce(i.safety_stock,0::numeric) AS safety_stock,
   coalesce(i.safety_stock,0::numeric)>0::numeric AND l.free_quantity<=i.safety_stock AS below_safety,l.free_quantity,l.critical
 FROM public.items i JOIN public.stock_levels() l ON l.tenant_id=i.tenant_id AND l.item_id=i.id WHERE l.low;
CREATE OR REPLACE VIEW public.inventory_kpis_view WITH (security_invoker=on) AS
 SELECT i.tenant_id,count(*) FILTER (WHERE i.status='active') AS active_items,count(*) FILTER (WHERE l.low) AS low_stock_items,
   count(*) FILTER (WHERE i.status='active' AND coalesce(l.free_quantity,i.quantity_on_hand)<=0::numeric) AS out_of_stock_items,
   round(coalesce(sum(coalesce(i.stock_value,i.quantity_on_hand*i.average_cost)),0::numeric),2) AS total_stock_value
 FROM public.items i LEFT JOIN public.stock_levels() l ON l.tenant_id=i.tenant_id AND l.item_id=i.id WHERE i.item_type='stock' GROUP BY i.tenant_id;
-- Un transfert déplace l'article, il ne le consomme pas.
CREATE OR REPLACE VIEW public.inventory_slow_moving_view WITH (security_invoker=on) AS
 SELECT i.tenant_id,i.id AS item_id,i.code,i.name,i.category,i.quantity_on_hand,coalesce(i.average_cost,i.unit_cost,0::numeric) AS unit_cost,
   coalesce(i.stock_value,i.quantity_on_hand*coalesce(i.average_cost,i.unit_cost,0::numeric)) AS stock_value,history.last_outbound_date,
   CASE WHEN history.last_outbound_date IS NULL THEN 'Dormant' WHEN history.last_outbound_date<CURRENT_DATE-180 THEN 'Mort'
     WHEN history.last_outbound_date<CURRENT_DATE-90 THEN 'Lent' ELSE 'Actif' END AS movement_class
 FROM public.items i CROSS JOIN LATERAL (SELECT max(m.movement_date) AS last_outbound_date FROM public.stock_movements m
   WHERE m.item_id=i.id AND m.tenant_id=i.tenant_id AND m.quantity<0::numeric
     AND m.movement_type<>ALL(ARRAY['transfer_in','transfer_out','transfer','opening','adjust_in','adjust_out'])) history
 WHERE i.item_type='stock' AND i.quantity_on_hand>0::numeric;
-- Deux classements ABC que plus rien ne lisait, et qui se contredisaient (S-13). La classe vient du calcul par dépôt.
DROP VIEW public.inventory_abc_view, public.abc_analysis_view;
CREATE FUNCTION public.item_abc_classes(_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE t uuid := public.get_user_tenant_id(auth.uid()); _policy public.inventory_cycle_policies;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory');
  IF NOT public.can_access_alert_module('Inventory') THEN RAISE EXCEPTION 'Accès Stocks requis' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.items i WHERE i.tenant_id=t AND i.id=_item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT * INTO _policy FROM public.inventory_cycle_policies p WHERE p.tenant_id=t;
  IF NOT FOUND THEN RETURN jsonb_build_object('configured',false,'classes','[]'::jsonb); END IF;
  RETURN jsonb_build_object('configured',true,'classes',(SELECT coalesce(jsonb_agg(jsonb_build_object('warehouse',w.code,'class',r.cycle_class) ORDER BY w.code),'[]')
    FROM public.item_locations l JOIN public.warehouses w ON w.tenant_id=t AND w.id=l.warehouse_id AND w.status='active'
    CROSS JOIN LATERAL (SELECT x.cycle_class FROM public.inventory_cycle_ranked_items(t,w.id,_policy) x WHERE x.item_id=_item) r WHERE l.tenant_id=t AND l.item_id=_item));
END $$;
REVOKE ALL ON FUNCTION public.item_abc_classes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_abc_classes(uuid) TO authenticated;

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Contrôle lit les campagnes d'inventaire (S-14) ; l'ancien comptage, sans second contrôleur, est fermé (S-15).
-- ───────────────────────────────────────────────────────────────────────────────
-- Les écarts restent cachés tant que la campagne n'est pas validée : le comptage est à l'aveugle.
CREATE FUNCTION public.inventory_campaign_results() RETURNS TABLE(count_id uuid, tenant_id uuid, count_number text, count_date date, status text, warehouse_id uuid,
  items_checked bigint, items_matched bigint, items_variance bigint, total_value_diff numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$ /* company_module_guard : contrôle du module dans le corps */
#variable_conflict use_column
DECLARE t uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF t IS NULL OR NOT public.company_module_active('Inventory') OR NOT public.can_access_alert_module('Inventory') THEN RETURN; END IF;
  RETURN QUERY SELECT c.id,c.tenant_id,coalesce(c.reference,left(c.id::text,8)),coalesce(c.validated_at,c.opened_at)::date,c.state,c.warehouse_id,
    count(l.item_id) FILTER (WHERE l.counted IS NOT NULL),
    CASE WHEN c.state='validated' THEN count(l.item_id) FILTER (WHERE l.counted=l.expected) END,CASE WHEN c.state='validated' THEN count(l.item_id) FILTER (WHERE l.counted<>l.expected) END,
    CASE WHEN c.state='validated' THEN round(coalesce(sum((l.counted-l.expected)*coalesce(l.opening_unit_cost,0)),0),2) END
  FROM public.inventory_campaigns c LEFT JOIN public.inventory_campaign_lines l ON l.tenant_id=c.tenant_id AND l.campaign_id=c.id
  WHERE c.tenant_id=t AND c.state<>'cancelled' GROUP BY c.id;
END $$;
REVOKE ALL ON FUNCTION public.inventory_campaign_results() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_campaign_results() TO authenticated;
CREATE OR REPLACE VIEW public.inventory_variance_view WITH (security_invoker=on) AS
 SELECT c.id AS count_id,c.tenant_id,c.count_number,c.count_date,c.status,w.code AS warehouse_code,w.name AS warehouse_name,count(l.id) AS items_checked,
   count(*) FILTER (WHERE coalesce(l.variance,0::numeric)=0::numeric) AS items_matched,count(*) FILTER (WHERE coalesce(l.variance,0::numeric)<>0::numeric) AS items_variance,
   coalesce(sum(l.variance_value),0::numeric) AS total_value_diff,c.warehouse_id
 FROM public.inventory_counts c LEFT JOIN public.warehouses w ON w.id=c.warehouse_id LEFT JOIN public.inventory_count_lines l ON l.count_id=c.id
 WHERE c.status='posted' GROUP BY c.id,w.code,w.name
 UNION ALL
 SELECT r.count_id,r.tenant_id,r.count_number,r.count_date,r.status,w.code,w.name,r.items_checked,r.items_matched,r.items_variance,r.total_value_diff,r.warehouse_id
 FROM public.inventory_campaign_results() r LEFT JOIN public.warehouses w ON w.id=r.warehouse_id;
REVOKE ALL ON FUNCTION public.post_inventory_count(uuid) FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.inventory_counts, public.inventory_count_lines FROM anon, authenticated;

-- ───────────────────────────────────────────────────────────────────────────────
-- 6. Alertes dans la cloche. L'ancienne fonction écrivait dans des colonnes qui n'existent pas et cachait l'erreur (S-04).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()'::regprocedure,$old$  IF coalesce(_settings.low_stock_alerts_enabled,true) AND EXISTS(SELECT 1 FROM public.items i WHERE i.id=NEW.item_id
    AND i.quantity_on_hand<=coalesce(nullif(i.safety_stock,0),i.reorder_level,0)
    AND coalesce(nullif(i.safety_stock,0),i.reorder_level,0)>0) THEN
    PERFORM public.notify_inventory(NEW.tenant_id,'warning','Stock bas — '||_item.code,
      'Article '||_item.name||' sous le seuil de réapprovisionnement.',NEW.item_id::text);
  END IF;
$old$,'');
SELECT qerp_module_internal.patch_function('qerp_module_internal.transfer_stock(uuid,uuid,uuid,numeric,text)'::regprocedure,
  $old$  PERFORM public.notify_inventory(_tenant,'info','Transfert stock',_qty||' unités déplacées',_item_id::text);
$old$,'');
SELECT qerp_module_internal.patch_function('qerp_module_internal.post_inventory_count(uuid)'::regprocedure,
  $old$  PERFORM public.notify_inventory(_tenant,'success','Inventaire validé',_c.count_number,_count_id::text);
$old$,'');
DROP FUNCTION public.notify_inventory(uuid,text,text,text,text);

-- Une alerte par pièce critique ; les autres articles tiennent dans une seule alerte par semaine.
CREATE FUNCTION qerp_module_internal.stock_alerts(_tenant uuid)
RETURNS TABLE(source_key text, alert_type text, severity text, title text, message text, link text, params jsonb)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH rule AS (SELECT coalesce(s.low_stock_alerts_enabled,true) AS low,coalesce(s.critical_part_alerts_enabled,true) AS critical FROM (SELECT 1) k LEFT JOIN public.inventory_settings s ON s.tenant_id=_tenant),
  levels AS MATERIALIZED (SELECT l.*,i.code,i.name,i.unit FROM qerp_module_internal.stock_levels(_tenant) l JOIN public.items i ON i.id=l.item_id WHERE l.low OR l.critical)
  SELECT 'stock-critical:'||item_id,'stock_critical_part',CASE WHEN free_quantity<=0 THEN 'critical' ELSE 'warning' END,'Pièce critique à commander : '||code,
    name||' : '||trim_scale(free_quantity)||' '||coalesce(unit,'')||' disponible, seuil '||trim_scale(threshold)||'.','/inventory/control?item='||item_id,
    jsonb_build_object('code',code,'name',name,'free',trim_scale(free_quantity)::text,'threshold',trim_scale(threshold)::text,'unit',coalesce(unit,''))
  FROM levels l,rule WHERE rule.critical AND l.critical AND l.low
  UNION ALL
  SELECT 'stock-critical-threshold:'||item_id,'stock_critical_no_threshold','warning','Pièce critique sans seuil : '||code,
    name||' : aucun seuil ne déclenche sa commande. Créez sa règle de réapprovisionnement.','/inventory/master-data?tab=replenishment',jsonb_build_object('code',code,'name',name)
  FROM levels l,rule WHERE rule.critical AND l.critical AND threshold=0 AND NOT l.low
  UNION ALL
  SELECT 'stock-low:'||to_char(CURRENT_DATE,'IYYY"-S"IW'),'stock_low','warning','Articles sous leur seuil : '||count(*),
    'Premiers articles : '||string_agg(code,', ' ORDER BY code) FILTER (WHERE rank<=5)||'.','/inventory/control',
    jsonb_build_object('count',count(*)::text,'codes',string_agg(code,', ' ORDER BY code) FILTER (WHERE rank<=5))
  FROM (SELECT l.code,row_number() OVER (ORDER BY l.code) AS rank FROM levels l,rule WHERE rule.low AND l.low AND NOT (l.critical AND rule.critical)) k HAVING count(*)>0
$$;
CREATE FUNCTION qerp_jobs.inventory_alert_tick() RETURNS TABLE(tenant_id uuid, opened integer, closed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE company uuid; added integer; ended integer;
BEGIN
  UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=now(),resolved_by='system' WHERE a.module='Inventory' AND a.source_key LIKE 'stock-%' AND NOT a.is_resolved
    AND NOT EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=a.tenant_id AND m.module_name='Inventory' AND m.status='active');
  FOR company IN SELECT m.tenant_id FROM public.tenant_modules m WHERE m.module_name='Inventory' AND m.status='active' ORDER BY 1 LOOP
    INSERT INTO public.erp_alerts(tenant_id,module,alert_type,severity,title,message,action_required,source_key,link,params)
    SELECT company,'Inventory',w.alert_type,w.severity,w.title,w.message,true,w.source_key,w.link,w.params FROM qerp_module_internal.stock_alerts(company) w
    ON CONFLICT (tenant_id,source_key) WHERE source_key IS NOT NULL DO UPDATE SET is_resolved=false,resolved_at=NULL,resolved_by=NULL,read_at=NULL,created_at=now(),
      severity=excluded.severity,title=excluded.title,message=excluded.message,params=excluded.params
      WHERE erp_alerts.is_resolved AND erp_alerts.resolved_by='system';
    GET DIAGNOSTICS added=ROW_COUNT;
    -- Cause disparue : l'alerte se ferme ; fermée par une personne, elle pourra revenir au prochain manque.
    UPDATE public.erp_alerts a SET is_resolved=true,resolved_at=coalesce(a.resolved_at,now()),resolved_by='system'
     WHERE a.tenant_id=company AND a.module='Inventory' AND a.source_key LIKE 'stock-%' AND (NOT a.is_resolved OR a.resolved_by IS DISTINCT FROM 'system')
       AND NOT EXISTS (SELECT 1 FROM qerp_module_internal.stock_alerts(company) w WHERE w.source_key=a.source_key);
    GET DIAGNOSTICS ended=ROW_COUNT;
    RETURN QUERY SELECT company,added,ended;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_alerts(uuid), qerp_jobs.inventory_alert_tick() FROM PUBLIC, anon, authenticated, service_role;
DO $do$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='qerp_api') THEN GRANT EXECUTE ON FUNCTION qerp_jobs.inventory_alert_tick() TO qerp_api; END IF;
END $do$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 7. Pièces critiques de la Maintenance : le statut suit le stock libre (S-09, M17).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.eam_read_critical_parts(uuid,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''on_hand'',i.quantity_on_hand,','''on_hand'',i.quantity_on_hand,''available'',coalesce(v.free_quantity,i.quantity_on_hand),'),
  ('CASE WHEN i.quantity_on_hand<=0 THEN','CASE WHEN coalesce(v.free_quantity,i.quantity_on_hand)<=0 THEN'),
  ('WHEN i.quantity_on_hand<=greatest(','WHEN coalesce(v.free_quantity,i.quantity_on_hand)<=greatest('),
  ('LEFT JOIN used u ON u.item_id=i.id','LEFT JOIN used u ON u.item_id=i.id LEFT JOIN qerp_module_internal.stock_levels(_tenant) v ON v.item_id=i.id')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 8. Une unité inscrite au registre des équipements ne sort pas du stock comme un article ordinaire (S-16). Réglage de la société.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.guard_registered_units() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _registered numeric; _codes text; _stock numeric;
BEGIN
  IF current_setting('qerp.equipment_move',true)='on' OR EXISTS (SELECT 1 FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id AND s.equipment_stock_control='off') THEN RETURN NULL; END IF;
  -- Le parc de garde a déjà son propre contrôle.
  PERFORM 1 FROM public.warehouses w WHERE w.tenant_id=NEW.tenant_id AND w.id=NEW.warehouse_id AND w.purpose='stock';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT sum(e.base_quantity),string_agg(e.code,', ' ORDER BY e.code) INTO _registered,_codes FROM public.inventory_equipment e
   WHERE e.tenant_id=NEW.tenant_id AND e.warehouse_id=NEW.warehouse_id AND e.item_id=NEW.item_id AND e.origin='stock'
     AND NOT EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=e.tenant_id AND o.equipment_id=e.id AND o.technical_status='decommissioned');
  IF _registered IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(sum(l.quantity_on_hand),0) INTO _stock FROM public.item_locations l WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id AND l.warehouse_id=NEW.warehouse_id;
  IF _stock<_registered THEN
    RAISE EXCEPTION 'Ce dépôt garde % unité(s) inscrite(s) comme équipement (%) et il n''en resterait que %. Remettez, déplacez ou déclassez l''équipement d''abord',
      trim_scale(_registered),_codes,trim_scale(greatest(_stock,0)) USING ERRCODE='QG015';
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.guard_registered_units() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_zy_registered_units AFTER INSERT ON public.stock_movements FOR EACH ROW WHEN (NEW.quantity<0 AND NEW.warehouse_id IS NOT NULL AND NEW.status='posted')
  EXECUTE FUNCTION public.guard_registered_units();
CREATE TRIGGER trg_zy_registered_units AFTER INSERT ON public.inventory_equipment FOR EACH ROW WHEN (NEW.origin='stock') EXECUTE FUNCTION public.guard_registered_units();
SELECT qerp_module_internal.patch_function('public.inventory_equipment(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('  unit.updated_at:=event_time;
','  unit.updated_at:=event_time;
  -- Ici, l''équipement et son unité bougent ensemble.
  IF _action<>''save'' THEN PERFORM set_config(''qerp.equipment_move'',''on'',true); END IF;
'),
  ('  reply:=jsonb_build_object(''tenant_id'',tenant_scope,''equipment'',qerp_module_internal.equipment_record(unit),','  PERFORM set_config(''qerp.equipment_move'','''',true);
  reply:=jsonb_build_object(''tenant_id'',tenant_scope,''equipment'',qerp_module_internal.equipment_record(unit),'),
  -- Un équipement déclassé en Maintenance ne se remet plus à personne (S-17).
  ('    IF _action IN (''handover'',''reassign'') THEN
','    IF _action IN (''handover'',''reassign'') THEN
      IF EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=tenant_scope AND o.equipment_id=unit.id AND o.technical_status=''decommissioned'') THEN
        RAISE EXCEPTION ''L''''équipement % est déclassé : il ne peut plus être remis'',unit.code USING ERRCODE=''55000'';
      END IF;
')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 9. Un ajustement ne se date pas dans le futur, sauf réglage (S-21).
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[])'::regprocedure,
  '  IF _reason_id IS NOT NULL THEN
','  IF _date>CURRENT_DATE AND NOT coalesce(_s.future_adjustments,false) THEN
    RAISE EXCEPTION ''Un ajustement ne peut pas être daté dans le futur (Paramètres des stocks)'' USING ERRCODE=''QG015''; END IF;
  IF _reason_id IS NOT NULL THEN
');
