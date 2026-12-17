-- Compare a single dated forecast bucket with explicitly selected open sales lines.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_versions;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_versions(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); forecast uuid;
 bucket record; sources jsonb; selected_lines jsonb; sales numeric; row_count integer;
BEGIN
 IF _action NOT IN ('sales_candidates','simulate_sales') OR _action IS NULL THEN
  RETURN qerp_module_internal.pp_forecast_versions(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 PERFORM public.require_company_module('Sales');
 IF (public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE)
  OR public.can_access_alert_module('Sales') IS NOT TRUE THEN RAISE EXCEPTION 'Accès Production et Ventes requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','id','site','product','date',CASE WHEN _action='sales_candidates' THEN 'after' ELSE 'lines' END]<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 forecast:=(_data->>'id')::uuid;
 SELECT l.item_id,l.unit_id,sum(l.quantity) AS quantity INTO bucket
 FROM public.production_forecasts f JOIN public.production_forecast_lines l ON l.forecast_id=f.id
 WHERE f.tenant_id=t AND f.id=forecast AND l.site_code=_data->>'site' AND l.item_code=_data->>'product' AND l.need_date=(_data->>'date')::date
 GROUP BY l.item_id,l.unit_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Besoin de prévision inaccessible' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.items i WHERE i.tenant_id=t AND i.id=bucket.item_id AND i.unit_id=bucket.unit_id)
 THEN RAISE EXCEPTION 'Unité du produit modifiée' USING ERRCODE='22023'; END IF;
 IF _action='simulate_sales' THEN
  selected_lines:=_data->'lines';
  IF jsonb_typeof(selected_lines) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Sélection invalide' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(selected_lines)=0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(selected_lines) x(l)
    GROUP BY (l->>'id')::uuid HAVING count(*)>1) THEN RAISE EXCEPTION 'Sélection vide ou répétée' USING ERRCODE='22023'; END IF;
 END IF;
 WITH selection AS (SELECT x.l->>'remaining' AS observed,(x.l->>'id')::uuid AS id FROM jsonb_array_elements(selected_lines) x(l)),
 available AS (
  SELECT l.id,h.so_number AS order_number,h.order_date,l.quantity::text AS ordered,l.quantity_delivered::text AS delivered,
   (l.quantity-l.quantity_delivered)::text AS remaining
  FROM public.sales_orders h JOIN public.so_lines l ON l.so_id=h.id
  LEFT JOIN selection s ON s.id=l.id
  WHERE h.tenant_id=t AND h.status IN ('confirmed','partially_delivered') AND l.item_id=bucket.item_id AND l.quantity>l.quantity_delivered
   AND l.quantity<'Infinity'::numeric AND l.quantity_delivered>=0
   AND (_action='sales_candidates' OR (s.id IS NOT NULL AND s.observed=(l.quantity-l.quantity_delivered)::text))
   AND (NOT (_data ? 'after') OR l.id>(_data->>'after')::uuid)
  ORDER BY l.id LIMIT CASE WHEN _action='sales_candidates' THEN 50 END
 )
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]'::jsonb),coalesce(sum(a.remaining::numeric),0),count(*)
 INTO sources,sales,row_count FROM available a;
 IF _action='sales_candidates' THEN RETURN jsonb_build_object('tenant_id',t,'rows',sources); END IF;
 IF row_count<>jsonb_array_length(selected_lines) THEN RAISE EXCEPTION 'Le solde des commandes a changé. Rechargez les lignes.' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('tenant_id',t,'forecast',bucket.quantity::text,'sales',sales::text,
  'consumed',least(bucket.quantity,sales)::text,'residual',greatest(bucket.quantity-sales,0)::text,
  'demand',greatest(bucket.quantity,sales)::text,'rows',sources);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
