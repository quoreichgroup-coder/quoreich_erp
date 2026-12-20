-- Explicit approved child revisions. Arithmetic carries exact numerator/denominator.
ALTER TABLE public.production_bom_lines ADD COLUMN child_bom_id uuid,
 ADD FOREIGN KEY(child_bom_id,tenant_id) REFERENCES public.production_boms(id,tenant_id);

CREATE FUNCTION qerp_module_internal.pp_walk(_tenant uuid,_bom uuid,_date date,_n numeric,_d numeric,_path uuid[] DEFAULT '{}')
RETURNS TABLE(item_id uuid,unit_id uuid,numerator numeric,denominator numeric,path uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE b public.production_boms; l public.production_bom_lines; c public.production_boms; nn numeric; dd numeric; g numeric;
BEGIN
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=_bom AND x.tenant_id=_tenant;
 IF NOT FOUND THEN RAISE EXCEPTION 'Révision inaccessible' USING ERRCODE='42501'; END IF;
 IF b.item_id=ANY(_path) THEN RAISE EXCEPTION 'Cycle de nomenclature : %',array_append(_path,b.item_id) USING ERRCODE='22023'; END IF;
 IF cardinality(_path)>=32 THEN RAISE EXCEPTION 'Nomenclature trop profonde (32 niveaux)' USING ERRCODE='54000'; END IF;
 FOR l IN SELECT x.* FROM public.production_bom_lines x WHERE x.bom_id=b.id AND x.tenant_id=_tenant ORDER BY x.position LOOP
  nn:=_n*l.quantity*power(10::numeric,scale(l.quantity))*power(10::numeric,scale(b.base_quantity));
  dd:=_d*b.base_quantity*power(10::numeric,scale(b.base_quantity))*power(10::numeric,scale(l.quantity));
  g:=gcd(nn,dd); nn:=div(nn,g); dd:=div(dd,g);
  IF l.item_id=b.item_id OR l.item_id=ANY(_path) THEN RAISE EXCEPTION 'Cycle de nomenclature' USING ERRCODE='22023'; END IF;
  IF l.child_bom_id IS NULL THEN
   item_id:=l.item_id; unit_id:=l.unit_id; numerator:=nn; denominator:=dd; path:=array_append(array_append(_path,b.item_id),l.item_id); RETURN NEXT;
  ELSE
   SELECT x.* INTO c FROM public.production_boms x WHERE x.id=l.child_bom_id AND x.tenant_id=_tenant;
   IF NOT FOUND OR c.item_id<>l.item_id OR c.unit_id<>l.unit_id OR c.site_id<>b.site_id OR c.state<>'approved'
      OR _date<c.valid_from OR (c.valid_until IS NOT NULL AND _date>=c.valid_until) THEN
    RAISE EXCEPTION 'Révision enfant non applicable au produit, au site ou à la date' USING ERRCODE='22023';
   END IF;
   RETURN QUERY SELECT * FROM qerp_module_internal.pp_walk(_tenant,c.id,_date,nn,dd,array_append(_path,b.item_id));
  END IF;
 END LOOP;
END $f$;

CREATE FUNCTION public.production_bom_structure(_action text,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); b public.production_boms; c public.production_boms;
 l public.production_bom_lines; r jsonb; n numeric; k uuid; p jsonb; old public.production_bom_requests; day date;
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
  RETURN jsonb_build_object('tenant_id',t,'contributions',r);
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
-- A draft edit must never silently discard explicit child references.
CREATE FUNCTION public.pp_preserve_links() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $f$
BEGIN
 IF OLD.child_bom_id IS NOT NULL THEN RAISE EXCEPTION 'Retirer explicitement les liens enfants avant de modifier les lignes' USING ERRCODE='55000'; END IF;
 RETURN OLD;
END $f$;
CREATE TRIGGER pp_preserve_links BEFORE DELETE ON public.production_bom_lines FOR EACH ROW EXECUTE FUNCTION public.pp_preserve_links();
CREATE FUNCTION public.pp_validate_children() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF NEW.state IN ('submitted','approved') AND NEW.state IS DISTINCT FROM OLD.state THEN
  IF EXISTS(SELECT FROM public.production_bom_lines l JOIN public.production_boms c ON c.id=l.child_bom_id AND c.tenant_id=NEW.tenant_id
    WHERE l.bom_id=NEW.id AND l.tenant_id=NEW.tenant_id
      AND (c.valid_from>NEW.valid_from OR (c.valid_until IS NOT NULL AND (NEW.valid_until IS NULL OR c.valid_until<NEW.valid_until)))) THEN
   RAISE EXCEPTION 'La validité du parent dépasse celle de ses composants' USING ERRCODE='22023'; END IF;
  PERFORM * FROM qerp_module_internal.pp_walk(NEW.tenant_id,NEW.id,NEW.valid_from,1,1);
 END IF;
 RETURN NEW;
END $f$;
CREATE TRIGGER pp_validate_children BEFORE UPDATE ON public.production_boms FOR EACH ROW EXECUTE FUNCTION public.pp_validate_children();
REVOKE ALL ON FUNCTION qerp_module_internal.pp_walk(uuid,uuid,date,numeric,numeric,uuid[]),public.pp_preserve_links(),public.pp_validate_children() FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.production_bom_structure(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.production_bom_structure(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';

CREATE FUNCTION public.pp_copy_child_link() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 SELECT l.child_bom_id INTO NEW.child_bom_id FROM public.production_boms b
 JOIN public.production_bom_lines l ON l.bom_id=b.source_id AND l.tenant_id=b.tenant_id
 WHERE b.id=NEW.bom_id AND b.row_version=1 AND b.tenant_id=NEW.tenant_id AND l.position=NEW.position AND l.item_id=NEW.item_id;
 RETURN NEW;
END $f$;
CREATE TRIGGER pp_copy_child_link BEFORE INSERT ON public.production_bom_lines FOR EACH ROW EXECUTE FUNCTION public.pp_copy_child_link();
REVOKE ALL ON FUNCTION public.pp_copy_child_link() FROM PUBLIC,anon,authenticated;


