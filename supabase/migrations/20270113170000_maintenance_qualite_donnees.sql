-- V469 — Maintenance, gestion des travaux, lot B : qualité des données des avis et des ordres.
--
-- Référence : audit des retours du propriétaire du 25/12/2026 (§ 3.2 à 3.4). Modèle SAP : la sélection de zones
-- dit, par type, ce qui est attendu ; le statut dit ce qui se corrige encore.
--
--   1. Avis : champs attendus par type, « avertir » ou « bloquer ». Aucun par défaut. La déclaration n'est jamais
--      bloquée, un avis urgent non plus : le contrôle joue à la qualification et à la création de l'ordre.
--   2. Avis : toute la fiche se corrige au même endroit. Un ordre existe : objet, équipement, type, priorité et dates
--      sont figés ; description, symptôme et défaillance se corrigent jusqu'à la clôture financière.
--   3. Ordre : trois contrôles de plus avant libération (description, durée, effectif), à côté des contrôles existants.
--   4. Ordre : équipement et type d'un ordre sans avis modifiables en brouillon ; objet, description et priorité
--      modifiables jusqu'à la clôture technique.

ALTER TABLE public.eam_notification_types
  ADD COLUMN required_fields text[] NOT NULL DEFAULT '{}'
    CHECK (required_fields <@ ARRAY['description','symptom','desired_dates','damage','object_part']),
  ADD COLUMN required_mode text NOT NULL DEFAULT 'warn' CHECK (required_mode IN ('warn','block'));

ALTER TABLE public.eam_release_checks DROP CONSTRAINT eam_release_checks_check_code_check;
ALTER TABLE public.eam_release_checks ADD CONSTRAINT eam_release_checks_check_code_check CHECK (check_code IN
  ('dates','work_center','scheduled_day','assignee','parts','close_parts','close_purchases','close_failure',
   'description','planned_hours','crew_size'));

-- Champs attendus par le type de l'avis et encore vides. Un avis rejeté n'attend plus rien.
CREATE FUNCTION qerp_module_internal.eam_notification_missing(_tenant uuid,_id uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(array_agg(f.code ORDER BY f.ord) FILTER (WHERE CASE f.code
      WHEN 'description' THEN nullif(btrim(n.description),'') IS NULL
      WHEN 'symptom' THEN n.symptom_id IS NULL
      WHEN 'desired_dates' THEN n.desired_start IS NULL OR n.desired_end IS NULL
      WHEN 'damage' THEN n.damage_id IS NULL
      WHEN 'object_part' THEN n.object_part_id IS NULL END),'{}')
    FROM public.eam_notifications n
    JOIN public.eam_notification_types t ON t.tenant_id=n.tenant_id AND t.id=n.type_id
    CROSS JOIN LATERAL unnest(t.required_fields) WITH ORDINALITY f(code,ord)
   WHERE n.tenant_id=_tenant AND n.id=_id AND n.status<>'rejected'
$$;

-- Refus lisible quand le type bloque une fiche incomplète ; l'urgence passe toujours.
CREATE FUNCTION qerp_module_internal.eam_require_complete(_tenant uuid,_id uuid) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _number text; _list text;
BEGIN
  SELECT n.number INTO _number FROM public.eam_notifications n
    JOIN public.eam_notification_types t ON t.tenant_id=n.tenant_id AND t.id=n.type_id
   WHERE n.tenant_id=_tenant AND n.id=_id AND n.priority<>'urgent' AND t.required_mode='block';
  IF NOT FOUND THEN RETURN; END IF;
  SELECT string_agg(CASE f WHEN 'description' THEN 'description' WHEN 'symptom' THEN 'symptôme'
      WHEN 'desired_dates' THEN 'dates souhaitées' WHEN 'damage' THEN 'dommage' ELSE 'partie touchée' END,', ')
    INTO _list FROM unnest(qerp_module_internal.eam_notification_missing(_tenant,_id)) f;
  IF _list IS NOT NULL THEN
    RAISE EXCEPTION 'Avis % : fiche à compléter avant de continuer (%)',_number,_list USING ERRCODE='QG050';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_notification_json(_tenant uuid, _id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(n)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
    'type_code',t.code,'type_name',t.name,'type_category',t.category,'type_order_type',t.default_order_type,
    'missing_fields',to_jsonb(qerp_module_internal.eam_notification_missing(n.tenant_id,n.id)),'required_mode',t.required_mode,
    'work_order_id',(SELECT w.id FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'),
    'work_order_number',(SELECT w.number FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'))
  FROM public.eam_notifications n JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
  LEFT JOIN public.eam_notification_types t ON t.tenant_id=n.tenant_id AND t.id=n.type_id
  WHERE n.tenant_id=_tenant AND n.id=_id
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_qualify_notification(_tenant uuid, _data jsonb, _reject boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; _n public.eam_notifications%ROWTYPE; _reason text; _reason_id uuid; _label text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  IF _reject THEN
    PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason','reason_id']);
  ELSE
    PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','priority','symptom_id','cause_id']);
  END IF;
  _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Notification % : seule une notification nouvelle ou qualifiée peut être traitée',_n.number USING ERRCODE='QG050';
  END IF;
  IF _reject THEN
    _reason_id:=qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'reason_id'),'rejection_reason');
    SELECT r.label INTO _label FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_reason_id;
    _reason:=coalesce(qerp_module_internal.eam_text(_data,'reason',1000),_label);
    IF _reason IS NULL THEN RAISE EXCEPTION 'Motif du refus obligatoire' USING ERRCODE='QG050'; END IF;
    IF _label IS NOT NULL AND _reason<>_label THEN _reason:=_label||' — '||_reason; END IF;
    UPDATE public.eam_notifications SET status='rejected',rejection_reason=left(_reason,1000),qualified_by=auth.uid(),qualified_at=now(),
      version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
    PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'reject',jsonb_build_object('reason',_reason));
  ELSE
    UPDATE public.eam_notifications SET status='qualified',
      priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_n.priority),
      symptom_id=CASE WHEN _data ? 'symptom_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom') ELSE _n.symptom_id END,
      cause_id=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE _n.cause_id END,
      qualified_by=auth.uid(),qualified_at=now(),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id;
    PERFORM qerp_module_internal.eam_require_complete(_tenant,_id);
    PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'qualify','{}');
  END IF;
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_create_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _n public.eam_notifications%ROWTYPE; _id uuid:=gen_random_uuid(); _number text; _order_type text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['notification_id','expected_version','title','planned_start']);
  SELECT * INTO _n FROM public.eam_notifications n
   WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'notification_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Notification % : un ordre ne se crée que depuis une notification nouvelle ou qualifiée',_n.number USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_require_complete(_tenant,_n.id);
  SELECT t.default_order_type INTO _order_type FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_n.type_id;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
  INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,notification_id,equipment_id,functional_location_id,title,description,
    priority,planned_start,cause_id,created_by,created_by_name)
  VALUES (_id,_tenant,_number,coalesce(_order_type,'corrective'),_n.id,_n.equipment_id,_n.functional_location_id,
    coalesce(qerp_module_internal.eam_text(_data,'title',200),_n.title),_n.description,_n.priority,
    qerp_module_internal.eam_date(_data,'planned_start',NULL),_n.cause_id,auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_notifications SET status='converted',qualified_by=coalesce(qualified_by,auth.uid()),
    qualified_at=coalesce(qualified_at,now()),version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'convert',jsonb_build_object('work_order_id',_id,'number',_number));
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_id,'create',jsonb_build_object('number',_number,'notification',_n.number));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_notification_type(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _t public.eam_notification_types%ROWTYPE; _id uuid; _code text; _name text; _category text; _order_type text;
  _fields text[]; _mode text; _kind text; _breakdown boolean; _closes boolean; _default boolean; _active boolean; _sort numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','category','default_order_type',
    'breakdown_default','closes_with_order','is_default','active','sort_order','required_fields','required_mode']);
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  -- Les types d'une société se modifient un par un : « un seul type par défaut » se décide sous ce verrou.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam-notification-types:'||_tenant::text,0));
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _t FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Type d''avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_t.version);
  END IF;
  _code:=upper(btrim(coalesce(qerp_module_internal.eam_text(_data,'code',10,_id IS NULL),_t.code)));
  IF _code !~ '^[A-Z0-9_]{1,10}$' THEN
    RAISE EXCEPTION 'Code du type : 1 à 10 lettres majuscules, chiffres ou tiret bas' USING ERRCODE='22023';
  END IF;
  _name:=coalesce(qerp_module_internal.eam_text(_data,'name',100,_id IS NULL),_t.name);
  _category:=qerp_module_internal.eam_choice(_data,'category',ARRAY['request','malfunction','activity'],coalesce(_t.category,'request'));
  _order_type:=CASE WHEN _data ? 'default_order_type' THEN
      qerp_module_internal.eam_choice(_data,'default_order_type',ARRAY['corrective','preventive','inspection'],NULL)
    ELSE _t.default_order_type END;
  _breakdown:=qerp_module_internal.eam_bool(_data,'breakdown_default',coalesce(_t.breakdown_default,false));
  _closes:=qerp_module_internal.eam_bool(_data,'closes_with_order',coalesce(_t.closes_with_order,true));
  _default:=qerp_module_internal.eam_bool(_data,'is_default',coalesce(_t.is_default,false));
  _active:=qerp_module_internal.eam_bool(_data,'active',coalesce(_t.active,true));
  _sort:=coalesce(qerp_module_internal.eam_number(_data,'sort_order'),_t.sort_order,0);
  IF _sort<>trunc(_sort) OR _sort<0 OR _sort>9999 THEN RAISE EXCEPTION 'Ordre d''affichage : entier de 0 à 9999' USING ERRCODE='22023'; END IF;
  _mode:=qerp_module_internal.eam_choice(_data,'required_mode',ARRAY['warn','block'],coalesce(_t.required_mode,'warn'));
  _fields:=coalesce(_t.required_fields,'{}');
  IF _data ? 'required_fields' THEN
    IF jsonb_typeof(_data->'required_fields')<>'array' THEN RAISE EXCEPTION 'Champs attendus : liste invalide' USING ERRCODE='22023'; END IF;
    SELECT coalesce(array_agg(DISTINCT x),'{}') INTO _fields FROM jsonb_array_elements_text(_data->'required_fields') x;
    IF NOT coalesce(_fields <@ ARRAY['description','symptom','desired_dates','damage','object_part'],false) THEN
      RAISE EXCEPTION 'Champ attendu inconnu' USING ERRCODE='22023';
    END IF;
  END IF;
  -- Attendre une valeur que personne ne peut choisir bloquerait tous les avis du type.
  FOREACH _kind IN ARRAY ARRAY['symptom','damage','object_part'] LOOP
    IF _kind=ANY(_fields) AND NOT EXISTS (SELECT 1 FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.kind=_kind AND r.active) THEN
      RAISE EXCEPTION 'Ajoutez d''abord un % aux références avant de l''attendre sur un avis',
        CASE _kind WHEN 'symptom' THEN 'symptôme' WHEN 'damage' THEN 'dommage' ELSE 'nom de partie touchée' END USING ERRCODE='QG050';
    END IF;
  END LOOP;
  IF _breakdown AND _category<>'malfunction' THEN
    RAISE EXCEPTION 'Seul un type « panne » propose l''équipement à l''arrêt' USING ERRCODE='QG050';
  END IF;
  IF _id IS NOT NULL AND (_code<>_t.code OR _category<>_t.category)
     AND EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.type_id=_id) THEN
    RAISE EXCEPTION 'Type % déjà utilisé : son code et sa nature sont figés',_t.code USING ERRCODE='QG050';
  END IF;
  IF _default AND NOT _active THEN RAISE EXCEPTION 'Le type par défaut doit rester actif' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_notification_types o WHERE o.tenant_id=_tenant AND o.code=_code AND o.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'Le code % existe déjà',_code USING ERRCODE='QG050';
  END IF;
  -- Il reste toujours un type actif : sans lui, plus aucun avis ne se déclare.
  IF NOT _active AND NOT EXISTS (SELECT 1 FROM public.eam_notification_types o
       WHERE o.tenant_id=_tenant AND o.active AND o.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'Au moins un type d''avis doit rester actif' USING ERRCODE='QG050';
  END IF;
  IF _default THEN
    UPDATE public.eam_notification_types SET is_default=false,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND is_default AND id IS DISTINCT FROM _id;
  END IF;
  IF _id IS NULL THEN
    _id:=gen_random_uuid();
    INSERT INTO public.eam_notification_types(id,tenant_id,code,name,category,default_order_type,breakdown_default,closes_with_order,
      is_default,active,sort_order,required_fields,required_mode)
    VALUES (_id,_tenant,_code,_name,_category,_order_type,_breakdown,_closes,_default,_active,_sort::integer,_fields,_mode);
  ELSE
    UPDATE public.eam_notification_types SET code=_code,name=_name,category=_category,default_order_type=_order_type,
      breakdown_default=_breakdown,closes_with_order=_closes,is_default=_default,active=_active,sort_order=_sort::integer,
      required_fields=_fields,required_mode=_mode,
      version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification_type',_id,'save',_data-'expected_version'-'id');
  RETURN qerp_module_internal.eam_notification_types_json(_tenant);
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
    'equipment_id','desired_start','desired_end','damage_id','object_part_id','cause_id','breakdown','breakdown_start','breakdown_end']);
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
   WHERE k.key IN ('damage_id','object_part_id','cause_id','breakdown','breakdown_start','breakdown_end');
  _with_order:=_n.status='converted' OR (_n.status='closed' AND EXISTS (SELECT 1 FROM public.eam_work_orders w
    WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.status<>'cancelled'));
  IF _with_order THEN
    IF _data-ARRAY['id','expected_version','description','symptom_id','damage_id','object_part_id','cause_id','breakdown','breakdown_start','breakdown_end']<>'{}' THEN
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

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_release_findings(_tenant uuid, _order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _c record; _out jsonb:='[]'; _msg text; _list text;
BEGIN
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
  IF NOT FOUND THEN RETURN _out; END IF;
  FOR _c IN SELECT c.check_code,c.mode FROM public.eam_release_checks c WHERE c.tenant_id=_tenant
            ORDER BY array_position(ARRAY['description','dates','planned_hours','crew_size','work_center','scheduled_day','assignee','parts'],c.check_code) LOOP
    _msg:=NULL;
    IF _c.check_code='dates' THEN
      IF _w.planned_start IS NULL OR _w.planned_end IS NULL THEN _msg:='Début et fin prévus à saisir'; END IF;
    ELSIF _c.check_code='description' THEN
      IF nullif(btrim(_w.description),'') IS NULL THEN _msg:='Description à saisir'; END IF;
    ELSIF _c.check_code='planned_hours' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND coalesce(o.planned_hours,0)=0;
      IF _list IS NOT NULL THEN _msg:='Durée prévue manquante (opération '||_list||')'; END IF;
    ELSIF _c.check_code='crew_size' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.crew_size IS NULL;
      IF _list IS NOT NULL THEN _msg:='Effectif manquant (opération '||_list||')'; END IF;
    ELSIF _c.check_code='work_center' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.work_center_id IS NULL;
      IF _list IS NOT NULL THEN _msg:='Poste de travail manquant (opération '||_list||')'; END IF;
    ELSIF _c.check_code='scheduled_day' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.scheduled_on IS NULL;
      IF _list IS NOT NULL THEN _msg:='Jour prévu manquant (opération '||_list||')';
      ELSE
        SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
         WHERE o.tenant_id=_tenant AND o.work_order_id=_order
           AND ((_w.planned_start IS NOT NULL AND o.scheduled_on<_w.planned_start) OR (_w.planned_end IS NOT NULL AND o.scheduled_on>_w.planned_end));
        IF _list IS NOT NULL THEN _msg:='Jour prévu hors des dates de l''ordre (opération '||_list||')'; END IF;
      END IF;
    ELSIF _c.check_code='assignee' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.assigned_to IS NULL;
      IF _list IS NOT NULL THEN _msg:='Personne non affectée (opération '||_list||')'; END IF;
    ELSIF _c.check_code='parts' THEN
      SELECT string_agg(a->>'item_code',', ' ORDER BY a->>'item_code') INTO _list
        FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE (a->>'shortage')::numeric>0;
      IF _list IS NOT NULL THEN _msg:='Pièces non disponibles ('||_list||')'; END IF;
    END IF;
    IF _msg IS NOT NULL THEN
      _out:=_out||jsonb_build_object('check',_c.check_code,'mode',_c.mode,'message',_msg);
    END IF;
  END LOOP;
  RETURN _out;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_release_check(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _code text; _mode text; _row public.eam_release_checks%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['check','mode','expected_version']);
  _code:=qerp_module_internal.eam_choice(_data,'check',ARRAY['dates','work_center','scheduled_day','assignee','parts','close_parts','close_purchases','close_failure',
    'description','planned_hours','crew_size'],NULL);
  _mode:=CASE WHEN _data->>'mode' IS NULL OR _data->>'mode'='' THEN NULL
              ELSE qerp_module_internal.eam_choice(_data,'mode',ARRAY['warn','block'],NULL) END;
  PERFORM pg_advisory_xact_lock(hashtext('eam_release_checks:'||_tenant::text));
  SELECT * INTO _row FROM public.eam_release_checks c WHERE c.tenant_id=_tenant AND c.check_code=_code FOR UPDATE;
  PERFORM qerp_module_internal.eam_version(_data,coalesce(_row.version,0));
  IF _mode IS NULL THEN
    DELETE FROM public.eam_release_checks WHERE tenant_id=_tenant AND check_code=_code;
  ELSIF _row.tenant_id IS NULL THEN
    INSERT INTO public.eam_release_checks(tenant_id,check_code,mode) VALUES (_tenant,_code,_mode);
  ELSE
    UPDATE public.eam_release_checks SET mode=_mode,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND check_code=_code;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save_release_check',jsonb_build_object('check',_code,'mode',_mode));
  RETURN qerp_module_internal.eam_read_release_checks(_tenant,'{}'::jsonb);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer:=0; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
  _keep uuid[]:='{}'; _op_id uuid; _wc uuid; _user uuid; _avail jsonb; _start date; _end date;
  _equipment uuid; _location uuid; _type text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','title','description','priority','planned_start','planned_end',
    'operations','materials','equipment_id','order_type']);
  -- Objet, description et priorité se corrigent jusqu'à la clôture technique ; le reste se prépare en brouillon.
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,CASE WHEN _data-ARRAY['id','expected_version','title','description','priority']='{}'
    THEN ARRAY['draft','released','in_progress'] ELSE ARRAY['draft'] END);
  -- Équipement et type : ceux de l'avis ou du plan ne se changent pas depuis l'ordre.
  _equipment:=coalesce(qerp_module_internal.eam_uuid(_data,'equipment_id'),_w.equipment_id); _location:=_w.functional_location_id;
  _type:=CASE WHEN _data->>'order_type' IS NULL OR _data->>'order_type'=_w.order_type THEN _w.order_type
    ELSE qerp_module_internal.eam_choice(_data,'order_type',ARRAY['corrective','inspection'],_w.order_type) END;
  IF _w.order_type='preventive' AND (_equipment<>_w.equipment_id OR _type<>_w.order_type) THEN
    RAISE EXCEPTION 'Ordre % : l''équipement et le type viennent du plan de maintenance',_w.number USING ERRCODE='QG050';
  END IF;
  IF _equipment IS DISTINCT FROM _w.equipment_id THEN
    IF _w.notification_id IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : l''équipement vient de l''avis',_w.number USING ERRCODE='QG050';
    END IF;
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_equipment;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    SELECT o.functional_location_id INTO _location FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_equipment;
  END IF;
  IF jsonb_typeof(coalesce(_data->'operations','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'materials','[]'))<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(_data->'operations','[]'))>100 OR jsonb_array_length(coalesce(_data->'materials','[]'))>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par ordre' USING ERRCODE='22023';
  END IF;
  _start:=CASE WHEN _data ? 'planned_start' THEN qerp_module_internal.eam_date(_data,'planned_start',NULL) ELSE _w.planned_start END;
  _end:=CASE WHEN _data ? 'planned_end' THEN qerp_module_internal.eam_date(_data,'planned_end',NULL) ELSE _w.planned_end END;
  IF _start IS NOT NULL AND _end IS NOT NULL AND _end<_start THEN
    RAISE EXCEPTION 'Ordre % : la fin prévue précède le début prévu',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET
    title=coalesce(qerp_module_internal.eam_text(_data,'title',200),_w.title),
    description=CASE WHEN _data ? 'description' THEN qerp_module_internal.eam_text(_data,'description',4000) ELSE _w.description END,
    priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_w.priority),
    planned_start=_start,planned_end=_end,equipment_id=_equipment,functional_location_id=_location,order_type=_type,
    version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  IF _data ? 'operations' THEN
    -- Numérotation temporaire pour éviter les collisions de séquence pendant la réécriture.
    UPDATE public.eam_work_order_operations SET seq=seq+500 WHERE tenant_id=_tenant AND work_order_id=_w.id AND seq<=499;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['id','description','planned_hours','crew_size','instructions','work_center_id','scheduled_on','assigned_to']);
      _seq:=_seq+1;
      _wc:=qerp_module_internal.eam_uuid(_line,'work_center_id');
      IF _wc IS NOT NULL THEN
        PERFORM 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_wc AND c.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
      END IF;
      _op_id:=qerp_module_internal.eam_uuid(_line,'id');
      IF _op_id IS NOT NULL THEN
        UPDATE public.eam_work_order_operations SET seq=_seq,description=qerp_module_internal.eam_text(_line,'description',500,true),
          planned_hours=coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),
          instructions=qerp_module_internal.eam_text(_line,'instructions',4000),work_center_id=_wc,
          crew_size=CASE WHEN _line ? 'crew_size' THEN qerp_module_internal.eam_crew(_line) ELSE crew_size END
         WHERE tenant_id=_tenant AND work_order_id=_w.id AND id=_op_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
      ELSE
        INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,crew_size)
        VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
                coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),qerp_module_internal.eam_text(_line,'instructions',4000),_wc,qerp_module_internal.eam_crew(_line))
        RETURNING id INTO _op_id;
      END IF;
      -- WM-2 : le jour et la personne de l'opération se préparent avec elle. Clé absente = valeur gardée.
      IF _line ? 'scheduled_on' THEN
        UPDATE public.eam_work_order_operations SET scheduled_on=qerp_module_internal.eam_date(_line,'scheduled_on',NULL)
         WHERE tenant_id=_tenant AND id=_op_id;
      END IF;
      IF _line ? 'assigned_to' THEN
        _user:=qerp_module_internal.eam_uuid(_line,'assigned_to');
        IF _user IS NOT NULL AND NOT qerp_module_internal.eam_member_with(_tenant,_user,ARRAY['maintenance.execute']) THEN
          RAISE EXCEPTION 'Technicien inconnu dans la société ou sans le droit d''exécuter la maintenance' USING ERRCODE='QG050';
        END IF;
        -- Même règle que l'affectation (E6) : indisponible au jour prévu, la société avertit ou bloque.
        _avail:=qerp_module_internal.eam_user_day(_tenant,_user,coalesce(
          (SELECT o.scheduled_on FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op_id),_start));
        IF _user IS NOT NULL AND _avail->>'state' IN ('absent','rest','holiday')
           AND (qerp_module_internal.eam_settings_of(_tenant)->>'block_unavailable_assignment')::boolean
           AND _user IS DISTINCT FROM (SELECT o.assigned_to FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op_id) THEN
          RAISE EXCEPTION 'Technicien indisponible le % (%)',to_char((_avail->>'day')::date,'DD/MM/YYYY'),
            CASE _avail->>'state' WHEN 'absent' THEN 'absent' WHEN 'rest' THEN 'repos' ELSE 'jour férié' END USING ERRCODE='QG050';
        END IF;
        UPDATE public.eam_work_order_operations SET
          assigned_at=CASE WHEN _user IS NULL THEN NULL WHEN assigned_to IS DISTINCT FROM _user THEN now() ELSE assigned_at END,
          assigned_by=CASE WHEN _user IS NULL THEN NULL WHEN assigned_to IS DISTINCT FROM _user THEN auth.uid() ELSE assigned_by END,
          assigned_to=_user
         WHERE tenant_id=_tenant AND id=_op_id;
      END IF;
      IF _op_id=ANY(_keep) THEN RAISE EXCEPTION 'Opération citée deux fois' USING ERRCODE='QG050'; END IF;
      _keep:=_keep||_op_id;
    END LOOP;
    DELETE FROM public.eam_work_order_operations WHERE tenant_id=_tenant AND work_order_id=_w.id AND NOT (id=ANY(_keep));
  END IF;
  IF _data ? 'materials' THEN
    DELETE FROM public.eam_work_order_materials WHERE tenant_id=_tenant AND work_order_id=_w.id;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'materials') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Pièce invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','warehouse_id','planned_quantity']);
      SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
      IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
      IF _item.status IS DISTINCT FROM 'active' OR coalesce(_item.item_type,'stock')<>'stock' THEN
        RAISE EXCEPTION 'Article % : seule une pièce stockée et active peut être prévue',_item.code USING ERRCODE='QG050';
      END IF;
      _wh:=qerp_module_internal.eam_uuid(_line,'warehouse_id',true);
      PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
      IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
      _qty:=qerp_module_internal.eam_number(_line,'planned_quantity',true);
      IF _qty<=0 THEN RAISE EXCEPTION 'Quantité prévue positive requise (article %)',_item.code USING ERRCODE='QG050'; END IF;
      BEGIN
        INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity)
        VALUES (_tenant,_w.id,_item.id,_wh,_qty);
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Article % prévu deux fois dans le même dépôt',_item.code USING ERRCODE='QG050';
      END;
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'update','{}');
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
