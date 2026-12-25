-- V487 — Maintenance, lot H : fiabilité (criticité calculée, pièces critiques, mode de détection, coût sur valeur
-- de remplacement, objectifs des indicateurs).
--
-- Criticité : la société décrit ses classes de conséquence ; l'équipement prend le niveau le plus haut de ses réponses.
--   Un équipement non évalué garde sa criticité choisie à la main. Un équipement évalué ne la change que par une évaluation.
-- Défaillance : le symptôme dit comment la panne se voit, le dommage dit le mécanisme, la cause dit l'origine. Il manquait
--   le mode de détection ; aucun second catalogue de modes ou de mécanismes n'est créé.
-- Pièces critiques : marquées sur l'article ; seuils et stock restent ceux du module Stocks (lecture seule ici).
-- Aucun objectif, aucune classe et aucune valeur n'est rempli d'avance.

ALTER TABLE public.eam_references DROP CONSTRAINT eam_references_kind_check;
ALTER TABLE public.eam_references ADD CONSTRAINT eam_references_kind_check
  CHECK (kind IN ('symptom','cause','rejection_reason','postponement_reason','damage','object_part','detection'));

ALTER TABLE public.eam_notifications ADD COLUMN detection_id uuid,
  ADD CONSTRAINT eam_notifications_tenant_id_detection_id_fkey FOREIGN KEY (tenant_id,detection_id) REFERENCES public.eam_references(tenant_id,id);
CREATE INDEX eam_notifications_detection_idx ON public.eam_notifications(tenant_id,detection_id) WHERE detection_id IS NOT NULL;

ALTER TABLE public.eam_technical_objects ADD COLUMN replacement_value numeric, ADD COLUMN replacement_value_on date,
  ADD CONSTRAINT eam_technical_objects_replacement_check
    CHECK ((replacement_value IS NULL)=(replacement_value_on IS NULL) AND (replacement_value IS NULL OR replacement_value>0));

-- Une ligne par société ; sans ligne, les quatre conséquences sont évaluées et aucun objectif n'existe.
CREATE TABLE public.eam_reliability_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  criteria jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(criteria)='object'),
  targets jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(targets)='object'),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.eam_criticality_assessments (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  safety text CHECK (safety IN ('low','medium','high')),
  environment text CHECK (environment IN ('low','medium','high')),
  production text CHECK (production IN ('low','medium','high')),
  cost text CHECK (cost IN ('low','medium','high')),
  -- Le niveau le plus haut des réponses : une conséquence grave n'est pas compensée par trois faibles.
  criticality text NOT NULL GENERATED ALWAYS AS (CASE
    WHEN 'high' IN (coalesce(safety,''),coalesce(environment,''),coalesce(production,''),coalesce(cost,'')) THEN 'high'
    WHEN 'medium' IN (coalesce(safety,''),coalesce(environment,''),coalesce(production,''),coalesce(cost,'')) THEN 'medium'
    ELSE 'low' END) STORED,
  note text CHECK (length(note)<=1000),
  assessed_by uuid,
  assessed_by_name text,
  assessed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,equipment_id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.eam_technical_objects(tenant_id,equipment_id) ON DELETE CASCADE,
  CHECK (num_nonnulls(safety,environment,production,cost)>0)
);

CREATE TABLE public.eam_critical_parts (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (btrim(reason)<>'' AND length(reason)<=500),
  marked_by uuid,
  marked_by_name text,
  marked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,item_id)
);
CREATE INDEX eam_critical_parts_item ON public.eam_critical_parts(item_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_reliability_settings','eam_criticality_assessments','eam_critical_parts'] LOOP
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

-- ─── Criticité ───

-- Saisie, import ou autre écriture : la criticité d'un équipement évalué suit son évaluation.
CREATE FUNCTION qerp_module_internal.eam_guard_assessed_criticality() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _level text;
BEGIN
  SELECT a.criticality INTO _level FROM public.eam_criticality_assessments a WHERE a.tenant_id=NEW.tenant_id AND a.equipment_id=NEW.equipment_id;
  IF _level IS NOT NULL AND NEW.criticality<>_level THEN
    RAISE EXCEPTION 'Criticité évaluée : refaites l''évaluation de l''équipement pour la changer' USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_eam_guard_assessed_criticality BEFORE UPDATE OF criticality ON public.eam_technical_objects
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_assessed_criticality();

CREATE FUNCTION qerp_module_internal.eam_reliability_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT jsonb_build_object('version',coalesce((SELECT s.version FROM public.eam_reliability_settings s WHERE s.tenant_id=_tenant),0),
    'targets',coalesce((SELECT s.targets FROM public.eam_reliability_settings s WHERE s.tenant_id=_tenant),'{}'),
    'criteria',(SELECT jsonb_object_agg(d.code,jsonb_build_object('active',true,'low',NULL,'medium',NULL,'high',NULL)
        ||coalesce((SELECT s.criteria->d.code FROM public.eam_reliability_settings s WHERE s.tenant_id=_tenant),'{}'))
      FROM unnest(ARRAY['safety','environment','production','cost']) d(code)))
$function$;

CREATE FUNCTION qerp_module_internal.eam_read_reliability_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN qerp_module_internal.eam_reliability_settings_of(_tenant);
END $function$;

CREATE FUNCTION qerp_module_internal.eam_save_reliability_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _old public.eam_reliability_settings%ROWTYPE; _criteria jsonb; _targets jsonb; _k text; _v jsonb; _n numeric; _active integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['expected_version','criteria','targets']);
  SELECT * INTO _old FROM public.eam_reliability_settings s WHERE s.tenant_id=_tenant FOR UPDATE;
  PERFORM qerp_module_internal.eam_version(_data,coalesce(_old.version,0));
  _criteria:=coalesce(_old.criteria,'{}'); _targets:=coalesce(_old.targets,'{}');
  IF _data ? 'criteria' THEN
    IF jsonb_typeof(_data->'criteria')<>'object' THEN RAISE EXCEPTION 'Classes de conséquence attendues' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_data->'criteria',ARRAY['safety','environment','production','cost']);
    FOR _k,_v IN SELECT * FROM jsonb_each(_data->'criteria') LOOP
      IF jsonb_typeof(_v)<>'object' THEN RAISE EXCEPTION 'Classe de conséquence invalide : %',_k USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_v,ARRAY['active','low','medium','high']);
      _criteria:=_criteria||jsonb_build_object(_k,jsonb_build_object('active',qerp_module_internal.eam_bool(_v,'active',true),
        'low',qerp_module_internal.eam_text(_v,'low',300),'medium',qerp_module_internal.eam_text(_v,'medium',300),
        'high',qerp_module_internal.eam_text(_v,'high',300)));
    END LOOP;
    SELECT count(*) INTO _active FROM unnest(ARRAY['safety','environment','production','cost']) d(code)
     WHERE coalesce((_criteria->d.code->>'active')::boolean,true);
    IF _active=0 THEN RAISE EXCEPTION 'Gardez au moins une conséquence à évaluer' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _data ? 'targets' THEN
    IF jsonb_typeof(_data->'targets')<>'object' THEN RAISE EXCEPTION 'Objectifs attendus' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_data->'targets',
      ARRAY['compliance','availability','schedule','planned_work','backlog_weeks','cost_ratio']);
    FOR _k IN SELECT jsonb_object_keys(_data->'targets') LOOP
      _n:=qerp_module_internal.eam_number(_data->'targets',_k);
      IF _n<=0 OR (_k NOT IN ('backlog_weeks','cost_ratio') AND _n>100) OR _n>1000 THEN
        RAISE EXCEPTION 'Objectif hors limites : plus de 0, et 100 au plus pour un pourcentage' USING ERRCODE='QG050';
      END IF;
      _targets:=CASE WHEN _n IS NULL THEN _targets-_k ELSE _targets||jsonb_build_object(_k,_n) END;
    END LOOP;
  END IF;
  INSERT INTO public.eam_reliability_settings(tenant_id,criteria,targets,updated_by) VALUES (_tenant,_criteria,_targets,auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET criteria=excluded.criteria,targets=excluded.targets,updated_by=excluded.updated_by,
    version=eam_reliability_settings.version+1,updated_at=now();
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'reliability_settings',_data-'expected_version');
  RETURN qerp_module_internal.eam_reliability_settings_of(_tenant);
END $function$;

CREATE FUNCTION qerp_module_internal.eam_assess_criticality(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _eq uuid; _o public.eam_technical_objects%ROWTYPE; _set jsonb; _k text; _v jsonb:='{}'; _level text; _label text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','safety','environment','production','cost','note','clear']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  SELECT * INTO _o FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement non décrit en maintenance dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_o.version);
  IF qerp_module_internal.eam_bool(_data,'clear',false) THEN
    -- Retour au choix manuel : le dernier niveau reste.
    DELETE FROM public.eam_criticality_assessments a WHERE a.tenant_id=_tenant AND a.equipment_id=_eq;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cet équipement n''a pas d''évaluation' USING ERRCODE='QG050'; END IF;
    _level:=_o.criticality;
  ELSE
    _set:=qerp_module_internal.eam_reliability_settings_of(_tenant)->'criteria';
    FOREACH _k IN ARRAY ARRAY['safety','environment','production','cost'] LOOP
      _label:=CASE _k WHEN 'safety' THEN 'sécurité' WHEN 'environment' THEN 'environnement' WHEN 'production' THEN 'production' ELSE 'coût' END;
      IF (_set->_k->>'active')::boolean THEN
        IF _data->>_k IS NULL THEN RAISE EXCEPTION 'Évaluez la conséquence « % »',_label USING ERRCODE='QG050'; END IF;
        _v:=_v||jsonb_build_object(_k,qerp_module_internal.eam_choice(_data,_k,ARRAY['low','medium','high'],NULL));
      ELSIF _data->>_k IS NOT NULL THEN
        RAISE EXCEPTION 'La conséquence « % » n''est pas évaluée dans cette société',_label USING ERRCODE='QG050';
      END IF;
    END LOOP;
    INSERT INTO public.eam_criticality_assessments(tenant_id,equipment_id,safety,environment,production,cost,note,assessed_by,assessed_by_name)
    VALUES (_tenant,_eq,_v->>'safety',_v->>'environment',_v->>'production',_v->>'cost',qerp_module_internal.eam_text(_data,'note',1000),
      auth.uid(),qerp_module_internal.eam_actor_name())
    ON CONFLICT (tenant_id,equipment_id) DO UPDATE SET safety=excluded.safety,environment=excluded.environment,production=excluded.production,
      cost=excluded.cost,note=excluded.note,assessed_by=excluded.assessed_by,assessed_by_name=excluded.assessed_by_name,assessed_at=now()
    RETURNING criticality INTO _level;
  END IF;
  UPDATE public.eam_technical_objects SET criticality=_level,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND equipment_id=_eq;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,CASE WHEN _v='{}' THEN 'clear_criticality' ELSE 'assess_criticality' END,
    _v||jsonb_build_object('previous',_o.criticality,'criticality',_level,'note',_data->'note'));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_eq);
END $function$;

CREATE FUNCTION qerp_module_internal.eam_set_replacement_value(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _eq uuid; _o public.eam_technical_objects%ROWTYPE; _value numeric; _on date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','value','value_on']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  SELECT * INTO _o FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement non décrit en maintenance dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_o.version);
  _value:=qerp_module_internal.eam_number(_data,'value');
  IF _value<=0 THEN RAISE EXCEPTION 'La valeur de remplacement est supérieure à zéro' USING ERRCODE='QG050'; END IF;
  _on:=CASE WHEN _value IS NOT NULL THEN qerp_module_internal.eam_date(_data,'value_on',CURRENT_DATE) END;
  IF _on>CURRENT_DATE THEN RAISE EXCEPTION 'La date de la valeur ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_technical_objects SET replacement_value=_value,replacement_value_on=_on,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND equipment_id=_eq;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,'replacement_value',
    jsonb_build_object('previous',_o.replacement_value,'value',_value,'value_on',_on));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_eq);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_equipment_detail(_tenant uuid, _id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE r jsonb; _money boolean:=public.has_permission(auth.uid(),'maintenance.reports') IS TRUE
  OR public.has_permission(auth.uid(),'maintenance.master_data') IS TRUE;
BEGIN
  SELECT jsonb_build_object(
    'equipment',(SELECT x FROM jsonb_array_elements(qerp_module_internal.eam_equipment_json(_tenant)) x WHERE x->>'id'=_id::text),
    'object',(SELECT to_jsonb(o)-'tenant_id'-CASE WHEN _money THEN '{}'::text[] ELSE ARRAY['replacement_value'] END||jsonb_build_object('class_code',c.code,'class_name',c.name)
              FROM public.eam_technical_objects o LEFT JOIN public.eam_classes c ON c.tenant_id=o.tenant_id AND c.id=o.class_id
              WHERE o.tenant_id=_tenant AND o.equipment_id=_id),
    'assessment',(SELECT to_jsonb(a)-'tenant_id' FROM public.eam_criticality_assessments a WHERE a.tenant_id=_tenant AND a.equipment_id=_id),
    'characteristics',coalesce((SELECT jsonb_agg(jsonb_build_object('characteristic_id',c.id,'code',c.code,'label',c.label,'unit',c.unit,
        'data_type',c.data_type,'value',v.value) ORDER BY c.code)
      FROM public.eam_object_values v JOIN public.eam_characteristics c ON c.tenant_id=v.tenant_id AND c.id=v.characteristic_id
      WHERE v.tenant_id=_tenant AND v.equipment_id=_id),'[]'),
    'installations',coalesce((SELECT jsonb_agg(to_jsonb(i)-'tenant_id'||jsonb_build_object('location_code',l.code,'location_name',l.name,
        'parent_code',p.code,'parent_name',p.name) ORDER BY i.installed_at DESC)
      FROM public.eam_installations i LEFT JOIN public.eam_functional_locations l ON l.tenant_id=i.tenant_id AND l.id=i.functional_location_id
      LEFT JOIN public.inventory_equipment p ON p.tenant_id=i.tenant_id AND p.id=i.parent_equipment_id
      WHERE i.tenant_id=_tenant AND i.equipment_id=_id),'[]'),
    'children',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'code',e.code,'name',e.name) ORDER BY e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      WHERE o.tenant_id=_tenant AND o.parent_equipment_id=_id),'[]'),
    'bom',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',b.item_id,'item_code',i.code,'item_name',i.name,'unit',i.unit,
        'quantity',b.quantity,'note',b.note) ORDER BY i.code)
      FROM public.eam_equipment_bom b JOIN public.items i ON i.id=b.item_id WHERE b.tenant_id=_tenant AND b.equipment_id=_id),'[]'),
    'task_lists',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'code',t.code,'revision',t.revision,'name',t.name,'status',t.status,'kind',t.kind)
        ORDER BY t.code,t.revision)
      FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.status='released'
        AND (t.equipment_id=_id OR (t.kind='generic' AND (t.class_id IS NULL OR t.class_id=(SELECT o.class_id FROM public.eam_technical_objects o
             WHERE o.tenant_id=_tenant AND o.equipment_id=_id))))),'[]'),
    'custody',coalesce((SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'occurred_on',h.occurred_on,
        'holder',h.holder,'location',h.location,'condition',h.condition,'reason',h.reason,'actor_name',h.actor_name) ORDER BY h.version DESC)
      FROM public.inventory_equipment_events h WHERE h.tenant_id=_tenant AND h.equipment_id=_id),'[]'),
    'notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id) ORDER BY n.reported_at DESC)
      FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_id),'[]'),
    'orders',coalesce((SELECT jsonb_agg(o) FROM jsonb_array_elements(qerp_module_internal.eam_order_summary(_tenant)) o
      WHERE o->>'equipment_id'=_id::text),'[]'),
    'attachments',(SELECT count(*) FROM public.document_attachments a WHERE a.tenant_id=_tenant AND a.doc_type='eam_equipment'
      AND a.doc_id=_id AND a.deleted_at IS NULL),
    'events',coalesce((SELECT jsonb_agg(CASE WHEN v.action='replacement_value' AND NOT _money THEN to_jsonb(v)-'tenant_id'-'data' ELSE to_jsonb(v)-'tenant_id' END ORDER BY v.seq DESC) FROM public.eam_events v
      WHERE v.tenant_id=_tenant AND v.object_type IN ('object','installation') AND v.object_id=_id),'[]'))
  INTO r;
  IF r->'equipment' IS NULL OR r->'equipment'='null'::jsonb THEN
    RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  RETURN r;
END $function$;

-- ─── Mode de détection d'une défaillance ───

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_reference(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; _row public.eam_references%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','kind','code','label','active','comment_required']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_references(tenant_id,kind,code,label,active,comment_required)
    VALUES (_tenant,qerp_module_internal.eam_choice(_data,'kind',
              ARRAY['symptom','cause','rejection_reason','postponement_reason','damage','object_part','detection'],NULL),
            qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'label',200,true),
            qerp_module_internal.eam_bool(_data,'active',true),qerp_module_internal.eam_bool(_data,'comment_required',false))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Référence introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'kind' AND qerp_module_internal.eam_text(_data,'kind',40)<>_row.kind)
       OR (_data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code)) THEN
      RAISE EXCEPTION 'Le type et le code d''une référence ne changent pas : désactivez-la et créez-en une autre' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_references SET label=qerp_module_internal.eam_text(_data,'label',200,true),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),
      comment_required=qerp_module_internal.eam_bool(_data,'comment_required',_row.comment_required),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'reference',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('kind',_row.kind,'code',_row.code,'label',_row.label,'active',_row.active,'comment_required',_row.comment_required));
  RETURN jsonb_build_object('reference',to_jsonb(_row)-'tenant_id');
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_reference(_tenant uuid, _id uuid, _kind text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF _id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id AND r.kind=_kind AND r.active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Référence % inconnue ou inactive dans la société',
      CASE _kind WHEN 'symptom' THEN 'de symptôme' WHEN 'cause' THEN 'de cause' WHEN 'detection' THEN 'de mode de détection' ELSE 'de motif' END USING ERRCODE='QG050';
  END IF;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_qualify_failure(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _n public.eam_notifications%ROWTYPE; _breakdown boolean; _start timestamptz; _end timestamptz;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','damage_id','object_part_id','cause_id','detection_id','breakdown',
    'breakdown_start','breakdown_end']);
  IF public.has_permission(auth.uid(),'maintenance.execute') IS NOT TRUE AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require('maintenance.execute');
  END IF;
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status='rejected' THEN RAISE EXCEPTION 'Avis rejeté : pas de qualification' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.financially_closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Ordre clôturé financièrement : la qualification est figée' USING ERRCODE='QG050';
  END IF;
  _breakdown:=qerp_module_internal.eam_bool(_data,'breakdown',_n.breakdown);
  _start:=CASE WHEN _data ? 'breakdown_start' THEN qerp_module_internal.eam_moment(_data,'breakdown_start') ELSE _n.breakdown_start END;
  _end:=CASE WHEN _data ? 'breakdown_end' THEN (CASE WHEN _data->>'breakdown_end' IS NULL THEN NULL ELSE qerp_module_internal.eam_moment(_data,'breakdown_end') END)
    ELSE _n.breakdown_end END;
  IF NOT _breakdown THEN _start:=NULL; _end:=NULL; END IF;
  IF _breakdown AND _start IS NULL THEN RAISE EXCEPTION 'Panne : début de l''arrêt de l''équipement requis' USING ERRCODE='QG050'; END IF;
  IF _end IS NOT NULL AND _end<_start THEN RAISE EXCEPTION 'Fin de panne antérieure à son début' USING ERRCODE='QG050'; END IF;
  IF _start>now() OR _end>now() THEN RAISE EXCEPTION 'Début et fin de panne ne peuvent pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- Deux pannes déclarées du même équipement ne se chevauchent pas : l'indisponibilité ne serait plus comptée une fois.
  IF _breakdown AND EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_n.equipment_id AND o.id<>_n.id
      AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
        && tstzrange(_start,coalesce(_end,'infinity'))) THEN
    RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_notifications SET
    damage_id=CASE WHEN _data ? 'damage_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'damage_id'),'damage') ELSE damage_id END,
    object_part_id=CASE WHEN _data ? 'object_part_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'object_part_id'),'object_part') ELSE object_part_id END,
    cause_id=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE cause_id END,
    detection_id=CASE WHEN _data ? 'detection_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'detection_id'),'detection') ELSE detection_id END,
    breakdown=_breakdown,breakdown_start=_start,breakdown_end=_end,version=version+1,updated_at=now() WHERE id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'qualify_failure',_data-'expected_version'-'id');
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_update_notification(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _n public.eam_notifications%ROWTYPE; _type public.eam_notification_types%ROWTYPE; _priority text; _observed timestamptz;
  _delay public.eam_priority_delays%ROWTYPE; _old public.eam_priority_delays%ROWTYPE; _failure jsonb; _equipment uuid; _location uuid;
  _start date; _end date; _with_order boolean;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','title','description','priority','observed_at','symptom_id','type_id',
    'equipment_id','desired_start','desired_end','damage_id','object_part_id','cause_id','detection_id','breakdown','breakdown_start','breakdown_end']);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require('maintenance.notify');
    IF _n.reported_by IS DISTINCT FROM auth.uid() OR _n.status<>'new' THEN
      RAISE EXCEPTION 'Avis % : seul son auteur le corrige, tant qu''il est nouveau',_n.number USING ERRCODE='42501';
    END IF;
  END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  SELECT coalesce(jsonb_object_agg(k.key,k.value),'{}') INTO _failure FROM jsonb_each(_data) k
   WHERE k.key IN ('damage_id','object_part_id','cause_id','detection_id','breakdown','breakdown_start','breakdown_end');
  _with_order:=_n.status='converted' OR (_n.status='closed' AND EXISTS (SELECT 1 FROM public.eam_work_orders w
    WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.status<>'cancelled'));
  IF _with_order THEN
    IF _data-ARRAY['id','expected_version','description','symptom_id','damage_id','object_part_id','cause_id','detection_id','breakdown','breakdown_start','breakdown_end']<>'{}' THEN
      RAISE EXCEPTION 'Avis % : un ordre existe, seuls la description, le symptôme et la défaillance se corrigent encore',_n.number USING ERRCODE='QG050';
    END IF;
    IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.financially_closed_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Avis % : l''ordre est clôturé financièrement, la fiche est figée',_n.number USING ERRCODE='QG050';
    END IF;
  ELSIF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Avis % : il ne se modifie plus une fois traité',_n.number USING ERRCODE='QG050';
  END IF;
  _priority:=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_n.priority);
  _observed:=CASE WHEN _data->>'observed_at' IS NULL THEN _n.observed_at ELSE qerp_module_internal.eam_moment(_data,'observed_at') END;
  IF _data->>'type_id' IS NOT NULL AND qerp_module_internal.eam_uuid(_data,'type_id') IS DISTINCT FROM _n.type_id THEN
    _type:=qerp_module_internal.eam_notification_type(_tenant,qerp_module_internal.eam_uuid(_data,'type_id'));
    IF qerp_module_internal.eam_bool(_data,'breakdown',_n.breakdown) AND _type.category<>'malfunction' THEN
      RAISE EXCEPTION 'Avis % : une panne est déclarée, le type doit rester un type de panne',_n.number USING ERRCODE='QG050';
    END IF;
  END IF;
  -- Équipement déclaré par erreur : l'emplacement suit, et une panne ne chevauche pas celle du nouvel équipement.
  _equipment:=_n.equipment_id; _location:=_n.functional_location_id;
  IF _data->>'equipment_id' IS NOT NULL AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _n.equipment_id THEN
    _equipment:=qerp_module_internal.eam_uuid(_data,'equipment_id');
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_equipment;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    SELECT o.functional_location_id INTO _location FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_equipment;
    IF _n.breakdown AND _failure='{}' AND EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_equipment
        AND o.id<>_n.id AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
          && tstzrange(_n.breakdown_start,coalesce(_n.breakdown_end,'infinity'))) THEN
      RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
    END IF;
  END IF;
  -- Dates souhaitées : la saisie l'emporte ; des dates calculées suivent la priorité et le constat ; des dates saisies restent.
  _start:=_n.desired_start; _end:=_n.desired_end;
  IF _data ? 'desired_start' OR _data ? 'desired_end' THEN
    IF _data ? 'desired_start' THEN _start:=qerp_module_internal.eam_date(_data,'desired_start',NULL); END IF;
    IF _data ? 'desired_end' THEN _end:=qerp_module_internal.eam_date(_data,'desired_end',NULL); END IF;
  ELSIF _priority<>_n.priority OR _observed<>_n.observed_at THEN
    SELECT * INTO _old FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant AND d.priority=_n.priority;
    IF _start IS NOT DISTINCT FROM _n.observed_at::date+_old.start_days AND _end IS NOT DISTINCT FROM _n.observed_at::date+_old.end_days THEN
      SELECT * INTO _delay FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant AND d.priority=_priority;
      _start:=_observed::date+_delay.start_days; _end:=_observed::date+_delay.end_days;
    END IF;
  END IF;
  IF _end<_start THEN RAISE EXCEPTION 'Avis % : la fin souhaitée précède le début souhaité',_n.number USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_notifications SET title=coalesce(qerp_module_internal.eam_text(_data,'title',200),_n.title),
    description=CASE WHEN _data ? 'description' THEN qerp_module_internal.eam_text(_data,'description',4000) ELSE description END,
    priority=_priority,observed_at=_observed,equipment_id=_equipment,functional_location_id=_location,
    symptom_id=CASE WHEN _data ? 'symptom_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom') ELSE symptom_id END,
    type_id=coalesce(_type.id,type_id),desired_start=_start,desired_end=_end,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'update',_data-'expected_version'-'id');
  -- La défaillance garde sa règle et sa trace : même contrôle que l'action « Défaillance ».
  IF _failure<>'{}' THEN
    RETURN qerp_module_internal.eam_qualify_failure(_tenant,_failure||jsonb_build_object('id',_n.id,'expected_version',_n.version+1));
  END IF;
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_pareto(_tenant uuid, _p daterange, _kind text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH x AS (
    SELECT r.code,r.label,count(*) AS events,
      round(coalesce(sum(extract(epoch FROM n.breakdown_end-n.breakdown_start)/3600.0) FILTER (WHERE n.breakdown_end IS NOT NULL),0),2) AS hours
    FROM public.eam_notifications n
    JOIN public.eam_references r ON r.tenant_id=n.tenant_id AND r.id=CASE _kind WHEN 'cause' THEN coalesce(n.cause_id,
        (SELECT w.cause_id FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id LIMIT 1))
      WHEN 'damage' THEN n.damage_id WHEN 'object_part' THEN n.object_part_id WHEN 'detection' THEN n.detection_id ELSE n.symptom_id END
    WHERE n.tenant_id=_tenant AND n.status<>'rejected' AND n.reported_at::date<@_p
    GROUP BY r.code,r.label
  ), c AS (
    SELECT x.*,round(100.0*sum(x.events) OVER (ORDER BY x.events DESC,x.code)/sum(x.events) OVER (),1) AS cumulative_pct FROM x
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'events',c.events,'hours',c.hours,
      'cumulative_pct',c.cumulative_pct) ORDER BY c.events DESC,c.code),'[]')
  FROM c
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_reliability(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p daterange; _start timestamptz; _end timestamptz; _hours numeric; _set jsonb:=qerp_module_internal.eam_settings_of(_tenant);
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _start:=lower(_p)::timestamptz; _end:=least(upper(_p)::timestamptz,now());
  _hours:=greatest(extract(epoch FROM _end-_start)/3600.0,0);
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'period_hours',round(_hours,2),
    'time_model',jsonb_build_object('basis',_set->>'availability_basis',
      'calendar_code',(SELECT c.code FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=(_set->>'availability_calendar_id')::uuid),
      'hours_per_day',(_set->>'availability_hours_per_day')::numeric),
    'equipment',coalesce((
      WITH b AS MATERIALIZED (
        SELECT n.equipment_id,n.breakdown_start,n.breakdown_end,
          extract(epoch FROM least(coalesce(n.breakdown_end,_end),_end)-greatest(n.breakdown_start,_start))/3600.0 AS down_hours
        FROM public.eam_notifications n
        WHERE n.tenant_id=_tenant AND n.breakdown AND n.status<>'rejected' AND n.breakdown_start<_end AND coalesce(n.breakdown_end,_end)>_start
      ), agg AS (
        SELECT equipment_id,count(*) AS failures,count(breakdown_end) AS repaired,sum(greatest(down_hours,0)) AS downtime,
          avg(extract(epoch FROM breakdown_end-breakdown_start)/3600.0) FILTER (WHERE breakdown_end IS NOT NULL) AS mttr
        FROM b GROUP BY equipment_id
      ), t AS MATERIALIZED (
        -- Temps d'ouverture calculé seulement pour les équipements en panne sur la période (les autres n'ont pas d'indicateur).
        SELECT agg.*,x.operating_hours,x.downtime_hours AS operating_downtime
        FROM agg CROSS JOIN LATERAL qerp_module_internal.eam_equipment_time(_tenant,agg.equipment_id,_start,_end) x
      )
      SELECT jsonb_agg(jsonb_build_object('equipment_id',e.id,'equipment_code',e.code,'equipment_name',e.name,'criticality',o.criticality,
          'failures',coalesce(a.failures,0),'downtime_hours',round(coalesce(a.downtime,0),2),
          'operating_hours',a.operating_hours,'operating_downtime_hours',a.operating_downtime,
          'time_model',CASE WHEN o.operating_calendar_id IS NOT NULL OR o.operating_hours_per_day IS NOT NULL THEN 'equipment' ELSE 'company' END,
          'mttr_hours',CASE WHEN a.repaired>0 THEN round(a.mttr,2) END,
          'mtbf_hours',CASE WHEN a.repaired>0 THEN round((a.operating_hours-a.operating_downtime)/a.failures,2) END,
          'availability_pct',CASE WHEN a.failures>0 AND a.operating_hours>0
            THEN round(100*(a.operating_hours-a.operating_downtime)/a.operating_hours,2) END,
          'orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id AND w.status<>'cancelled'
            AND w.created_at::date<@_p),
          'corrective_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id
            AND w.order_type='corrective' AND w.status<>'cancelled' AND w.created_at::date<@_p),
          -- Criticité simple : rang de criticité déclaré × fréquence des pannes (aucune pondération inventée).
          'risk_score',CASE o.criticality WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 END*coalesce(a.failures,0))
        ORDER BY coalesce(a.downtime,0) DESC,e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      LEFT JOIN t a ON a.equipment_id=o.equipment_id
      WHERE o.tenant_id=_tenant),'[]'),
    'pareto',jsonb_build_object(
      'cause',qerp_module_internal.eam_pareto(_tenant,_p,'cause'),
      'damage',qerp_module_internal.eam_pareto(_tenant,_p,'damage'),
      'object_part',qerp_module_internal.eam_pareto(_tenant,_p,'object_part'),
      'symptom',qerp_module_internal.eam_pareto(_tenant,_p,'symptom'),
      'detection',qerp_module_internal.eam_pareto(_tenant,_p,'detection'),
      'unqualified',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status<>'rejected'
        AND n.reported_at::date<@_p AND n.cause_id IS NULL AND n.damage_id IS NULL)));
END $function$;

-- ─── Pièces critiques ───

CREATE FUNCTION qerp_module_internal.eam_mark_critical_part(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _item uuid; _on boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['item_id','critical','reason']);
  _item:=qerp_module_internal.eam_uuid(_data,'item_id',true);
  _on:=qerp_module_internal.eam_bool(_data,'critical',true);
  PERFORM 1 FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _on THEN
    PERFORM 1 FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_item AND i.item_type='stock' AND i.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Une pièce critique est un article actif et stocké' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_critical_parts(tenant_id,item_id,reason,marked_by,marked_by_name)
    VALUES (_tenant,_item,qerp_module_internal.eam_text(_data,'reason',500,true),auth.uid(),qerp_module_internal.eam_actor_name())
    ON CONFLICT (tenant_id,item_id) DO UPDATE SET reason=excluded.reason,marked_by=excluded.marked_by,
      marked_by_name=excluded.marked_by_name,marked_at=now();
  ELSE
    DELETE FROM public.eam_critical_parts p WHERE p.tenant_id=_tenant AND p.item_id=_item;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cette pièce n''est pas marquée critique' USING ERRCODE='QG050'; END IF;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'assembly',_item,CASE WHEN _on THEN 'mark_critical_part' ELSE 'unmark_critical_part' END,_data-'item_id');
  RETURN jsonb_build_object('item_id',_item,'critical',_on);
END $function$;

-- Pièces marquées, et pièces à examiner : dans la nomenclature d'un équipement de criticité élevée, pas encore marquées.
CREATE FUNCTION qerp_module_internal.eam_read_critical_parts(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('parts',coalesce((
    WITH used AS (
      SELECT b.item_id,count(*) AS n,bool_or(o.criticality='high') AS high,
          string_agg(e.code,', ' ORDER BY CASE o.criticality WHEN 'high' THEN 0 ELSE 1 END,e.code) AS codes
        FROM public.eam_equipment_bom b JOIN public.inventory_equipment e ON e.tenant_id=b.tenant_id AND e.id=b.equipment_id
        JOIN public.eam_technical_objects o ON o.tenant_id=b.tenant_id AND o.equipment_id=b.equipment_id
       WHERE b.tenant_id=_tenant AND o.technical_status<>'decommissioned' GROUP BY b.item_id)
    SELECT jsonb_agg(jsonb_build_object('item_id',i.id,'item_code',i.code,'item_name',i.name,'unit',i.unit,
        'marked',p.item_id IS NOT NULL,'reason',p.reason,'marked_by_name',p.marked_by_name,'marked_at',p.marked_at,
        'on_hand',i.quantity_on_hand,'threshold',nullif(greatest(coalesce(i.reorder_level,0),coalesce(i.safety_stock,0)),0),
        'lead_time_days',(SELECT s.lead_time_days FROM public.supplier_items s WHERE s.tenant_id=_tenant AND s.item_id=i.id AND s.active
           ORDER BY s.is_preferred DESC,s.lead_time_days NULLS LAST LIMIT 1),
        'equipment_count',coalesce(u.n,0),'equipment_codes',u.codes,
        'status',CASE WHEN i.quantity_on_hand<=0 THEN 'out'
          WHEN greatest(coalesce(i.reorder_level,0),coalesce(i.safety_stock,0))=0 THEN 'no_threshold'
          WHEN i.quantity_on_hand<=greatest(coalesce(i.reorder_level,0),coalesce(i.safety_stock,0)) THEN 'low' ELSE 'ok' END)
      ORDER BY p.item_id IS NULL,i.code)
      FROM public.items i LEFT JOIN public.eam_critical_parts p ON p.tenant_id=_tenant AND p.item_id=i.id LEFT JOIN used u ON u.item_id=i.id
     WHERE i.tenant_id=_tenant AND (p.item_id IS NOT NULL OR (u.high AND i.status='active' AND i.item_type='stock'))),'[]'));
END $function$;

-- ─── Coûts datés, partagés par les tendances et le coût par équipement ───

-- Mêmes règles que l'écran Coûts, ordres annulés exclus. Main-d'œuvre : taux figé sur la confirmation ; sinon, sans
-- opération, le taux commun des opérations de l'ordre ; avec opération, le taux de son poste. Contre-passations comprises.
-- Pièces : sorties moins retours, à leur date et à leur coût. Prestations : factures approuvées, à la date de facture.
CREATE FUNCTION qerp_module_internal.eam_dated_costs(_tenant uuid,_from date,_to date)
RETURNS TABLE(equipment_id uuid,labour numeric,missing_hours numeric,parts numeric,services numeric)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT w.equipment_id,c.hours*coalesce(r.rate,0),CASE WHEN r.rate IS NULL THEN c.hours ELSE 0 END,0::numeric,0::numeric
    FROM public.eam_confirmations c
    JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id AND w.status<>'cancelled'
    LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
    LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
    CROSS JOIN LATERAL (SELECT coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (
        SELECT CASE WHEN count(*)>0 AND count(*)=count(c2.hourly_rate) AND count(DISTINCT c2.hourly_rate)=1 THEN max(c2.hourly_rate) END
          FROM public.eam_work_order_operations o2
          LEFT JOIN public.eam_work_centers c2 ON c2.tenant_id=o2.tenant_id AND c2.id=o2.work_center_id
         WHERE o2.tenant_id=c.tenant_id AND o2.work_order_id=c.work_order_id)
      ELSE wc.hourly_rate END) AS rate) r
   WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _from AND _to
  UNION ALL
  SELECT w.equipment_id,0,0,CASE i.kind WHEN 'issue' THEN 1 ELSE -1 END*round(i.quantity*i.unit_cost,4),0
    FROM public.eam_work_order_issues i
    JOIN public.eam_work_orders w ON w.tenant_id=i.tenant_id AND w.id=i.work_order_id AND w.status<>'cancelled'
   WHERE i.tenant_id=_tenant AND i.movement_date BETWEEN _from AND _to
  UNION ALL
  SELECT w.equipment_id,0,0,0,il.net_amount
    FROM public.eam_order_requisitions x
    JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id AND w.status<>'cancelled'
    JOIN public.po_lines pl ON pl.requisition_line_id=x.requisition_line_id
    JOIN public.purchase_orders po ON po.id=pl.po_id AND po.tenant_id=_tenant AND po.status NOT IN ('cancelled','rejected')
    JOIN public.ap_invoice_lines il ON il.po_line_id=pl.id
    JOIN public.ap_invoices ai ON ai.id=il.invoice_id AND ai.tenant_id=_tenant
   WHERE x.tenant_id=_tenant AND x.service_id IS NOT NULL AND ai.approval_status='approved' AND ai.invoice_date BETWEEN _from AND _to
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_trends(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _months integer; _today date:=CURRENT_DATE; _m date; _end date; _k jsonb; _rows jsonb:='[]'::jsonb;
  _labour numeric; _missing numeric; _parts numeric; _services numeric; _recovered numeric; _i integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['months']);
  IF _data ? 'months' AND coalesce(_data->>'months','') NOT IN ('3','6','12') THEN
    RAISE EXCEPTION 'Période de tendance : 3, 6 ou 12 mois' USING ERRCODE='22023';
  END IF;
  _months:=coalesce((_data->>'months')::integer,12);

  FOR _i IN REVERSE _months-1..0 LOOP
    _m:=(date_trunc('month',_today)-make_interval(months=>_i))::date;
    _end:=least((_m+interval '1 month')::date-1,_today);
    _k:=qerp_module_internal.eam_read_kpis(_tenant,jsonb_build_object('from',_m,'to',_end));

    -- Coûts datés : même calcul que le coût par équipement (eam_dated_costs).
    SELECT coalesce(sum(d.labour),0),coalesce(sum(d.missing_hours),0),coalesce(sum(d.parts),0),coalesce(sum(d.services),0)
      INTO _labour,_missing,_parts,_services FROM qerp_module_internal.eam_dated_costs(_tenant,_m,_end) d;

    -- Garantie : montants accordés des réclamations soldées dans le mois (date du solde). Montré à part, jamais déduit du total.
    SELECT coalesce(sum(l.granted_amount),0) INTO _recovered
      FROM public.eam_warranty_claims c JOIN public.eam_warranty_claim_lines l ON l.tenant_id=c.tenant_id AND l.claim_id=c.id
     WHERE c.tenant_id=_tenant AND c.status='settled' AND c.settled_on BETWEEN _m AND _end;

    _rows:=_rows||jsonb_build_array(jsonb_build_object(
      'month',to_char(_m,'YYYY-MM'),'from',_m,'to',_end,'partial',_end<(_m+interval '1 month')::date-1,
      'backlog_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date<=_end
          AND (w.closed_at IS NULL OR w.closed_at::date>_end) AND (w.cancelled_at IS NULL OR w.cancelled_at::date>_end)),
      'created_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.created_at::date BETWEEN _m AND _end),
      'closed_orders',_k->'closed_orders',
      'preventive_compliance_pct',_k->'preventive_compliance_pct','preventive_due',_k->'preventive_due',
      'preventive_on_time',_k->'preventive_on_time','preventive_skipped',_k->'preventive_skipped',
      'preventive_hours',_k->'preventive_hours','corrective_hours',_k->'corrective_hours',
      'failures',_k->'failures','mttr_hours',_k->'mttr_hours','mtbf_hours',_k->'mtbf_hours',
      'availability_pct',_k->'availability_pct','availability_equipment_count',_k->'availability_equipment_count',
      'costs',jsonb_build_object('labour',round(_labour,2),'parts',round(_parts,2),'services',round(_services,2),
        'total',round(_labour+_parts+_services,2),'labour_hours_without_rate',_missing,
        'warranty_recovered',round(_recovered,2))));
  END LOOP;
  RETURN jsonb_build_object('months',_months,'today',_today,'points',_rows);
END $function$;

-- Coût de douze mois rapporté à la valeur de remplacement. Le total ne compare que des équipements qui ont une valeur.
CREATE FUNCTION qerp_module_internal.eam_read_equipment_costs(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _to date; _from date; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['to']);
  _to:=least(qerp_module_internal.eam_date(_data,'to',CURRENT_DATE),CURRENT_DATE);
  _from:=(_to-interval '12 months')::date+1;
  WITH c AS (
    SELECT d.equipment_id,sum(d.labour) AS labour,sum(d.missing_hours) AS missing,sum(d.parts) AS parts,sum(d.services) AS services
      FROM qerp_module_internal.eam_dated_costs(_tenant,_from,_to) d GROUP BY d.equipment_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('equipment_id',e.id,'equipment_code',e.code,'equipment_name',e.name,'criticality',o.criticality,
      'labour',round(coalesce(c.labour,0),2),'parts',round(coalesce(c.parts,0),2),'services',round(coalesce(c.services,0),2),
      'hours_without_rate',coalesce(c.missing,0),'total',round(coalesce(c.labour+c.parts+c.services,0),2),
      'replacement_value',o.replacement_value,'replacement_value_on',o.replacement_value_on,
      'ratio_pct',CASE WHEN o.replacement_value>0 THEN round(100*coalesce(c.labour+c.parts+c.services,0)/o.replacement_value,2) END)
      ORDER BY coalesce(c.labour+c.parts+c.services,0) DESC,e.code),'[]') INTO _rows
    FROM public.inventory_equipment e LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
    LEFT JOIN c ON c.equipment_id=e.id
   WHERE e.tenant_id=_tenant AND (o.replacement_value IS NOT NULL OR c.equipment_id IS NOT NULL);
  RETURN jsonb_build_object('from',_from,'to',_to,'equipment',_rows)
    ||(SELECT jsonb_build_object('total_cost',coalesce(sum((x->>'total')::numeric),0),'equipment_count',count(*),
        'valued_count',count(x->>'replacement_value'),'valued_cost',coalesce(sum((x->>'total')::numeric) FILTER (WHERE x->>'replacement_value' IS NOT NULL),0),
        'replacement_value',sum((x->>'replacement_value')::numeric),
        'ratio_pct',round(100*sum((x->>'total')::numeric) FILTER (WHERE x->>'replacement_value' IS NOT NULL)/nullif(sum((x->>'replacement_value')::numeric),0),2))
       FROM jsonb_array_elements(_rows) x);
END $function$;

-- ─── Planning prévu contre réalisé, semaine par semaine ───

-- Même règle que le respect du planning (V486) : semaines finies, opérations terminées au plus tard le dimanche, hors urgence.
CREATE FUNCTION qerp_module_internal.eam_read_schedule_weeks(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _first date:=date_trunc('week',CURRENT_DATE)::date-84;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('weeks',(
    WITH op AS (
      SELECT date_trunc('week',o.scheduled_on)::date AS week,EXISTS (SELECT 1 FROM public.eam_confirmations c
           WHERE c.tenant_id=o.tenant_id AND c.work_order_id=o.work_order_id AND (c.operation_id=o.id OR c.operation_id IS NULL)
             AND c.is_final AND c.reversal_of IS NULL AND c.work_date<date_trunc('week',o.scheduled_on)::date+7
             AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)) AS done
        FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
       WHERE o.tenant_id=_tenant AND o.scheduled_on>=_first AND o.scheduled_on<date_trunc('week',CURRENT_DATE)::date
         AND w.status<>'cancelled' AND NOT w.emergency)
    SELECT jsonb_agg(jsonb_build_object('week',_first+7*g,'scheduled',(SELECT count(*) FROM op WHERE op.week=_first+7*g),
        'done',(SELECT count(*) FROM op WHERE op.week=_first+7*g AND op.done)) ORDER BY g) FROM generate_series(0,11) g));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_reliability_settings','eam_read_reliability_settings',true),('save_reliability_settings','eam_save_reliability_settings',false),
  ('assess_criticality','eam_assess_criticality',false),('set_replacement_value','eam_set_replacement_value',false),
  ('mark_critical_part','eam_mark_critical_part',false),('read_critical_parts','eam_read_critical_parts',true),
  ('read_equipment_costs','eam_read_equipment_costs',true),('read_schedule_weeks','eam_read_schedule_weeks',true);

SELECT public.install_tenant_isolation_triggers();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
