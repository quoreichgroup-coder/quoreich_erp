-- V383 : Production, conversion du programme directeur en ordres de fabrication (VS-06, audit 49 §7).
--
-- Décisions du propriétaire du 21/12/2026 : conversion un par un (CO40) et groupée (CO41, l'écran appelle
-- l'action besoin par besoin) ; quantité brute ; plusieurs ordres par besoin, jamais plus que sa quantité ;
-- seul le dernier besoin publié d'une clé article × site × date est convertible, et les ordres issus d'une
-- version antérieure de cette clé comptent sur sa quantité. Un ordre annulé rend sa quantité.
-- La création elle-même reste l'action `create` de V381 (version, lots, dépôts, coût prévu) ; V383 ne fait
-- que choisir le besoin, borner la quantité et rattacher l'ordre.

-- 1. Rattachement de l'ordre à son besoin.
ALTER TABLE public.production_demand_plans ADD CONSTRAINT production_demand_plans_tenant_id_id_key UNIQUE (tenant_id,id);
ALTER TABLE public.production_orders ADD COLUMN demand_plan_id uuid;
ALTER TABLE public.production_orders ADD CONSTRAINT production_orders_demand_plan_fkey
 FOREIGN KEY (tenant_id,demand_plan_id) REFERENCES public.production_demand_plans(tenant_id,id);
CREATE INDEX production_orders_demand_plan ON public.production_orders(tenant_id,demand_plan_id) WHERE demand_plan_id IS NOT NULL;

-- 2. Dernier besoin par clé, avec ce qui est déjà converti (tous les besoins de la clé).
CREATE FUNCTION qerp_module_internal.pp_demand_rows(_tenant uuid,_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 WITH latest AS (
  SELECT DISTINCT ON (p.site_code,p.item_code,p.need_date) p.*
  FROM public.production_demand_plans p WHERE p.tenant_id=_tenant
  ORDER BY p.site_code,p.item_code,p.need_date,p.version DESC
 ), rows AS (
  SELECT l.*,
   (SELECT coalesce(sum(o.quantity),0) FROM public.production_orders o JOIN public.production_demand_plans k
     ON k.tenant_id=_tenant AND k.id=o.demand_plan_id
    WHERE o.tenant_id=_tenant AND o.status<>'cancelled' AND k.site_code=l.site_code AND k.item_code=l.item_code
     AND k.need_date=l.need_date) AS converted,
   (SELECT fl.site_id FROM public.production_forecast_lines fl WHERE fl.forecast_id=l.forecast_id AND fl.site_code=l.site_code
     AND fl.item_code=l.item_code AND fl.need_date=l.need_date ORDER BY fl.position LIMIT 1) AS site_id,
   (SELECT fl.item_id FROM public.production_forecast_lines fl WHERE fl.forecast_id=l.forecast_id AND fl.site_code=l.site_code
     AND fl.item_code=l.item_code AND fl.need_date=l.need_date ORDER BY fl.position LIMIT 1) AS item_id,
   (SELECT CASE WHEN count(DISTINCT fl.unit_id)=1 THEN min(fl.unit_id::text)::uuid END FROM public.production_forecast_lines fl
     WHERE fl.forecast_id=l.forecast_id AND fl.site_code=l.site_code AND fl.item_code=l.item_code AND fl.need_date=l.need_date) AS unit_id
  FROM latest l WHERE _id IS NULL OR l.id=_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'version',r.version,'forecast_id',r.forecast_id,'site_code',r.site_code,
   'item_code',r.item_code,'item_name',i.name,'site_name',s.name,'unit_id',r.unit_id,'unit_name',u.name,'need_date',r.need_date,
   'demand_quantity',r.demand_quantity,'converted_quantity',r.converted,'remaining_quantity',greatest(r.demand_quantity-r.converted,0),
   'site_id',r.site_id,'item_id',r.item_id,
   'orders',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'number',o.number,'status',o.status,'quantity',o.quantity)
      ORDER BY o.number)
     FROM public.production_orders o JOIN public.production_demand_plans k ON k.tenant_id=_tenant AND k.id=o.demand_plan_id
     WHERE o.tenant_id=_tenant AND k.site_code=r.site_code AND k.item_code=r.item_code AND k.need_date=r.need_date),'[]'::jsonb),
   'versions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'code',v.code,'name',v.name,'lot_min',v.lot_min,'lot_max',v.lot_max)
      ORDER BY v.code)
     FROM public.production_versions v JOIN public.production_boms b ON b.tenant_id=_tenant AND b.id=v.bom_id
     WHERE v.tenant_id=_tenant AND v.state='approved' AND v.active AND b.item_id=r.item_id AND b.site_id=r.site_id
      AND b.unit_id=r.unit_id AND v.valid_from<=r.need_date AND (v.valid_until IS NULL OR r.need_date<v.valid_until)),'[]'::jsonb))
  ORDER BY r.need_date,r.site_code,r.item_code),'[]'::jsonb)
 FROM rows r
 LEFT JOIN public.items i ON i.tenant_id=_tenant AND i.id=r.item_id
 LEFT JOIN public.core_sites s ON s.tenant_id=_tenant AND s.id=r.site_id
 LEFT JOIN public.inventory_units u ON u.tenant_id=_tenant AND u.id=r.unit_id
$fn$;

-- 3. Point d'entrée : besoins et conversion, puis la chaîne V382 inchangée.
ALTER FUNCTION public.production_order(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_order(text,jsonb) RENAME TO pp_order_before_conversion_v383;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_order_before_conversion_v383(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_order(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 req uuid; payload jsonb; prior public.production_order_requests; plan public.production_demand_plans; demand jsonb;
 v public.production_versions; b public.production_boms; qty numeric; remaining numeric; created jsonb; result jsonb;
BEGIN
 IF _action IS NULL OR _action NOT IN ('demands','convert') THEN
  RETURN qerp_module_internal.pp_order_before_conversion_v383(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');

 IF _action='demands' THEN
  IF _data-ARRAY['expected_tenant','open_only']<>'{}'::jsonb
     OR (_data ? 'open_only' AND jsonb_typeof(_data->'open_only') IS DISTINCT FROM 'boolean') THEN
   RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF NOT (coalesce(public.has_permission(actor,'production.read'),false) OR coalesce(public.has_permission(actor,'production.manage'),false)
    OR coalesce(public.has_permission(actor,'production.order'),false)) THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'can_convert',coalesce(public.has_permission(actor,'production.order'),false),
   'rows',coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(qerp_module_internal.pp_demand_rows(t)) x
     WHERE NOT coalesce((_data->>'open_only')::boolean,false) OR (x->>'remaining_quantity')::numeric>0),'[]'::jsonb));
 END IF;

 -- convert
 IF _data-ARRAY['expected_tenant','request_id','demand_plan_id','version_id','quantity','start_date','due_date',
     'issue_warehouse_id','receipt_warehouse_id']<>'{}'::jsonb OR _data->>'request_id' IS NULL OR _data->>'demand_plan_id' IS NULL
     OR _data->>'version_id' IS NULL THEN
  RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,'production.order') IS NOT TRUE THEN RAISE EXCEPTION 'Droit production.order requis' USING ERRCODE='42501'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 SELECT x.* INTO prior FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;

 SELECT x.* INTO plan FROM public.production_demand_plans x WHERE x.tenant_id=t AND x.id=(_data->>'demand_plan_id')::uuid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Besoin inaccessible' USING ERRCODE='42501'; END IF;
 IF EXISTS (SELECT FROM public.production_demand_plans x WHERE x.tenant_id=t AND x.site_code=plan.site_code AND x.item_code=plan.item_code
     AND x.need_date=plan.need_date AND x.version>plan.version) THEN
  RAISE EXCEPTION 'Un besoin plus récent a été publié pour cet article, ce site et cette date : convertissez le dernier' USING ERRCODE='55000'; END IF;
 demand:=qerp_module_internal.pp_demand_rows(t,plan.id)->0;
 IF demand->>'item_id' IS NULL OR demand->>'unit_id' IS NULL THEN
  RAISE EXCEPTION 'Besoin sans article ou à plusieurs unités : il ne peut pas être converti' USING ERRCODE='55000'; END IF;
 qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
 remaining:=(demand->>'remaining_quantity')::numeric;
 IF qty>remaining THEN
  RAISE EXCEPTION 'Quantité supérieure au reste à convertir du besoin (%)',remaining USING ERRCODE='22023'; END IF;
 SELECT x.* INTO v FROM public.production_versions x WHERE x.tenant_id=t AND x.id=(_data->>'version_id')::uuid;
 IF NOT FOUND THEN RAISE EXCEPTION 'Version inaccessible' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO STRICT b FROM public.production_boms x WHERE x.tenant_id=t AND x.id=v.bom_id;
 IF b.item_id IS DISTINCT FROM (demand->>'item_id')::uuid OR b.site_id IS DISTINCT FROM (demand->>'site_id')::uuid THEN
  RAISE EXCEPTION 'La version ne fabrique pas l''article du besoin sur son site' USING ERRCODE='22023'; END IF;
 IF b.unit_id IS DISTINCT FROM (demand->>'unit_id')::uuid THEN
  RAISE EXCEPTION 'L''unité de la version diffère de celle du besoin' USING ERRCODE='22023'; END IF;

 -- La création garde ses propres contrôles et sa clé de requête, dérivée de celle de la conversion.
 created:=qerp_module_internal.pp_order_before_conversion_v383('create',
  jsonb_build_object('expected_tenant',t,'request_id',md5(req::text||':convert')::uuid)
  ||(_data-ARRAY['expected_tenant','request_id','demand_plan_id']));
 UPDATE public.production_orders x SET demand_plan_id=plan.id WHERE x.tenant_id=t AND x.id=(created->>'id')::uuid;
 PERFORM qerp_module_internal.pp_order_log(t,(created->>'id')::uuid,'convert',
  jsonb_build_object('demand_plan_id',plan.id,'demand_version',plan.version,'quantity',qty,'remaining_before',remaining));
 result:=qerp_module_internal.pp_order_document(t,(created->>'id')::uuid);
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_order(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_order(text,jsonb) TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
SELECT public.install_tenant_isolation_triggers();
