-- V523 Maintenance : permis de travail et consignation (demande du propriétaire, 27/12/2026).
-- Modèle SAP (gestion des consignations) simplifié : le permis est lié à l'ordre ; les cadenas sont posés et l'absence
-- d'énergie vérifiée avant l'autorisation ; aucun travail ne commence sans permis valable ; l'ordre ne se clôture pas tant
-- qu'un permis est ouvert ou qu'un cadenas reste posé. Fonction éteinte par défaut, tout est réglable par société.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.permit_issue','maintenance','permit_issue','Autoriser, prolonger et clore les permis de travail');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
 ('admin','maintenance.permit_issue'),('maintenance_manager','maintenance.permit_issue');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'maintenance.permit_issue' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin','maintenance_manager')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.eam_permit_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  -- Un travail daté d'avant la mise en service de la fonction n'exige pas de permis.
  enabled_on date,
  second_person boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.eam_permit_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_]{1,10}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=100),
  requires_isolation boolean NOT NULL DEFAULT false,
  -- Vide = durée non limitée par le type.
  max_hours integer CHECK (max_hours BETWEEN 1 AND 720),
  precautions text[] NOT NULL DEFAULT '{}' CHECK (cardinality(precautions)<=30),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,code)
);

ALTER TABLE public.eam_technical_objects ADD COLUMN permit_type_id uuid,
  ADD FOREIGN KEY (tenant_id,permit_type_id) REFERENCES public.eam_permit_types(tenant_id,id);
CREATE INDEX eam_technical_objects_permit_idx ON public.eam_technical_objects(tenant_id,permit_type_id) WHERE permit_type_id IS NOT NULL;

CREATE TABLE public.eam_permits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  work_order_id uuid NOT NULL,
  type_id uuid NOT NULL,
  -- Exigence photographiée : un type modifié ensuite ne change pas un permis préparé.
  requires_isolation boolean NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','closed','cancelled')),
  hazards text NOT NULL CHECK (btrim(hazards)<>'' AND length(hazards)<=2000),
  precautions jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(precautions)='array'),
  prepared_by uuid NOT NULL,
  prepared_by_name text NOT NULL,
  issued_by uuid,
  issued_by_name text,
  issued_at timestamptz,
  valid_to timestamptz,
  closed_by_name text,
  closed_at timestamptz,
  close_note text CHECK (close_note IS NULL OR length(close_note)<=1000),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,number),
  CHECK (status NOT IN ('issued','closed') OR (issued_at IS NOT NULL AND valid_to>issued_at)),
  CHECK (status NOT IN ('closed','cancelled') OR closed_at IS NOT NULL),
  CHECK (status<>'cancelled' OR close_note IS NOT NULL),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,type_id) REFERENCES public.eam_permit_types(tenant_id,id)
);
CREATE INDEX eam_permits_order_idx ON public.eam_permits(tenant_id,work_order_id);
CREATE INDEX eam_permits_type_idx ON public.eam_permits(tenant_id,type_id);
CREATE INDEX eam_permits_open_idx ON public.eam_permits(tenant_id,valid_to) WHERE status IN ('draft','issued');

-- Points à couper : un cadenas par point. Posé, vérifié, puis retiré ; rien ne s'efface.
CREATE TABLE public.eam_permit_locks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  permit_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq>0),
  energy text NOT NULL CHECK (energy IN ('electrical','hydraulic','pneumatic','mechanical','thermal','chemical','other')),
  point text NOT NULL CHECK (btrim(point)<>'' AND length(point)<=200),
  lock_number text CHECK (lock_number IS NULL OR (btrim(lock_number)<>'' AND length(lock_number)<=60)),
  applied_by uuid, applied_by_name text, applied_at timestamptz,
  verified_by uuid, verified_by_name text, verified_at timestamptz,
  removed_by uuid, removed_by_name text, removed_at timestamptz,
  remove_reason text CHECK (remove_reason IS NULL OR length(remove_reason)<=500),
  UNIQUE (tenant_id,id),
  CHECK (applied_at IS NULL OR lock_number IS NOT NULL),
  CHECK (verified_at IS NULL OR applied_at IS NOT NULL),
  CHECK (removed_at IS NULL OR applied_at IS NOT NULL),
  FOREIGN KEY (tenant_id,permit_id) REFERENCES public.eam_permits(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX eam_permit_locks_permit_idx ON public.eam_permit_locks(tenant_id,permit_id);
-- Un cadenas numéroté ne peut pas être à deux endroits en même temps.
CREATE UNIQUE INDEX eam_permit_locks_in_use ON public.eam_permit_locks(tenant_id,upper(btrim(lock_number))) WHERE applied_at IS NOT NULL AND removed_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_permit_settings','eam_permit_types','eam_permits','eam_permit_locks'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))',t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module(''Maintenance'')))',t);
  END LOOP;
END $$;
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE OR DELETE ON public.eam_permits
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();

-- Numéros PT-AAAA-0001, série de la société.
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order)
VALUES ('eam_permit','Maintenance','Permis de travail','PT-','PT-YYYY-####','yearly',83);
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_next_number(_tenant uuid, _kind text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
  SELECT _tenant,_kind,CASE _kind WHEN 'eam_notification' THEN 'AVM-' WHEN 'eam_warranty_claim' THEN 'RG-' WHEN 'eam_permit' THEN 'PT-' ELSE 'OTM-' END,
         CASE _kind WHEN 'eam_notification' THEN 'AVM-YYYY-####' WHEN 'eam_warranty_claim' THEN 'RG-YYYY-####' WHEN 'eam_permit' THEN 'PT-YYYY-####' ELSE 'OTM-YYYY-####' END,1,'yearly'
  WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series s WHERE s.tenant_id=_tenant AND s.doc_type=_kind);
  RETURN public.next_document_number(_tenant,_kind,CURRENT_DATE);
END $function$

;

-- Lectures ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION qerp_module_internal.eam_permits_on(_tenant uuid) RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public'
AS $f$ SELECT coalesce((SELECT s.enabled FROM public.eam_permit_settings s WHERE s.tenant_id=_tenant),false) $f$;

CREATE FUNCTION qerp_module_internal.eam_permit_json(_tenant uuid,_id uuid) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public'
AS $f$
  SELECT to_jsonb(p)-'tenant_id'||jsonb_build_object('type_code',t.code,'type_name',t.name,'max_hours',t.max_hours,
    'order_number',w.number,'order_title',w.title,'order_status',w.status,'equipment_code',e.code,'equipment_name',e.name,
    'expired',p.status='issued' AND p.valid_to<=now(),
    'locks',coalesce((SELECT jsonb_agg(to_jsonb(l)-'tenant_id'-'permit_id' ORDER BY l.seq) FROM public.eam_permit_locks l
      WHERE l.tenant_id=p.tenant_id AND l.permit_id=p.id),'[]'))
  FROM public.eam_permits p JOIN public.eam_permit_types t ON t.tenant_id=p.tenant_id AND t.id=p.type_id
  JOIN public.eam_work_orders w ON w.tenant_id=p.tenant_id AND w.id=p.work_order_id
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  WHERE p.tenant_id=_tenant AND p.id=_id
$f$;

-- Ce qui empêche de travailler sur l'ordre à un instant donné ; vide = le travail peut commencer.
CREATE FUNCTION qerp_module_internal.eam_permit_blocker(_tenant uuid,_order uuid) RETURNS text LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p record; _type text;
BEGIN
  IF NOT qerp_module_internal.eam_permits_on(_tenant) THEN RETURN NULL; END IF;
  SELECT t.name INTO _type FROM public.eam_work_orders w JOIN public.eam_technical_objects o ON o.tenant_id=w.tenant_id AND o.equipment_id=w.equipment_id
    JOIN public.eam_permit_types t ON t.tenant_id=o.tenant_id AND t.id=o.permit_type_id AND t.active
   WHERE w.tenant_id=_tenant AND w.id=_order
     AND NOT EXISTS (SELECT 1 FROM public.eam_permits p WHERE p.tenant_id=_tenant AND p.work_order_id=_order AND p.type_id=t.id AND p.status IN ('draft','issued'));
  IF _type IS NOT NULL THEN RETURN 'l''équipement exige un permis « '||_type||' »'; END IF;
  FOR _p IN SELECT p.* FROM public.eam_permits p WHERE p.tenant_id=_tenant AND p.work_order_id=_order AND p.status IN ('draft','issued') ORDER BY p.number LOOP
    IF _p.status='draft' THEN RETURN 'le permis '||_p.number||' n''est pas encore autorisé'; END IF;
    IF _p.valid_to<=now() THEN RETURN 'le permis '||_p.number||' est expiré'; END IF;
    IF EXISTS (SELECT 1 FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id AND l.removed_at IS NOT NULL) THEN
      RETURN 'un cadenas du permis '||_p.number||' est déjà retiré';
    END IF;
  END LOOP;
  RETURN NULL;
END $f$;

CREATE FUNCTION qerp_module_internal.eam_read_permits(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _order uuid; _s public.eam_permit_settings%ROWTYPE; _need uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['work_order_id','open']);
  _order:=qerp_module_internal.eam_uuid(_data,'work_order_id');
  SELECT * INTO _s FROM public.eam_permit_settings s WHERE s.tenant_id=_tenant;
  IF _order IS NOT NULL THEN
    SELECT o.permit_type_id INTO _need FROM public.eam_work_orders w JOIN public.eam_technical_objects o ON o.tenant_id=w.tenant_id AND o.equipment_id=w.equipment_id
      JOIN public.eam_permit_types t ON t.tenant_id=o.tenant_id AND t.id=o.permit_type_id AND t.active WHERE w.tenant_id=_tenant AND w.id=_order;
  END IF;
  RETURN jsonb_build_object('enabled',coalesce(_s.enabled,false),'second_person',coalesce(_s.second_person,true),'version',coalesce(_s.version,0),
    'types',coalesce((SELECT jsonb_agg(to_jsonb(t)-'tenant_id' ORDER BY t.name) FROM public.eam_permit_types t WHERE t.tenant_id=_tenant),'[]'),
    'required_type_id',_need,'blocker',CASE WHEN _order IS NOT NULL THEN qerp_module_internal.eam_permit_blocker(_tenant,_order) END,
    'permits',CASE WHEN _order IS NULL AND NOT qerp_module_internal.eam_bool(_data,'open',false) THEN '[]'::jsonb ELSE
      coalesce((SELECT jsonb_agg(qerp_module_internal.eam_permit_json(_tenant,x.id) ORDER BY x.valid_to NULLS LAST,x.number DESC)
        FROM (SELECT p.id,p.valid_to,p.number FROM public.eam_permits p WHERE p.tenant_id=_tenant
          AND CASE WHEN _order IS NOT NULL THEN p.work_order_id=_order ELSE p.status IN ('draft','issued') END
          ORDER BY p.valid_to NULLS LAST,p.number DESC LIMIT 500) x),'[]') END);
END $f$;

-- Réglages ---------------------------------------------------------------------------------------------------------

CREATE FUNCTION qerp_module_internal.eam_save_permit_settings(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _s public.eam_permit_settings%ROWTYPE; _on boolean; _second boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['enabled','second_person','expected_version']);
  INSERT INTO public.eam_permit_settings(tenant_id) VALUES (_tenant) ON CONFLICT DO NOTHING;
  SELECT * INTO _s FROM public.eam_permit_settings s WHERE s.tenant_id=_tenant FOR UPDATE;
  -- Première activation : la lecture annonçait la version 0, la ligne vient d'être créée.
  IF coalesce(_data->>'expected_version','')<>'0' THEN PERFORM qerp_module_internal.eam_version(_data,_s.version);
  ELSIF _s.version<>1 OR _s.enabled THEN PERFORM qerp_module_internal.eam_version(_data,_s.version); END IF;
  _on:=qerp_module_internal.eam_bool(_data,'enabled',_s.enabled); _second:=qerp_module_internal.eam_bool(_data,'second_person',_s.second_person);
  IF _s.enabled AND NOT _on AND EXISTS (SELECT 1 FROM public.eam_permits p WHERE p.tenant_id=_tenant AND p.status='issued') THEN
    RAISE EXCEPTION 'Des permis sont encore ouverts : clôturez-les avant d''arrêter les permis de travail' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_permit_settings SET enabled=_on,second_person=_second,enabled_on=CASE WHEN _on AND NOT _s.enabled THEN CURRENT_DATE ELSE enabled_on END,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant;
  -- Types usuels proposés à la première activation, tous modifiables.
  IF _on AND NOT EXISTS (SELECT 1 FROM public.eam_permit_types t WHERE t.tenant_id=_tenant) THEN
    INSERT INTO public.eam_permit_types(tenant_id,code,name,requires_isolation,max_hours,precautions) VALUES
      (_tenant,'CONS','Consignation',true,12,ARRAY['Personnel concerné prévenu','Énergies résiduelles évacuées','Zone balisée']),
      (_tenant,'ELEC','Travail électrique',true,12,ARRAY['Intervenant habilité','Absence de tension contrôlée','Protections isolantes portées']),
      (_tenant,'CHAUD','Travail à chaud',false,12,ARRAY['Matières inflammables éloignées','Extincteur sur place','Surveillance après travaux prévue']),
      (_tenant,'HAUT','Travail en hauteur',false,12,ARRAY['Harnais et ancrages contrôlés','Zone au sol balisée']),
      (_tenant,'CONF','Espace confiné',true,12,ARRAY['Atmosphère mesurée','Ventilation en marche','Surveillant à l''extérieur','Moyens de secours prêts']);
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save_permit_settings',jsonb_build_object('enabled',_on,'second_person',_second));
  RETURN qerp_module_internal.eam_read_permits(_tenant,'{}');
END $f$;

CREATE FUNCTION qerp_module_internal.eam_save_permit_type(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _t public.eam_permit_types%ROWTYPE; _id uuid; _code text; _name text; _hours numeric; _list text[];
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','requires_isolation','max_hours','precautions','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _t FROM public.eam_permit_types t WHERE t.tenant_id=_tenant AND t.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Type de permis introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_t.version);
  END IF;
  _code:=upper(btrim(coalesce(qerp_module_internal.eam_text(_data,'code',10,_id IS NULL),_t.code)));
  IF _code !~ '^[A-Z0-9_]{1,10}$' THEN RAISE EXCEPTION 'Code du type : 1 à 10 lettres majuscules, chiffres ou tiret bas' USING ERRCODE='22023'; END IF;
  _name:=coalesce(qerp_module_internal.eam_text(_data,'name',100,_id IS NULL),_t.name);
  _hours:=CASE WHEN _data ? 'max_hours' THEN qerp_module_internal.eam_number(_data,'max_hours') ELSE _t.max_hours END;
  IF _hours IS NOT NULL AND (_hours<>trunc(_hours) OR _hours NOT BETWEEN 1 AND 720) THEN RAISE EXCEPTION 'Durée maximale : entre 1 et 720 heures, ou vide' USING ERRCODE='QG050'; END IF;
  IF _data ? 'precautions' THEN
    IF jsonb_typeof(_data->'precautions')<>'array' OR jsonb_array_length(_data->'precautions')>30 THEN RAISE EXCEPTION 'Précautions : une liste de 30 lignes au plus' USING ERRCODE='22023'; END IF;
    SELECT coalesce(array_agg(left(btrim(x.v),200) ORDER BY x.n),'{}') INTO _list FROM jsonb_array_elements_text(_data->'precautions') WITH ORDINALITY x(v,n) WHERE btrim(x.v)<>'';
  ELSE _list:=coalesce(_t.precautions,'{}'); END IF;
  IF EXISTS (SELECT 1 FROM public.eam_permit_types t WHERE t.tenant_id=_tenant AND t.code=_code AND t.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'Le code % est déjà pris',_code USING ERRCODE='QG050';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_permit_types(tenant_id,code,name,requires_isolation,max_hours,precautions,active)
    VALUES (_tenant,_code,_name,qerp_module_internal.eam_bool(_data,'requires_isolation',false),_hours,_list,qerp_module_internal.eam_bool(_data,'active',true)) RETURNING id INTO _id;
  ELSE
    UPDATE public.eam_permit_types SET code=_code,name=_name,requires_isolation=qerp_module_internal.eam_bool(_data,'requires_isolation',_t.requires_isolation),
      max_hours=_hours,precautions=_list,active=qerp_module_internal.eam_bool(_data,'active',_t.active),version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'reference',_id,'save_permit_type',_data-'expected_version');
  RETURN qerp_module_internal.eam_read_permits(_tenant,'{}');
END $f$;

CREATE FUNCTION qerp_module_internal.eam_set_permit_requirement(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _equipment uuid; _type uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','type_id']);
  _equipment:=qerp_module_internal.eam_uuid(_data,'equipment_id',true); _type:=qerp_module_internal.eam_uuid(_data,'type_id');
  IF _type IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.eam_permit_types t WHERE t.tenant_id=_tenant AND t.id=_type AND t.active) THEN
    RAISE EXCEPTION 'Type de permis introuvable ou inactif' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_technical_objects SET permit_type_id=_type,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND equipment_id=_equipment;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement non décrit dans la maintenance de la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_equipment,'permit_requirement',jsonb_build_object('type_id',_type));
  RETURN jsonb_build_object('equipment_id',_equipment,'permit_type_id',_type);
END $f$;

-- Cycle de vie -----------------------------------------------------------------------------------------------------

CREATE FUNCTION qerp_module_internal.eam_permit_preparer() RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public'
AS $f$ BEGIN
  IF public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN PERFORM qerp_module_internal.eam_require('maintenance.execute'); END IF;
END $f$;

CREATE FUNCTION qerp_module_internal.eam_lock_permit(_tenant uuid,_data jsonb,_states text[]) RETURNS public.eam_permits LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p public.eam_permits%ROWTYPE; _order uuid;
BEGIN
  -- Ordre puis permis, toujours dans cet ordre : la clôture de l'ordre prend les mêmes verrous.
  SELECT p.work_order_id INTO _order FROM public.eam_permits p WHERE p.tenant_id=_tenant AND p.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Permis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order FOR UPDATE;
  SELECT * INTO _p FROM public.eam_permits p WHERE p.tenant_id=_tenant AND p.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  PERFORM qerp_module_internal.eam_version(_data,_p.version);
  IF NOT _p.status=ANY(_states) THEN
    RAISE EXCEPTION 'Permis % : action impossible au statut « % »',_p.number,CASE _p.status WHEN 'draft' THEN 'en préparation' WHEN 'issued' THEN 'autorisé'
      WHEN 'closed' THEN 'clos' ELSE 'annulé' END USING ERRCODE='QG050';
  END IF;
  RETURN _p;
END $f$;

CREATE FUNCTION qerp_module_internal.eam_permit_done(_tenant uuid,_p public.eam_permits,_action text,_more jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$ BEGIN
  UPDATE public.eam_permits SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_p.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_p.work_order_id,_action,jsonb_build_object('permit',_p.number)||_more);
  RETURN jsonb_build_object('permit',qerp_module_internal.eam_permit_json(_tenant,_p.id));
END $f$;

CREATE FUNCTION qerp_module_internal.eam_save_permit(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p public.eam_permits%ROWTYPE; _w public.eam_work_orders%ROWTYPE; _t public.eam_permit_types%ROWTYPE; _new boolean:=_data->>'id' IS NULL;
  _x jsonb; _pre jsonb:='[]'; _seq integer:=0; _lock uuid; _keep uuid[]:='{}'; _hazards text;
BEGIN
  PERFORM qerp_module_internal.eam_permit_preparer();
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','work_order_id','type_id','hazards','precautions','points']);
  IF NOT qerp_module_internal.eam_permits_on(_tenant) THEN RAISE EXCEPTION 'Permis de travail non activés pour la société' USING ERRCODE='QG050'; END IF;
  _hazards:=qerp_module_internal.eam_text(_data,'hazards',2000,true);
  IF jsonb_typeof(coalesce(_data->'precautions','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'points','[]'))<>'array'
     OR jsonb_array_length(coalesce(_data->'precautions','[]'))>30 OR jsonb_array_length(coalesce(_data->'points','[]'))>50 THEN
    RAISE EXCEPTION 'Précautions (30 au plus) et points à couper (50 au plus) attendus en listes' USING ERRCODE='22023';
  END IF;
  FOR _x IN SELECT x FROM jsonb_array_elements(coalesce(_data->'precautions','[]')) x LOOP
    _pre:=_pre||jsonb_build_object('label',qerp_module_internal.eam_text(_x,'label',200,true),'done',qerp_module_internal.eam_bool(_x,'done',false));
  END LOOP;
  IF _new THEN
    SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'work_order_id',true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF _w.status NOT IN ('draft','released','in_progress') THEN RAISE EXCEPTION 'Ordre % terminé ou annulé : plus de permis à préparer',_w.number USING ERRCODE='QG050'; END IF;
    SELECT * INTO _t FROM public.eam_permit_types t WHERE t.tenant_id=_tenant AND t.id=qerp_module_internal.eam_uuid(_data,'type_id',true) AND t.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Type de permis introuvable ou inactif' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_permits(tenant_id,number,work_order_id,type_id,requires_isolation,hazards,precautions,prepared_by,prepared_by_name)
    VALUES (_tenant,qerp_module_internal.eam_next_number(_tenant,'eam_permit'),_w.id,_t.id,_t.requires_isolation,_hazards,_pre,auth.uid(),qerp_module_internal.eam_actor_name())
    RETURNING * INTO _p;
  ELSE
    IF _data ? 'type_id' OR _data ? 'work_order_id' THEN RAISE EXCEPTION 'Le type et l''ordre d''un permis ne changent plus : annulez-le et préparez-en un autre' USING ERRCODE='QG050'; END IF;
    _p:=qerp_module_internal.eam_lock_permit(_tenant,_data,ARRAY['draft']);
    -- L'auteur est le dernier à avoir préparé : c'est lui que la deuxième personne contrôle.
    UPDATE public.eam_permits SET hazards=_hazards,precautions=_pre,prepared_by=auth.uid(),prepared_by_name=qerp_module_internal.eam_actor_name() WHERE tenant_id=_tenant AND id=_p.id;
  END IF;
  FOR _x IN SELECT x FROM jsonb_array_elements(coalesce(_data->'points','[]')) x LOOP
    PERFORM qerp_module_internal.eam_only(_x,ARRAY['id','energy','point']);
    _seq:=_seq+1; _lock:=qerp_module_internal.eam_uuid(_x,'id');
    IF _lock IS NULL THEN
      INSERT INTO public.eam_permit_locks(tenant_id,permit_id,seq,energy,point) VALUES (_tenant,_p.id,_seq,
        qerp_module_internal.eam_choice(_x,'energy',ARRAY['electrical','hydraulic','pneumatic','mechanical','thermal','chemical','other'],NULL),
        qerp_module_internal.eam_text(_x,'point',200,true)) RETURNING id INTO _lock;
    ELSE
      -- Un point déjà cadenassé garde son libellé : il décrit ce qui est posé sur le terrain.
      UPDATE public.eam_permit_locks l SET seq=_seq,
          energy=CASE WHEN l.applied_at IS NULL THEN qerp_module_internal.eam_choice(_x,'energy',ARRAY['electrical','hydraulic','pneumatic','mechanical','thermal','chemical','other'],l.energy) ELSE l.energy END,
          point=CASE WHEN l.applied_at IS NULL THEN qerp_module_internal.eam_text(_x,'point',200,true) ELSE l.point END
       WHERE l.tenant_id=_tenant AND l.permit_id=_p.id AND l.id=_lock;
      IF NOT FOUND THEN RAISE EXCEPTION 'Point à couper étranger au permis %',_p.number USING ERRCODE='QG050'; END IF;
    END IF;
    _keep:=_keep||_lock;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id AND l.applied_at IS NOT NULL AND NOT l.id=ANY(_keep)) THEN
    RAISE EXCEPTION 'Permis % : un point cadenassé ne se retire pas de la liste, retirez d''abord son cadenas',_p.number USING ERRCODE='QG050';
  END IF;
  DELETE FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id AND NOT l.id=ANY(_keep);
  RETURN qerp_module_internal.eam_permit_done(_tenant,_p,CASE WHEN _new THEN 'permit_create' ELSE 'permit_update' END);
END $f$;

-- Pose, contrôle et retrait d'un cadenas.
CREATE FUNCTION qerp_module_internal.eam_permit_lock_step(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p public.eam_permits%ROWTYPE; _l public.eam_permit_locks%ROWTYPE; _step text; _number text; _reason text; _other text;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','lock_id','step','lock_number','reason']);
  _step:=qerp_module_internal.eam_choice(_data,'step',ARRAY['apply','verify','remove'],NULL);
  -- Le responsable qui autorise peut retirer un cadenas à la place de l'absent, avec un motif.
  IF _step<>'remove' OR public.has_permission(auth.uid(),'maintenance.permit_issue') IS NOT TRUE THEN PERFORM qerp_module_internal.eam_require('maintenance.execute'); END IF;
  _p:=qerp_module_internal.eam_lock_permit(_tenant,_data,CASE _step WHEN 'remove' THEN ARRAY['draft','issued'] ELSE ARRAY['draft'] END);
  SELECT * INTO _l FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id AND l.id=qerp_module_internal.eam_uuid(_data,'lock_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Point à couper étranger au permis %',_p.number USING ERRCODE='QG050'; END IF;
  IF _step='apply' THEN
    IF _l.applied_at IS NOT NULL AND _l.removed_at IS NULL THEN RAISE EXCEPTION 'Point % : cadenas déjà posé',_l.seq USING ERRCODE='QG050'; END IF;
    _number:=qerp_module_internal.eam_text(_data,'lock_number',60,true);
    SELECT p.number INTO _other FROM public.eam_permit_locks x JOIN public.eam_permits p ON p.tenant_id=x.tenant_id AND p.id=x.permit_id
     WHERE x.tenant_id=_tenant AND upper(btrim(x.lock_number))=upper(_number) AND x.applied_at IS NOT NULL AND x.removed_at IS NULL LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'Le cadenas % est déjà posé sur le permis %',_number,_other USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_permit_locks SET lock_number=_number,applied_by=auth.uid(),applied_by_name=qerp_module_internal.eam_actor_name(),applied_at=now(),
      verified_by=NULL,verified_by_name=NULL,verified_at=NULL,removed_by=NULL,removed_by_name=NULL,removed_at=NULL,remove_reason=NULL WHERE tenant_id=_tenant AND id=_l.id;
  ELSIF _l.applied_at IS NULL OR _l.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Point % : posez d''abord le cadenas',_l.seq USING ERRCODE='QG050';
  ELSIF _step='verify' THEN
    IF _l.verified_at IS NOT NULL THEN RAISE EXCEPTION 'Point % : absence d''énergie déjà vérifiée',_l.seq USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_permit_locks SET verified_by=auth.uid(),verified_by_name=qerp_module_internal.eam_actor_name(),verified_at=now() WHERE tenant_id=_tenant AND id=_l.id;
  ELSE
    _reason:=qerp_module_internal.eam_text(_data,'reason',500);
    IF _l.applied_by<>auth.uid() THEN
      IF public.has_permission(auth.uid(),'maintenance.permit_issue') IS NOT TRUE THEN
        RAISE EXCEPTION 'Point % : seul % retire son cadenas, ou un responsable qui autorise les permis',_l.seq,_l.applied_by_name USING ERRCODE='42501';
      END IF;
      IF _reason IS NULL THEN RAISE EXCEPTION 'Cadenas posé par % : indiquez pourquoi vous le retirez à sa place',_l.applied_by_name USING ERRCODE='QG050'; END IF;
    END IF;
    UPDATE public.eam_permit_locks SET removed_by=auth.uid(),removed_by_name=qerp_module_internal.eam_actor_name(),removed_at=now(),remove_reason=_reason WHERE tenant_id=_tenant AND id=_l.id;
  END IF;
  RETURN qerp_module_internal.eam_permit_done(_tenant,_p,'permit_lock_'||_step,jsonb_strip_nulls(jsonb_build_object('point',_l.point,'lock',coalesce(_number,_l.lock_number),'reason',_reason)));
END $f$;

CREATE FUNCTION qerp_module_internal.eam_permit_until(_data jsonb,_hours integer) RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _to timestamptz; _text text:=qerp_module_internal.eam_text(_data,'valid_to',40,true);
BEGIN
  BEGIN _to:=_text::timestamptz; EXCEPTION WHEN others THEN RAISE EXCEPTION 'Date et heure invalides : valid_to' USING ERRCODE='22023'; END;
  IF _to<=now() THEN RAISE EXCEPTION 'La fin de validité doit être dans le futur' USING ERRCODE='QG050'; END IF;
  IF _hours IS NOT NULL AND _to>now()+make_interval(hours=>_hours)+interval '1 minute' THEN
    RAISE EXCEPTION 'Durée trop longue : % heures au plus pour ce type de permis',_hours USING ERRCODE='QG050';
  END IF;
  RETURN _to;
END $f$;

CREATE FUNCTION qerp_module_internal.eam_issue_permit(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p public.eam_permits%ROWTYPE; _hours integer; _to timestamptz; _status text; _list text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.permit_issue');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','valid_to']);
  -- Au statut « autorisé », la même action prolonge le permis (relève de poste) sous les mêmes contrôles.
  _p:=qerp_module_internal.eam_lock_permit(_tenant,_data,ARRAY['draft','issued']);
  SELECT w.status INTO _status FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_p.work_order_id;
  IF _status NOT IN ('released','in_progress') THEN RAISE EXCEPTION 'Permis % : libérez d''abord l''ordre de travail',_p.number USING ERRCODE='QG050'; END IF;
  IF _p.prepared_by=auth.uid() AND coalesce((SELECT s.second_person FROM public.eam_permit_settings s WHERE s.tenant_id=_tenant),true) THEN
    RAISE EXCEPTION 'Séparation des tâches : la personne qui a préparé le permis % ne peut pas l''autoriser',_p.number USING ERRCODE='QG050';
  END IF;
  SELECT string_agg(x->>'label',', ') INTO _list FROM jsonb_array_elements(_p.precautions) x WHERE NOT (x->>'done')::boolean;
  IF _list IS NOT NULL THEN RAISE EXCEPTION 'Permis % : précautions non confirmées (%)',_p.number,_list USING ERRCODE='QG050'; END IF;
  IF _p.requires_isolation AND NOT EXISTS (SELECT 1 FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id) THEN
    RAISE EXCEPTION 'Permis % : ce type exige au moins un point à couper et à cadenasser',_p.number USING ERRCODE='QG050';
  END IF;
  SELECT string_agg(l.seq::text,', ' ORDER BY l.seq) INTO _list FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id
    AND (l.verified_at IS NULL OR l.removed_at IS NOT NULL);
  IF _list IS NOT NULL THEN RAISE EXCEPTION 'Permis % : cadenas à poser et absence d''énergie à vérifier (point %)',_p.number,_list USING ERRCODE='QG050'; END IF;
  SELECT t.max_hours INTO _hours FROM public.eam_permit_types t WHERE t.tenant_id=_tenant AND t.id=_p.type_id;
  _to:=qerp_module_internal.eam_permit_until(_data,_hours);
  UPDATE public.eam_permits SET status='issued',issued_at=coalesce(issued_at,now()),issued_by=auth.uid(),issued_by_name=qerp_module_internal.eam_actor_name(),valid_to=_to
   WHERE tenant_id=_tenant AND id=_p.id;
  RETURN qerp_module_internal.eam_permit_done(_tenant,_p,CASE _p.status WHEN 'draft' THEN 'permit_issue' ELSE 'permit_extend' END,jsonb_build_object('valid_to',_to));
END $f$;

CREATE FUNCTION qerp_module_internal.eam_end_permit(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _p public.eam_permits%ROWTYPE; _note text; _list text;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','note']);
  _p:=qerp_module_internal.eam_lock_permit(_tenant,_data,ARRAY['draft','issued']);
  IF _p.status='issued' THEN PERFORM qerp_module_internal.eam_require('maintenance.permit_issue'); ELSE PERFORM qerp_module_internal.eam_permit_preparer(); END IF;
  -- Un permis jamais autorisé s'annule avec un motif ; un permis autorisé se clôt.
  _note:=qerp_module_internal.eam_text(_data,'note',1000,_p.status='draft');
  SELECT string_agg(l.seq::text,', ' ORDER BY l.seq) INTO _list FROM public.eam_permit_locks l WHERE l.tenant_id=_tenant AND l.permit_id=_p.id
    AND l.applied_at IS NOT NULL AND l.removed_at IS NULL;
  IF _list IS NOT NULL THEN RAISE EXCEPTION 'Permis % : retirez d''abord les cadenas (point %)',_p.number,_list USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_permits SET status=CASE _p.status WHEN 'issued' THEN 'closed' ELSE 'cancelled' END,closed_at=now(),
    closed_by_name=qerp_module_internal.eam_actor_name(),close_note=_note WHERE tenant_id=_tenant AND id=_p.id;
  RETURN qerp_module_internal.eam_permit_done(_tenant,_p,CASE _p.status WHEN 'issued' THEN 'permit_close' ELSE 'permit_cancel' END,jsonb_strip_nulls(jsonb_build_object('note',_note)));
END $f$;

-- Garde-fous, quel que soit le chemin -------------------------------------------------------------------------------

CREATE FUNCTION qerp_module_internal.eam_permit_before_start() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _why text;
BEGIN
  IF NEW.started_at IS NOT NULL AND OLD.started_at IS NULL THEN
    _why:=qerp_module_internal.eam_permit_blocker(NEW.tenant_id,NEW.work_order_id);
    IF _why IS NOT NULL THEN RAISE EXCEPTION 'Travail interdit : %',_why USING ERRCODE='QG050'; END IF;
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER trg_eam_permit_before_start BEFORE UPDATE OF started_at ON public.eam_work_order_operations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_permit_before_start();

-- Le temps se saisit souvent après coup : il faut qu'un permis autorisé ait couvert le jour des travaux.
CREATE FUNCTION qerp_module_internal.eam_permit_before_time() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _missing text;
BEGIN
  IF NEW.reversal_of IS NOT NULL OR coalesce(NEW.hours,0)<=0 OR NOT EXISTS (SELECT 1 FROM public.eam_permit_settings s
      WHERE s.tenant_id=NEW.tenant_id AND s.enabled AND NEW.work_date>=s.enabled_on) THEN RETURN NEW; END IF;
  SELECT string_agg(DISTINCT t.name,', ') INTO _missing FROM public.eam_permit_types t WHERE t.tenant_id=NEW.tenant_id
    AND (t.id IN (SELECT o.permit_type_id FROM public.eam_work_orders w JOIN public.eam_technical_objects o ON o.tenant_id=w.tenant_id AND o.equipment_id=w.equipment_id
            WHERE w.tenant_id=NEW.tenant_id AND w.id=NEW.work_order_id AND t.active)
      OR t.id IN (SELECT p.type_id FROM public.eam_permits p WHERE p.tenant_id=NEW.tenant_id AND p.work_order_id=NEW.work_order_id AND p.status<>'cancelled'))
    AND NOT EXISTS (SELECT 1 FROM public.eam_permits p WHERE p.tenant_id=NEW.tenant_id AND p.work_order_id=NEW.work_order_id AND p.type_id=t.id
      AND p.status IN ('issued','closed') AND p.issued_at::date<=NEW.work_date AND least(p.valid_to,coalesce(p.closed_at,p.valid_to))::date>=NEW.work_date);
  IF _missing IS NOT NULL THEN
    RAISE EXCEPTION 'Travail interdit : aucun permis autorisé « % » ne couvre le %',_missing,to_char(NEW.work_date,'DD/MM/YYYY') USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER trg_eam_permit_before_time BEFORE INSERT ON public.eam_confirmations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_permit_before_time();

CREATE FUNCTION qerp_module_internal.eam_permit_order_end() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog','public'
AS $f$
DECLARE _list text;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('technically_closed','cancelled') THEN
    SELECT string_agg(p.number,', ' ORDER BY p.number) INTO _list FROM public.eam_permits p WHERE p.tenant_id=NEW.tenant_id AND p.work_order_id=NEW.id
      AND (p.status='issued' OR (p.status='draft' AND EXISTS (SELECT 1 FROM public.eam_permit_locks l WHERE l.tenant_id=p.tenant_id AND l.permit_id=p.id
        AND l.applied_at IS NOT NULL AND l.removed_at IS NULL)));
    IF _list IS NOT NULL THEN RAISE EXCEPTION 'Ordre % : retirez les cadenas et clôturez d''abord le permis %',NEW.number,_list USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_permits SET status='cancelled',closed_at=now(),closed_by_name=qerp_module_internal.eam_actor_name(),
      close_note='Ordre terminé ou annulé sans utiliser ce permis',version=version+1,updated_at=now()
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status='draft';
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER trg_eam_permit_order_end BEFORE UPDATE OF status ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_permit_order_end();

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_permits','eam_read_permits',true),('save_permit_settings','eam_save_permit_settings',false),('save_permit_type','eam_save_permit_type',false),
  ('set_permit_requirement','eam_set_permit_requirement',false),('save_permit','eam_save_permit',false),('permit_lock_step','eam_permit_lock_step',false),
  ('issue_permit','eam_issue_permit',false),('end_permit','eam_end_permit',false);

SELECT public.install_tenant_isolation_triggers();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
