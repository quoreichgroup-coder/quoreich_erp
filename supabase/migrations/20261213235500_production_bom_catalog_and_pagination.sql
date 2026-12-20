-- Keep historical item labels visible while restricting new references to active units.
-- Keyset pagination avoids duplicate rows when revisions are inserted before a page boundary.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_draft_action(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 tenant uuid:=public.get_user_tenant_id(auth.uid());
 actor uuid:=auth.uid(); request uuid; payload jsonb; previous public.production_bom_requests;
 doc public.production_boms; source public.production_boms; item public.items;
 site public.core_sites; new_id uuid; seq integer; line jsonb; pos integer:=0;
 result jsonb; lines jsonb; allowed text[]; n numeric; unchanged_lines boolean:=false;
 cursor_value jsonb; cursor_code text; cursor_revision integer; cursor_id uuid;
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
   'default_timezone',coalesce(public.company_setup_state()->'regional'->>'timezone','UTC'),
   'sites',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code) FROM public.core_sites s WHERE s.tenant_id=tenant),'[]'::jsonb),
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit_id',i.unit_id,'unit',u.name,
      'status',i.status,'item_type',i.item_type,'procurement_mode',i.procurement_mode,'unit_active',u.active) ORDER BY i.code,i.id)
      FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=tenant
      WHERE i.tenant_id=tenant),'[]'::jsonb),
   'can_manage',public.has_permission(actor,'production.manage'),
   'can_manage_sites',public.has_permission(actor,'core.sites_manage'));
 ELSIF _action='list' THEN
  IF _data-ARRAY['expected_tenant','offset','after']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  pos:=coalesce((_data->>'offset')::integer,0);
  IF pos<0 THEN RAISE EXCEPTION 'Pagination invalide' USING ERRCODE='22023'; END IF;
  IF _data ? 'after' THEN
   cursor_value:=_data->'after';
   IF _data ? 'offset' OR jsonb_typeof(cursor_value) IS DISTINCT FROM 'object'
    OR cursor_value-ARRAY['code','revision','id']<>'{}'::jsonb
    OR jsonb_typeof(cursor_value->'code') IS DISTINCT FROM 'string' OR nullif(cursor_value->>'code','') IS NULL
    OR jsonb_typeof(cursor_value->'revision') IS DISTINCT FROM 'number' OR (cursor_value->>'revision') !~ '^[1-9][0-9]{0,9}$'
    OR jsonb_typeof(cursor_value->'id') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Curseur de pagination invalide' USING ERRCODE='22023'; END IF;
   cursor_code:=cursor_value->>'code'; cursor_revision:=(cursor_value->>'revision')::integer; cursor_id:=(cursor_value->>'id')::uuid;
  END IF;
  RETURN jsonb_build_object('tenant_id',tenant,'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.code,p.revision,p.id)
   FROM (SELECT b.id,b.code,b.revision,b.site_id,b.item_id,b.row_version,b.state,b.updated_at,
      NOT EXISTS(SELECT FROM public.production_boms newer WHERE newer.tenant_id=b.tenant_id AND newer.code=b.code AND newer.revision>b.revision) AS is_latest
    FROM public.production_boms b WHERE b.tenant_id=tenant
     AND (cursor_code IS NULL OR (b.code,b.revision,b.id)>(cursor_code,cursor_revision,cursor_id))
     ORDER BY b.code,b.revision,b.id LIMIT 100 OFFSET pos) p),'[]'::jsonb));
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
REVOKE ALL ON FUNCTION qerp_module_internal.pp_draft_action(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
