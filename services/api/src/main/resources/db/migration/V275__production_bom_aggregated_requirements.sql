-- Return both exact path traceability and totals by component/unit for planning.
CREATE FUNCTION qerp_module_internal.pp_fraction_add(_state jsonb,_next jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $f$
DECLARE an numeric:=(_state->>'numerator')::numeric; ad numeric:=(_state->>'denominator')::numeric;
 bn numeric:=(_next->>'numerator')::numeric; bd numeric:=(_next->>'denominator')::numeric; nn numeric; dd numeric; g numeric; common numeric;
BEGIN
 common:=gcd(ad,bd); nn:=an*div(bd,common)+bn*div(ad,common); dd:=ad*div(bd,common); g:=gcd(nn,dd);
 RETURN jsonb_build_object('numerator',div(nn,g)::text,'denominator',div(dd,g)::text);
END $f$;
CREATE AGGREGATE qerp_module_internal.pp_fraction_sum(jsonb) (
 SFUNC=qerp_module_internal.pp_fraction_add, STYPE=jsonb, INITCOND='{"numerator":"0","denominator":"1"}'
);

CREATE OR REPLACE FUNCTION public.production_bom_structure(_action text,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); b public.production_boms; c public.production_boms;
 l public.production_bom_lines; r jsonb; totals jsonb; n numeric; k uuid; p jsonb; old public.production_bom_requests; day date;
BEGIN
 IF t IS NULL OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
 IF public.has_permission(auth.uid(),'production.read') IS NOT TRUE AND public.has_permission(auth.uid(),'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
 IF _action NOT IN ('options','link','explode') THEN RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _action='options' THEN
  RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'item_id',x.item_id,'site_id',x.site_id,'code',x.code,'revision',x.revision)
   ORDER BY x.code,x.revision) FROM public.production_boms x WHERE x.tenant_id=t AND x.state='approved'),'[]'::jsonb));
 END IF;
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=(_data->>'id')::uuid AND x.tenant_id=t;
 IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
 IF _action='explode' THEN
  day:=(_data->>'date')::date; n:=qerp_module_internal.pp_quantity(_data->>'quantity');
  IF day IS NULL OR (b.valid_from IS NOT NULL AND day<b.valid_from) OR (b.valid_until IS NOT NULL AND day>=b.valid_until) THEN
   RAISE EXCEPTION 'Date hors validité' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',w.item_id,'unit_id',w.unit_id,
    'numerator',w.numerator::text,'denominator',w.denominator::text,'path',w.path)),'[]'::jsonb)
   INTO r FROM qerp_module_internal.pp_walk(t,b.id,day,n*power(10::numeric,scale(n)),power(10::numeric,scale(n))) w;
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',x.item_id,'unit_id',x.unit_id,
      'numerator',x.total->>'numerator','denominator',x.total->>'denominator')
    ORDER BY x.item_id),'[]'::jsonb) INTO totals FROM (
    SELECT w.item_id,w.unit_id,qerp_module_internal.pp_fraction_sum(
      jsonb_build_object('numerator',w.numerator::text,'denominator',w.denominator::text)
    ) total
    FROM qerp_module_internal.pp_walk(t,b.id,day,n*power(10::numeric,scale(n)),power(10::numeric,scale(n))) w
    GROUP BY w.item_id,w.unit_id
  ) x;
  RETURN jsonb_build_object('tenant_id',t,'contributions',r,'totals',totals);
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
REVOKE ALL ON FUNCTION public.production_bom_structure(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.production_bom_structure(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
