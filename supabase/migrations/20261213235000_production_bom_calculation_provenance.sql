-- Bind the displayed calculation to a BOM version, date and exact quantity.
-- Materialize the graph once so totals and path details share the same contributions.
CREATE OR REPLACE FUNCTION public.production_bom_structure(_action text,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); b public.production_boms; c public.production_boms;
 l public.production_bom_lines; r jsonb; totals jsonb; n numeric; k uuid; p jsonb; old public.production_bom_requests; day date;
BEGIN
 IF auth.uid() IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(auth.uid(),'production.read') IS NOT TRUE AND public.has_permission(auth.uid(),'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action IS NULL OR _action NOT IN ('options','link','explode') THEN RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF (_action='options' AND _data-ARRAY['expected_tenant','site_id']<>'{}'::jsonb)
 OR (_action='explode' AND _data-ARRAY['expected_tenant','id','date','quantity','row_version','request_id']<>'{}'::jsonb)
 OR (_action='link' AND _data-ARRAY['expected_tenant','id','row_version','line_id','child_bom_id','request_id']<>'{}'::jsonb) THEN
  RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 IF _action='options' THEN
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'item_id',x.item_id,'site_id',x.site_id,'code',x.code,'revision',x.revision)
   ORDER BY x.code,x.revision) FROM public.production_boms x WHERE x.tenant_id=t AND x.state='approved'
    AND ((_data->>'site_id') IS NULL OR x.site_id=(_data->>'site_id')::uuid)),'[]'::jsonb));
 END IF;
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=(_data->>'id')::uuid AND x.tenant_id=t;
 IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
 IF _action='explode' THEN
  IF _data ? 'row_version' AND (_data->>'row_version')::integer IS DISTINCT FROM b.row_version THEN
   RAISE EXCEPTION 'Nomenclature modifiée : recharger avant de calculer' USING ERRCODE='40001'; END IF;
  day:=(_data->>'date')::date; n:=qerp_module_internal.pp_quantity(_data->>'quantity');
  IF day IS NULL OR (b.valid_from IS NOT NULL AND day<b.valid_from) OR (b.valid_until IS NOT NULL AND day>=b.valid_until) THEN
   RAISE EXCEPTION 'Date hors validité' USING ERRCODE='22023'; END IF;
  WITH walked AS MATERIALIZED (
   SELECT w.* FROM qerp_module_internal.pp_walk(t,b.id,day,n*power(10::numeric,scale(n)),power(10::numeric,scale(n))) WITH ORDINALITY w
  ), component_totals AS (
   SELECT w.item_id,w.unit_id,qerp_module_internal.pp_fraction_sum(
    jsonb_build_object('numerator',w.numerator::text,'denominator',w.denominator::text)) AS total
   FROM walked w GROUP BY w.item_id,w.unit_id
  ) SELECT jsonb_build_object('tenant_id',t,'bom_id',b.id,'row_version',b.row_version,'code',b.code,'revision',b.revision,
    'date',day,'quantity',n::text,'item_id',b.item_id,'unit_id',b.unit_id,'site_id',b.site_id,'state',b.state,
    'contributions',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',w.item_id,'unit_id',w.unit_id,
     'numerator',w.numerator::text,'denominator',w.denominator::text,'path',w.path) ORDER BY w.ordinality) FROM walked w),'[]'::jsonb),
    'totals',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',x.item_id,'unit_id',x.unit_id,
     'numerator',x.total->>'numerator','denominator',x.total->>'denominator') ORDER BY x.item_id,x.unit_id)
     FROM component_totals x),'[]'::jsonb)) INTO r;
  RETURN r;
 END IF;
 IF public.has_permission(auth.uid(),'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de préparation requis' USING ERRCODE='42501'; END IF;
 k:=(_data->>'request_id')::uuid; p:=jsonb_build_object('action','link','data',_data);
 IF k IS NULL THEN RAISE EXCEPTION 'Clé de reprise requise' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO old FROM public.production_bom_requests x WHERE x.tenant_id=t AND x.actor_id=auth.uid() AND x.request_id=k;
 IF FOUND THEN
  IF old.payload<>p THEN RAISE EXCEPTION 'Clé de reprise déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN old.response;
 END IF;
 IF b.state<>'draft' OR EXISTS(SELECT FROM public.production_boms x WHERE x.source_id=b.id AND x.tenant_id=t) THEN RAISE EXCEPTION 'Brouillon courant requis' USING ERRCODE='55000'; END IF;
 IF b.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN RAISE EXCEPTION 'Version modifiée : recharger' USING ERRCODE='40001'; END IF;
 SELECT x.* INTO l FROM public.production_bom_lines x WHERE x.id=(_data->>'line_id')::uuid AND x.bom_id=b.id AND x.tenant_id=t;
 IF NOT FOUND THEN RAISE EXCEPTION 'Ligne inaccessible' USING ERRCODE='42501'; END IF;
 IF nullif(_data->>'child_bom_id','') IS NOT NULL THEN
  SELECT x.* INTO c FROM public.production_boms x WHERE x.id=(_data->>'child_bom_id')::uuid AND x.tenant_id=t;
  IF NOT FOUND OR c.state<>'approved' OR c.item_id<>l.item_id OR c.site_id<>b.site_id OR c.unit_id<>l.unit_id THEN
   RAISE EXCEPTION 'Révision enfant approuvée compatible requise' USING ERRCODE='22023'; END IF;
  PERFORM * FROM qerp_module_internal.pp_walk(t,c.id,c.valid_from,1,1,ARRAY[b.item_id]);
 END IF;
 UPDATE public.production_bom_lines x SET child_bom_id=c.id WHERE x.id=l.id AND x.tenant_id=t;
 UPDATE public.production_boms x SET row_version=x.row_version+1,updated_by=auth.uid(),updated_at=clock_timestamp() WHERE x.id=b.id AND x.tenant_id=t;
 r:=qerp_module_internal.pp_bom_document(t,b.id);
 INSERT INTO public.production_bom_events(tenant_id,bom_id,actor_id,action,snapshot) VALUES(t,b.id,auth.uid(),'save',r);
 INSERT INTO public.production_bom_requests(tenant_id,actor_id,request_id,payload,response) VALUES(t,auth.uid(),k,p,r);
 RETURN r;
END $f$;
NOTIFY pgrst,'reload schema';
