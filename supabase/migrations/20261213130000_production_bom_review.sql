-- VS-01: controlled review of BOM revisions; no production order or stock effect.
ALTER TABLE public.production_boms DROP CONSTRAINT production_boms_state_check;
ALTER TABLE public.production_boms ADD CONSTRAINT production_boms_state_check CHECK(state IN ('draft','submitted','approved','rejected'));
ALTER TABLE public.production_boms ADD COLUMN valid_from date, ADD COLUMN valid_until date,
 ADD COLUMN submitted_by uuid, ADD COLUMN approved_by uuid,
 ADD CONSTRAINT production_boms_dates CHECK(valid_until IS NULL OR valid_until>valid_from);
INSERT INTO public.erp_permission_catalog(code,module,action,label)
 VALUES('production.approve','production','approve','Approuver les nomenclatures');
-- Deliberately not granted to preparers or administrators automatically: assign through Core roles.
ALTER FUNCTION public.production_bom(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_bom(text,jsonb) RENAME TO pp_draft_action;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_draft_action(text,jsonb) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.production_bom(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 b public.production_boms; old public.production_bom_requests; r jsonb; p jsonb; key uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
 OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF _action NOT IN ('submit','approve','reject','reopen') THEN
  -- Serialize with approval so a concurrent save cannot alter submitted content.
  IF _action IN ('save','revise') THEN
   PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
   SELECT x.* INTO b FROM public.production_boms x WHERE x.id=(_data->>'id')::uuid AND x.tenant_id=t;
   IF _action='save' AND b.state IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Seul un brouillon peut être modifié' USING ERRCODE='55000';
   END IF;
  END IF;
  r:=qerp_module_internal.pp_draft_action(_action,_data);
  IF _action='context' THEN r:=r||jsonb_build_object('can_approve',public.has_permission(actor,'production.approve')); END IF;
  RETURN r;
 END IF;
 IF _data-ARRAY['expected_tenant','id','row_version','request_id','valid_from','valid_until','reason']<>'{}'::jsonb THEN
  RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023';
 END IF;
 IF public.has_permission(actor,CASE WHEN _action IN ('approve','reject') THEN 'production.approve' ELSE 'production.manage' END) IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit insuffisant pour cette décision' USING ERRCODE='42501';
 END IF;
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR UPDATE;
 key:=(_data->>'request_id')::uuid;
 IF key IS NULL THEN RAISE EXCEPTION 'Clé de reprise requise' USING ERRCODE='22023'; END IF;
 p:=jsonb_build_object('action',_action,'data',_data);
 SELECT x.* INTO old FROM public.production_bom_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=key;
 IF FOUND THEN
  IF old.payload<>p THEN RAISE EXCEPTION 'Clé de reprise déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN old.response;
 END IF;
 SELECT x.* INTO b FROM public.production_boms x WHERE x.id=(_data->>'id')::uuid AND x.tenant_id=t FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
 IF (_data->>'row_version')::integer IS DISTINCT FROM b.row_version THEN
  RAISE EXCEPTION 'Nomenclature modifiée : recharger' USING ERRCODE='40001';
 END IF;
 IF _action='submit' THEN
  IF b.state<>'draft' OR (_data->>'valid_from') IS NULL THEN RAISE EXCEPTION 'Brouillon et début de validité requis' USING ERRCODE='55000'; END IF;
  IF EXISTS(SELECT FROM public.production_boms x WHERE x.tenant_id=t AND x.source_id=b.id) THEN
   RAISE EXCEPTION 'Soumettre la révision la plus récente' USING ERRCODE='55000';
  END IF;
 ELSIF _action='reopen' THEN
  IF b.state<>'rejected' THEN RAISE EXCEPTION 'Révision non rejetée' USING ERRCODE='55000'; END IF;
 ELSE
  IF b.state<>'submitted' THEN RAISE EXCEPTION 'Révision non soumise' USING ERRCODE='55000'; END IF;
  IF actor=b.created_by OR actor=b.updated_by OR actor=b.submitted_by OR EXISTS(
    SELECT FROM public.production_bom_events e WHERE e.tenant_id=t AND e.bom_id=b.id AND e.actor_id=actor AND e.action IN ('create','save','revise')
  ) THEN RAISE EXCEPTION 'Un préparateur ne peut pas approuver ou rejeter sa nomenclature' USING ERRCODE='42501'; END IF;
 END IF;
 IF _action IN ('reject','reopen') AND nullif(btrim(_data->>'reason'),'') IS NULL THEN
  RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023';
 END IF;
 IF _action IN ('submit','approve') THEN
  IF NOT EXISTS(SELECT FROM public.core_sites s WHERE s.id=b.site_id AND s.tenant_id=t AND s.active)
  OR NOT EXISTS(SELECT FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=t
    WHERE i.id=b.item_id AND i.tenant_id=t AND i.status='active' AND i.unit_id=b.unit_id AND u.active AND i.procurement_mode IN ('manufactured','mixed'))
  OR EXISTS(SELECT FROM public.production_bom_lines l JOIN public.items i ON i.id=l.item_id AND i.tenant_id=t
    JOIN public.inventory_units u ON u.id=l.unit_id AND u.tenant_id=t WHERE l.bom_id=b.id AND l.tenant_id=t
    AND (i.status<>'active' OR i.unit_id<>l.unit_id OR NOT u.active)) THEN
   RAISE EXCEPTION 'Site, articles ou unités non valides' USING ERRCODE='22023';
  END IF;
 END IF;
 IF _action='approve' AND EXISTS(SELECT FROM public.production_boms x
   WHERE x.tenant_id=t AND x.item_id=b.item_id AND x.site_id=b.site_id AND x.id<>b.id AND x.state='approved'
   AND daterange(x.valid_from,x.valid_until,'[)') && daterange(b.valid_from,b.valid_until,'[)')) THEN
  RAISE EXCEPTION 'Une version approuvée couvre déjà cette période' USING ERRCODE='22023';
 END IF;
 UPDATE public.production_boms x SET
  state=CASE _action WHEN 'submit' THEN 'submitted' WHEN 'approve' THEN 'approved' WHEN 'reject' THEN 'rejected' ELSE 'draft' END,
  valid_from=CASE WHEN _action='submit' THEN (_data->>'valid_from')::date ELSE x.valid_from END,
  valid_until=CASE WHEN _action='submit' THEN nullif(_data->>'valid_until','')::date ELSE x.valid_until END,
  submitted_by=CASE WHEN _action='submit' THEN actor ELSE x.submitted_by END,
  approved_by=CASE WHEN _action='approve' THEN actor ELSE x.approved_by END,
  row_version=x.row_version+1,updated_at=clock_timestamp()
 WHERE x.id=b.id AND x.tenant_id=t;
 r:=qerp_module_internal.pp_bom_document(t,b.id);
 INSERT INTO public.production_bom_events(tenant_id,bom_id,actor_id,action,snapshot)
 VALUES(t,b.id,actor,_action,r||jsonb_build_object('reason',_data->>'reason'));
 INSERT INTO public.production_bom_requests(tenant_id,actor_id,request_id,payload,response) VALUES(t,actor,key,p,r);
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION public.production_bom(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.production_bom(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';

