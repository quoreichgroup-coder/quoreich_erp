ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_mps_trace_detail_v307;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_mps_trace_detail_v307(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); f uuid; ids uuid[]; digest bytea;
 v_qty numeric; v_item uuid; v_unit uuid; expected_count integer; published_count integer; release_id uuid; release_version integer;
 result jsonb; prior jsonb; payload jsonb; v_simulation jsonb;
BEGIN
 IF _action NOT IN ('publish_mps','list_mps','read_mps','publish_bucket','simulate_forecast','simulate_sales') OR _action IS NULL THEN
  RETURN qerp_module_internal.pp_forecast_without_sales_v305(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Tenant inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Production access required' USING ERRCODE='42501';
 END IF;
 IF _action='simulate_forecast' THEN
  IF _data-ARRAY['expected_tenant','id','site','product','date']<>'{}'::jsonb THEN RAISE EXCEPTION 'Unknown parameter' USING ERRCODE='22023'; END IF;
  SELECT sum(l.quantity),l.item_id,l.unit_id INTO v_qty,v_item,v_unit
  FROM public.production_forecasts f JOIN public.production_forecast_lines l ON l.forecast_id=f.id
  WHERE f.tenant_id=t AND f.id=(_data->>'id')::uuid AND l.site_code=_data->>'site' AND l.item_code=_data->>'product' AND l.need_date=(_data->>'date')::date
  GROUP BY l.item_id,l.unit_id;
  IF v_qty IS NULL THEN RAISE EXCEPTION 'Forecast bucket inaccessible' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.items i WHERE i.tenant_id=t AND i.id=v_item AND i.unit_id=v_unit) THEN
   RAISE EXCEPTION 'Product unit changed' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object('tenant_id',t,'forecast',v_qty::text,'sales','0','consumed','0','residual',v_qty::text,'demand',v_qty::text,'rows','[]'::jsonb);
 END IF;
 IF _action='simulate_sales' AND jsonb_typeof(_data->'lines')='array' AND jsonb_array_length(_data->'lines')=0 THEN
  RETURN public.production_forecast('simulate_forecast',_data-'lines');
 END IF;
 IF _action='simulate_sales' THEN
  RETURN qerp_module_internal.pp_forecast_before_mps_forecast_only_v304(_action,_data);
 END IF;
 IF _action='publish_bucket' THEN
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines')<>0 THEN
   RETURN qerp_module_internal.pp_forecast_without_sales_v305(_action,_data);
  END IF;
  IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN
   RAISE EXCEPTION 'Production management required' USING ERRCODE='42501';
  END IF;
  IF _data-ARRAY['expected_tenant','id','site','product','date','lines']<>'{}'::jsonb THEN
   RAISE EXCEPTION 'Unknown parameter' USING ERRCODE='22023';
  END IF;
  f:=(_data->>'id')::uuid; payload:=_data-'expected_tenant';
  PERFORM pg_advisory_xact_lock(hashtextextended('pp-plan-version:'||t::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('pp-plan:'||t::text||':'||f::text,0));
  SELECT to_jsonb(p) INTO prior FROM public.production_demand_plans p
   WHERE p.tenant_id=t AND p.forecast_id=f AND p.site_code=_data->>'site' AND p.item_code=_data->>'product' AND p.need_date=(_data->>'date')::date;
  IF prior IS NOT NULL THEN
   IF prior->'simulation'<>payload THEN RAISE EXCEPTION 'Bucket already published; save a new forecast version' USING ERRCODE='55000'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'version',prior->'version','created_at',prior->'created_at','demand',prior->'demand_quantity');
  END IF;
  v_simulation:=public.production_forecast('simulate_forecast',_data-'lines');
  INSERT INTO public.production_demand_plans(tenant_id,version,forecast_id,site_code,item_code,need_date,forecast_quantity,sales_quantity,demand_quantity,simulation,created_by)
  SELECT t,coalesce(max(p.version),0)+1,f,_data->>'site',_data->>'product',(_data->>'date')::date,
   (v_simulation->>'forecast')::numeric,(v_simulation->>'sales')::numeric,(v_simulation->>'demand')::numeric,payload,actor
  FROM public.production_demand_plans p WHERE p.tenant_id=t
  RETURNING jsonb_build_object('tenant_id',tenant_id,'version',version,'created_at',created_at,'demand',demand_quantity) INTO prior;
  RETURN prior;
 END IF;
 IF _action='publish_mps' THEN
  IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Production management required' USING ERRCODE='42501'; END IF;
  IF _data-ARRAY['expected_tenant','forecast_id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Unknown parameter' USING ERRCODE='22023'; END IF;
  f:=(_data->>'forecast_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.production_forecasts x WHERE x.tenant_id=t AND x.id=f) THEN
   RAISE EXCEPTION 'Forecast inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pp-mps:'||t::text,0));
  SELECT count(*) INTO expected_count FROM (
   SELECT l.site_code,l.item_code,l.need_date FROM public.production_forecast_lines l WHERE l.forecast_id=f
   GROUP BY l.site_code,l.item_code,l.need_date
  ) expected;
  SELECT array_agg(p.id ORDER BY p.id),count(*)::integer INTO ids,published_count
  FROM public.production_demand_plans p WHERE p.tenant_id=t AND p.forecast_id=f
   AND EXISTS(SELECT 1 FROM public.production_forecast_lines l WHERE l.forecast_id=f AND l.site_code=p.site_code AND l.item_code=p.item_code AND l.need_date=p.need_date);
  IF published_count=0 THEN RAISE EXCEPTION 'No published demand buckets' USING ERRCODE='55000'; END IF;
  digest:=sha256(convert_to(to_jsonb(ids)::text,'UTF8'));
  SELECT r.id,r.version INTO release_id,release_version FROM public.production_mps_releases r
   WHERE r.tenant_id=t AND r.forecast_id=f AND r.snapshot_hash=digest;
  IF release_id IS NOT NULL THEN
   RETURN jsonb_build_object('tenant_id',t,'id',release_id,'version',release_version,'expected_bucket_count',expected_count,
    'published_bucket_count',published_count,'complete',published_count=expected_count,'created',false);
  END IF;
  INSERT INTO public.production_mps_releases(tenant_id,version,forecast_id,snapshot_hash,expected_bucket_count,published_bucket_count,created_by)
  SELECT t,coalesce(max(r.version),0)+1,f,digest,expected_count,published_count,actor FROM public.production_mps_releases r WHERE r.tenant_id=t
  RETURNING id,version INTO release_id,release_version;
  INSERT INTO public.production_mps_release_buckets(release_id,demand_plan_id,ordinal)
   SELECT release_id,p.id,row_number() OVER(ORDER BY p.need_date,p.site_code,p.item_code,p.version)::integer
   FROM public.production_demand_plans p WHERE p.id=ANY(ids) AND p.tenant_id=t;
  RETURN jsonb_build_object('tenant_id',t,'id',release_id,'version',release_version,'expected_bucket_count',expected_count,
   'published_bucket_count',published_count,'complete',published_count=expected_count,'created',true);
 ELSIF _action='list_mps' THEN
  IF _data-ARRAY['expected_tenant','after']<>'{}'::jsonb OR (_data ? 'after' AND (_data->>'after') !~ '^[1-9][0-9]{0,8}$') THEN
   RAISE EXCEPTION 'Invalid cursor' USING ERRCODE='22023';
  END IF;
  SELECT jsonb_agg(to_jsonb(x) ORDER BY x.version DESC) INTO result FROM (
   SELECT r.id,r.version,r.forecast_id,f.version AS forecast_version,f.filename AS forecast_filename,r.expected_bucket_count,
    r.published_bucket_count,(r.expected_bucket_count=r.published_bucket_count) AS complete,r.created_at
   FROM public.production_mps_releases r JOIN public.production_forecasts f ON f.id=r.forecast_id AND f.tenant_id=r.tenant_id
   WHERE r.tenant_id=t AND (NOT(_data ? 'after') OR r.version<(_data->>'after')::integer)
   ORDER BY r.version DESC LIMIT 50
  ) x;
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce(result,'[]'::jsonb));
 END IF;
 IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Unknown parameter' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('tenant_id',t,'id',r.id,'version',r.version,'forecast_id',r.forecast_id,
  'forecast_version',f.version,'forecast_filename',f.filename,'expected_bucket_count',r.expected_bucket_count,
  'published_bucket_count',r.published_bucket_count,'complete',(r.expected_bucket_count=r.published_bucket_count),'created_at',r.created_at,
  'buckets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'version',d.version,'site',d.site_code,'product',d.item_code,
    'date',d.need_date,'demand_quantity',d.demand_quantity::text,
    'forecast_source_count',(SELECT count(*)::integer FROM public.production_forecast_lines l WHERE l.forecast_id=d.forecast_id
     AND l.site_code=d.site_code AND l.item_code=d.item_code AND l.need_date=d.need_date),
    'sales_line_count',jsonb_array_length(d.simulation->'lines'),
    'unit',(SELECT l.unit_name FROM public.production_forecast_lines l WHERE l.forecast_id=d.forecast_id AND l.site_code=d.site_code
     AND l.item_code=d.item_code AND l.need_date=d.need_date ORDER BY l.position LIMIT 1)) ORDER BY b.ordinal)
    FROM public.production_mps_release_buckets b JOIN public.production_demand_plans d ON d.id=b.demand_plan_id
    WHERE b.release_id=r.id),'[]'::jsonb)) INTO result
 FROM public.production_mps_releases r JOIN public.production_forecasts f ON f.id=r.forecast_id AND f.tenant_id=r.tenant_id
 WHERE r.tenant_id=t AND r.id=(_data->>'id')::uuid;
 IF result IS NULL THEN RAISE EXCEPTION 'MPS snapshot inaccessible' USING ERRCODE='42501'; END IF;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
