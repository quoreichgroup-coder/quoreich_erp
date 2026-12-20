-- VS-01: single approved revision lineage, preserved links, strict inputs and bounded exact calculation.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_bom_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(b)||jsonb_build_object('base_quantity',b.base_quantity::text,
  'is_latest',NOT EXISTS(SELECT FROM public.production_boms newer WHERE newer.tenant_id=b.tenant_id AND newer.code=b.code AND newer.revision>b.revision),
  'source',(SELECT jsonb_build_object('id',s.id,'code',s.code,'revision',s.revision) FROM public.production_boms s WHERE s.id=b.source_id AND s.tenant_id=_tenant),
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('quantity',l.quantity::text) ORDER BY l.position)
    FROM public.production_bom_lines l WHERE l.bom_id=b.id AND l.tenant_id=_tenant),'[]'::jsonb))
 FROM public.production_boms b WHERE b.id=_id AND b.tenant_id=_tenant;
$fn$;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_draft_action(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 tenant uuid:=public.get_user_tenant_id(auth.uid());
 actor uuid:=auth.uid(); request uuid; payload jsonb; previous public.production_bom_requests;
 doc public.production_boms; source public.production_boms; item public.items;
 site public.core_sites; new_id uuid; seq integer; line jsonb; pos integer:=0;
 result jsonb; lines jsonb; allowed text[]; n numeric; unchanged_lines boolean:=false;
BEGIN
 IF tenant IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
    OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN
  RAISE EXCEPTION 'Société inaccessible ou différente de la sélection' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE
    AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501';
 END IF;
 IF _action='context' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',tenant,
   'sites',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code) FROM public.core_sites s WHERE s.tenant_id=tenant),'[]'::jsonb),
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit_id',i.unit_id,'unit',u.name,
      'status',i.status,'item_type',i.item_type,'procurement_mode',i.procurement_mode) ORDER BY i.code,i.id)
      FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=tenant
      WHERE i.tenant_id=tenant AND u.active),'[]'::jsonb),
   'can_manage',public.has_permission(actor,'production.manage'),
   'can_manage_sites',public.has_permission(actor,'core.sites_manage'));
 ELSIF _action='list' THEN
  IF _data-ARRAY['expected_tenant','offset']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  pos:=coalesce((_data->>'offset')::integer,0);
  IF pos<0 THEN RAISE EXCEPTION 'Pagination invalide' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',tenant,'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.code,p.revision,p.id)
   FROM (SELECT b.id,b.code,b.revision,b.site_id,b.item_id,b.row_version,b.state,b.updated_at,
      NOT EXISTS(SELECT FROM public.production_boms newer WHERE newer.tenant_id=b.tenant_id AND newer.code=b.code AND newer.revision>b.revision) AS is_latest
    FROM public.production_boms b WHERE b.tenant_id=tenant ORDER BY b.code,b.revision,b.id LIMIT 100 OFFSET pos) p),'[]'::jsonb));
 ELSIF _action='read' THEN
  IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  result:=qerp_module_internal.pp_bom_document(tenant,(_data->>'id')::uuid);
  IF result IS NULL THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
  RETURN result||jsonb_build_object('events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id)
    FROM public.production_bom_events e WHERE e.tenant_id=tenant AND e.bom_id=(_data->>'id')::uuid),'[]'::jsonb));
 END IF;
 IF _action='site_create' THEN
  IF public.has_permission(actor,'core.sites_manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de gestion des sites requis' USING ERRCODE='42501'; END IF;
  allowed:=ARRAY['expected_tenant','request_id','name','timezone'];
 ELSE
  IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de préparation requis' USING ERRCODE='42501'; END IF;
  IF _action='create' THEN allowed:=ARRAY['expected_tenant','request_id','site_id','item_id','base_quantity','lines'];
  ELSIF _action='save' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','base_quantity','lines'];
  ELSIF _action='revise' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
  ELSE RAISE EXCEPTION 'Action Production inconnue' USING ERRCODE='22023'; END IF;
 END IF;
 IF _data-allowed<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 request:=(_data->>'request_id')::uuid;
 IF request IS NULL THEN RAISE EXCEPTION 'Clé de reprise requise' USING ERRCODE='22023'; END IF;
 -- Serialize tenant writes: numbering, replay and simultaneous graph edits are consistent.
 PERFORM t.id FROM public.tenants t WHERE t.id=tenant FOR UPDATE;
 payload:=jsonb_build_object('action',_action,'data',_data);
 SELECT r.* INTO previous FROM public.production_bom_requests r
  WHERE r.tenant_id=tenant AND r.actor_id=actor AND r.request_id=request;
 IF FOUND THEN
  IF previous.payload<>payload THEN RAISE EXCEPTION 'Clé de reprise déjà utilisée pour une autre demande' USING ERRCODE='22023'; END IF;
  RETURN previous.response;
 END IF;
 IF _action='site_create' THEN
  IF nullif(btrim(_data->>'name'),'') IS NULL OR length(btrim(_data->>'name'))>160
    OR NOT EXISTS(SELECT FROM pg_timezone_names z WHERE z.name=_data->>'timezone') THEN
   RAISE EXCEPTION 'Nom du site et fuseau IANA valides requis' USING ERRCODE='22023';
  END IF;
  SELECT count(*)+1 INTO seq FROM public.core_sites s WHERE s.tenant_id=tenant;
  INSERT INTO public.core_sites(tenant_id,code,name,timezone,created_by)
   VALUES(tenant,'SITE-'||lpad(seq::text,6,'0'),btrim(_data->>'name'),_data->>'timezone',actor) RETURNING * INTO site;
  result:=to_jsonb(site);
  INSERT INTO public.core_site_events(tenant_id,site_id,actor_id,snapshot) VALUES(tenant,site.id,actor,result);
 ELSE
  IF _action IN ('save','revise') THEN
   SELECT b.* INTO source FROM public.production_boms b WHERE b.id=(_data->>'id')::uuid AND b.tenant_id=tenant FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
   IF (_data->>'row_version')::integer IS DISTINCT FROM source.row_version THEN RAISE EXCEPTION 'Nomenclature modifiée : recharger avant de continuer' USING ERRCODE='40001'; END IF;
   IF _action='revise' AND (source.state<>'approved' OR EXISTS(
     SELECT FROM public.production_boms newer WHERE newer.tenant_id=tenant AND newer.code=source.code AND newer.revision>source.revision
   )) THEN RAISE EXCEPTION 'Seule la dernière révision approuvée sans successeur peut être révisée' USING ERRCODE='55000'; END IF;
   IF _action='save' AND EXISTS(SELECT FROM public.production_boms b WHERE b.source_id=source.id AND b.tenant_id=tenant) THEN
    RAISE EXCEPTION 'Cette révision a une révision suivante : modifier la plus récente' USING ERRCODE='55000';
   END IF;
   SELECT i.* INTO item FROM public.items i WHERE i.id=source.item_id AND i.tenant_id=tenant FOR SHARE;
   SELECT s.* INTO site FROM public.core_sites s WHERE s.id=source.site_id AND s.tenant_id=tenant FOR SHARE;
  ELSE
   SELECT i.* INTO item FROM public.items i WHERE i.id=(_data->>'item_id')::uuid AND i.tenant_id=tenant FOR SHARE;
   SELECT s.* INTO site FROM public.core_sites s WHERE s.id=(_data->>'site_id')::uuid AND s.tenant_id=tenant FOR SHARE;
  END IF;
  IF item.id IS NULL OR site.id IS NULL THEN RAISE EXCEPTION 'Article ou site inaccessible' USING ERRCODE='42501'; END IF;
  IF NOT site.active OR item.status<>'active' OR item.item_type<>'stock' OR item.procurement_mode NOT IN ('manufactured','mixed')
    OR NOT EXISTS(SELECT FROM public.inventory_units u WHERE u.id=item.unit_id AND u.tenant_id=tenant AND u.active FOR SHARE) THEN
   RAISE EXCEPTION 'Site actif et produit stocké fabriqué ou mixte avec unité active requis' USING ERRCODE='22023';
  END IF;
  IF _action='revise' THEN
   n:=source.base_quantity;
   SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',l.item_id,'quantity',l.quantity::text) ORDER BY l.position),'[]'::jsonb) INTO lines
    FROM public.production_bom_lines l WHERE l.tenant_id=tenant AND l.bom_id=source.id;
  ELSE
   n:=qerp_module_internal.pp_quantity(_data->>'base_quantity'); lines:=_data->'lines';
  END IF;
  IF jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines)<1 OR jsonb_array_length(lines)>500 THEN
   RAISE EXCEPTION 'Entre 1 et 500 composants sont requis' USING ERRCODE='22023';
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   IF jsonb_typeof(line)<>'object' OR line-ARRAY['item_id','quantity']<>'{}'::jsonb THEN
    RAISE EXCEPTION 'Ligne de composant invalide' USING ERRCODE='22023';
   END IF;
   PERFORM qerp_module_internal.pp_quantity(line->>'quantity');
   IF (line->>'item_id')::uuid=item.id THEN RAISE EXCEPTION 'Un produit ne peut pas être son propre composant' USING ERRCODE='22023'; END IF;
   IF NOT EXISTS(SELECT FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=tenant
      WHERE i.id=(line->>'item_id')::uuid AND i.tenant_id=tenant AND i.status='active' AND i.item_type='stock' AND u.active FOR SHARE OF i,u) THEN
    RAISE EXCEPTION 'Composant stocké actif avec unité active requis' USING ERRCODE='22023';
   END IF;
  END LOOP;
  IF _action='save' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',l.item_id,'quantity',l.quantity) ORDER BY l.position),'[]'::jsonb)
       = (SELECT jsonb_agg(jsonb_build_object('item_id',x.value->>'item_id','quantity',(x.value->>'quantity')::numeric) ORDER BY x.ordinality)
          FROM jsonb_array_elements(lines) WITH ORDINALITY x(value,ordinality))
    INTO unchanged_lines FROM public.production_bom_lines l WHERE l.bom_id=source.id AND l.tenant_id=tenant;
   UPDATE public.production_boms b SET base_quantity=n,row_version=b.row_version+1,updated_by=actor,updated_at=clock_timestamp()
    WHERE b.id=source.id AND b.tenant_id=tenant RETURNING * INTO doc;
   IF NOT unchanged_lines THEN
    DELETE FROM public.production_bom_lines l WHERE l.bom_id=doc.id AND l.tenant_id=tenant;
   END IF;
  ELSE
   IF _action='create' THEN
    SELECT count(DISTINCT b.code)+1 INTO seq FROM public.production_boms b WHERE b.tenant_id=tenant;
    INSERT INTO public.production_boms(tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
     VALUES(tenant,'BOM-'||lpad(seq::text,6,'0'),site.id,item.id,item.unit_id,n,actor,actor) RETURNING * INTO doc;
   ELSE
    SELECT max(b.revision)+1 INTO seq FROM public.production_boms b WHERE b.tenant_id=tenant AND b.code=source.code;
    INSERT INTO public.production_boms(tenant_id,code,revision,source_id,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
     VALUES(tenant,source.code,seq,source.id,site.id,item.id,item.unit_id,n,actor,actor) RETURNING * INTO doc;
   END IF;
  END IF;
  pos:=0;
  IF NOT unchanged_lines THEN
  FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   pos:=pos+1;
   INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
    SELECT tenant,doc.id,pos,i.id,i.unit_id,qerp_module_internal.pp_quantity(line->>'quantity')
    FROM public.items i WHERE i.id=(line->>'item_id')::uuid AND i.tenant_id=tenant;
  END LOOP;
  END IF;
  result:=qerp_module_internal.pp_bom_document(tenant,doc.id);
  INSERT INTO public.production_bom_events(tenant_id,bom_id,actor_id,action,snapshot) VALUES(tenant,doc.id,actor,_action,result);
 END IF;
 INSERT INTO public.production_bom_requests(tenant_id,actor_id,request_id,payload,response) VALUES(tenant,actor,request,payload,result);
 RETURN result;
END $fn$;

CREATE OR REPLACE FUNCTION qerp_module_internal.pp_walk(_tenant uuid,_bom uuid,_date date,_n numeric,_d numeric,_path uuid[] DEFAULT '{}')
RETURNS TABLE(item_id uuid,unit_id uuid,numerator numeric,denominator numeric,path uuid[])
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE b public.production_boms; l public.production_bom_lines; c public.production_boms; nn numeric; dd numeric; g numeric;
 child record; contributions integer:=0;
BEGIN
 IF _date IS NULL OR _n<=0 OR _d<=0 THEN RAISE EXCEPTION 'Date et quantité positives requises' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=_bom AND x.tenant_id=_tenant;
 IF NOT FOUND THEN RAISE EXCEPTION 'Révision inaccessible' USING ERRCODE='42501'; END IF;
 IF b.item_id=ANY(_path) THEN RAISE EXCEPTION 'Cycle de nomenclature : %',array_append(_path,b.item_id) USING ERRCODE='22023'; END IF;
 IF cardinality(_path)>=32 THEN RAISE EXCEPTION 'Profondeur maximale de 32 niveaux dépassée' USING ERRCODE='22023'; END IF;
 FOR l IN SELECT x.* FROM public.production_bom_lines x WHERE x.bom_id=b.id AND x.tenant_id=_tenant ORDER BY x.position LOOP
  nn:=_n*l.quantity*power(10::numeric,scale(l.quantity))*power(10::numeric,scale(b.base_quantity));
  dd:=_d*b.base_quantity*power(10::numeric,scale(b.base_quantity))*power(10::numeric,scale(l.quantity));
  g:=gcd(nn,dd); nn:=div(nn,g); dd:=div(dd,g);
  IF l.item_id=b.item_id OR l.item_id=ANY(_path) THEN RAISE EXCEPTION 'Cycle de nomenclature' USING ERRCODE='22023'; END IF;
  IF l.child_bom_id IS NULL THEN
   contributions:=contributions+1;
   IF contributions>10000 THEN RAISE EXCEPTION 'Limite de 10000 contributions de nomenclature dépassée' USING ERRCODE='22023'; END IF;
   item_id:=l.item_id; unit_id:=l.unit_id; numerator:=nn; denominator:=dd; path:=array_append(array_append(_path,b.item_id),l.item_id); RETURN NEXT;
  ELSE
   SELECT x.* INTO c FROM public.production_boms x WHERE x.id=l.child_bom_id AND x.tenant_id=_tenant;
   IF NOT FOUND OR c.item_id<>l.item_id OR c.unit_id<>l.unit_id OR c.site_id<>b.site_id OR c.state<>'approved'
      OR _date<c.valid_from OR (c.valid_until IS NOT NULL AND _date>=c.valid_until) THEN
    RAISE EXCEPTION 'Révision enfant non applicable au produit, au site ou à la date' USING ERRCODE='22023'; END IF;
   FOR child IN SELECT * FROM qerp_module_internal.pp_walk(_tenant,c.id,_date,nn,dd,array_append(_path,b.item_id)) LOOP
    contributions:=contributions+1;
    IF contributions>10000 THEN RAISE EXCEPTION 'Limite de 10000 contributions de nomenclature dépassée' USING ERRCODE='22023'; END IF;
    item_id:=child.item_id; unit_id:=child.unit_id; numerator:=child.numerator; denominator:=child.denominator; path:=child.path; RETURN NEXT;
   END LOOP;
  END IF;
 END LOOP;
END $f$;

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
 OR (_action='explode' AND _data-ARRAY['expected_tenant','id','date','quantity','request_id']<>'{}'::jsonb)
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

REVOKE ALL ON FUNCTION qerp_module_internal.pp_draft_action(text,jsonb),qerp_module_internal.pp_bom_document(uuid,uuid),qerp_module_internal.pp_walk(uuid,uuid,date,numeric,numeric,uuid[]) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
