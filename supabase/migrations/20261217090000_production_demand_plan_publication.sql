-- Save one server-validated demand bucket as an immutable, numbered plan version.
CREATE TABLE public.production_demand_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 version integer NOT NULL CHECK(version>0), forecast_id uuid NOT NULL REFERENCES public.production_forecasts(id),
 site_code text NOT NULL, item_code text NOT NULL, need_date date NOT NULL,
 forecast_quantity numeric NOT NULL, sales_quantity numeric NOT NULL, demand_quantity numeric NOT NULL,
 simulation jsonb NOT NULL, created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(tenant_id,version), UNIQUE(tenant_id,forecast_id,site_code,item_code,need_date)
);
ALTER TABLE public.production_demand_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_demand_plans FROM PUBLIC,anon,authenticated,service_role;

ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_publication;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_publication(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); prior jsonb; payload jsonb;
BEGIN
 IF _action<>'publish_bucket' OR _action IS NULL THEN RETURN qerp_module_internal.pp_forecast_before_publication(_action,_data); END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory'); PERFORM public.require_company_module('Sales');
 IF public.has_permission(actor,'production.manage') IS NOT TRUE OR public.can_access_alert_module('Sales') IS NOT TRUE
 THEN RAISE EXCEPTION 'Gestion Production et accès Ventes requis' USING ERRCODE='42501'; END IF;
 IF _data-ARRAY['expected_tenant','id','site','product','date','lines']<>'{}'::jsonb
 THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 payload:=_data-'expected_tenant';
 PERFORM pg_advisory_xact_lock(hashtextextended('pp-plan:'||t::text||':'||(_data->>'id'),0));
 SELECT to_jsonb(p) INTO prior FROM public.production_demand_plans p
 WHERE p.tenant_id=t AND p.forecast_id=(_data->>'id')::uuid AND p.site_code=_data->>'site'
  AND p.item_code=_data->>'product' AND p.need_date=(_data->>'date')::date;
 IF prior IS NOT NULL THEN
  IF prior->'simulation'<>payload THEN RAISE EXCEPTION 'Ce besoin est déjà publié. Créez une nouvelle version de prévision.' USING ERRCODE='55000'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'version',prior->'version','created_at',prior->'created_at','demand',prior->'demand_quantity');
 END IF;
 prior:=qerp_module_internal.pp_forecast_before_publication('simulate_sales',_data);
 INSERT INTO public.production_demand_plans(tenant_id,version,forecast_id,site_code,item_code,need_date,forecast_quantity,sales_quantity,demand_quantity,simulation,created_by)
 SELECT t,coalesce(max(p.version),0)+1,(_data->>'id')::uuid,_data->>'site',_data->>'product',(_data->>'date')::date,
   (prior->>'forecast')::numeric,(prior->>'sales')::numeric,(prior->>'demand')::numeric,payload,actor
 FROM public.production_demand_plans p WHERE p.tenant_id=t
 RETURNING jsonb_build_object('tenant_id',tenant_id,'version',version,'created_at',created_at,'demand',demand_quantity) INTO prior;
 RETURN prior;
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
