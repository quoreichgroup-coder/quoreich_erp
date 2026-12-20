-- Independent forecast versions are snapshots. Saving one does not publish demand.
CREATE TABLE public.production_forecasts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 version integer NOT NULL CHECK (version > 0), filename text NOT NULL, created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL, payload_hash bytea NOT NULL,
 line_count integer NOT NULL CHECK (line_count BETWEEN 1 AND 5000),
 UNIQUE(tenant_id,version), UNIQUE(tenant_id,created_by,request_id)
);
CREATE TABLE public.production_forecast_lines (
 forecast_id uuid NOT NULL REFERENCES public.production_forecasts(id), position integer NOT NULL,
 source_ref text NOT NULL, site_id uuid NOT NULL, site_code text NOT NULL, item_id uuid NOT NULL,
 item_code text NOT NULL, unit_id uuid NOT NULL, unit_name text NOT NULL, need_date date NOT NULL,
 quantity numeric NOT NULL CHECK(quantity>0 AND quantity<1e18 AND scale(quantity)<=9),
 PRIMARY KEY(forecast_id,position)
);
ALTER TABLE public.production_forecasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_forecast_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_forecasts,public.production_forecast_lines FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 f public.production_forecasts; req uuid; digest bytea; n integer; inserted integer; result jsonb;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501';
 END IF;
 IF _action='list' THEN
  IF _data-ARRAY['expected_tenant','before']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.version DESC) FROM
   (SELECT v.id,v.version,v.filename,v.created_at,v.line_count FROM public.production_forecasts v WHERE v.tenant_id=t
    AND (NOT (_data ? 'before') OR v.version<(_data->>'before')::integer) ORDER BY v.version DESC LIMIT 50) p),'[]'::jsonb));
 ELSIF _action='save' THEN
  IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Gestion Production requise' USING ERRCODE='42501'; END IF;
  IF _data-ARRAY['expected_tenant','request_id','filename','lines']<>'{}'::jsonb OR jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array'
   OR jsonb_typeof(_data->'filename') IS DISTINCT FROM 'string' OR length(btrim(_data->>'filename')) NOT BETWEEN 1 AND 255
   OR (_data->>'request_id') IS NULL THEN RAISE EXCEPTION 'Prévision invalide' USING ERRCODE='22023'; END IF;
  req:=(_data->>'request_id')::uuid;
  digest:=sha256(convert_to(_data::text,'UTF8'));
  n:=jsonb_array_length(_data->'lines');
  IF n NOT BETWEEN 1 AND 5000 THEN RAISE EXCEPTION 'Nombre de lignes invalide' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pp-forecast:'||t::text,0));
  SELECT * INTO f FROM public.production_forecasts v WHERE v.tenant_id=t AND v.created_by=actor AND v.request_id=req;
  IF FOUND THEN
   IF f.payload_hash<>digest THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  ELSE
   IF EXISTS (SELECT 1 FROM jsonb_array_elements(_data->'lines') a(l)
    WHERE jsonb_typeof(l)<>'object' OR NOT (l ?& ARRAY['ref','site_id','site','item_id','product','unit_id','date','quantity'])
     OR jsonb_typeof(l->'ref') IS DISTINCT FROM 'string' OR nullif(btrim(l->>'ref'),'') IS NULL
     OR coalesce(l->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR jsonb_typeof(l->'quantity') IS DISTINCT FROM 'string' OR (l->>'quantity') !~ '^[0-9]{1,18}([.][0-9]{1,9})?$')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(_data->'lines') a(l) GROUP BY btrim(l->>'ref') HAVING count(*)>1)
   THEN RAISE EXCEPTION 'Lignes ou références sources invalides' USING ERRCODE='22023'; END IF;
   INSERT INTO public.production_forecasts(tenant_id,version,filename,created_by,request_id,payload_hash,line_count)
    SELECT t,coalesce(max(v.version),0)+1,btrim(_data->>'filename'),actor,req,digest,n FROM public.production_forecasts v WHERE v.tenant_id=t
    RETURNING * INTO f;
   INSERT INTO public.production_forecast_lines(forecast_id,position,source_ref,site_id,site_code,item_id,item_code,unit_id,unit_name,need_date,quantity)
    SELECT f.id,a.ordinality,btrim(a.l->>'ref'),s.id,s.code,i.id,i.code,u.id,u.name,(a.l->>'date')::date,(a.l->>'quantity')::numeric
    FROM jsonb_array_elements(_data->'lines') WITH ORDINALITY a(l,ordinality)
    JOIN public.core_sites s ON s.tenant_id=t AND s.id=(a.l->>'site_id')::uuid AND s.code=a.l->>'site' AND s.active
    JOIN public.items i ON i.tenant_id=t AND i.id=(a.l->>'item_id')::uuid AND i.code=a.l->>'product' AND i.status='active'
     AND i.item_type='stock' AND i.procurement_mode IN ('manufactured','mixed')
    JOIN public.inventory_units u ON u.tenant_id=t AND u.id=i.unit_id AND u.id=(a.l->>'unit_id')::uuid AND u.active
    WHERE (a.l->>'quantity')::numeric>0 FOR SHARE OF s,i,u;
   GET DIAGNOSTICS inserted=ROW_COUNT;
   IF inserted<>n THEN RAISE EXCEPTION 'Vérifiez les sites, produits, unités et quantités du fichier' USING ERRCODE='22023'; END IF;
  END IF;
 ELSIF _action='read' THEN
  IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  SELECT * INTO f FROM public.production_forecasts v WHERE v.tenant_id=t AND v.id=(_data->>'id')::uuid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prévision inaccessible' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023';
 END IF;
 SELECT jsonb_agg(to_jsonb(g) ORDER BY g.date,g.site,g.product) INTO result FROM
  (SELECT l.need_date AS date,l.site_code AS site,l.item_code AS product,l.unit_name AS unit,sum(l.quantity)::text AS quantity,
    jsonb_agg(jsonb_build_object('ref',l.source_ref,'quantity',l.quantity::text) ORDER BY l.position) AS sources
   FROM public.production_forecast_lines l WHERE l.forecast_id=f.id GROUP BY l.need_date,l.site_code,l.item_code,l.unit_name) g;
 RETURN jsonb_build_object('tenant_id',t,'id',f.id,'version',f.version,'filename',f.filename,'created_at',f.created_at,'line_count',f.line_count,'demands',result);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
