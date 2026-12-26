-- V506 : le technicien se choisit par son matricule et son poste, avec ou sans compte.
-- Un technicien = un membre qui peut exécuter la maintenance, ou un employé membre d'une équipe active d'un poste.
-- assigned_to et technician_id portent le compte de la personne, ou son numéro d'employé tant qu'elle n'a pas de compte.
COMMENT ON COLUMN public.eam_work_order_operations.assigned_to IS 'Technicien : compte de la personne, ou identifiant d''employé si elle n''a pas de compte (eam_person_of)';
COMMENT ON COLUMN public.eam_confirmations.technician_id IS 'Technicien : compte de la personne, ou identifiant d''employé si elle n''a pas de compte (eam_person_of)';

-- Même personne avant et après l'ouverture de son compte.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_person_of(_tenant uuid, _person uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT coalesce((SELECT e.user_id FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=_person),_person)
$function$;

-- Technicien valable au jour donné ; refus sinon. Rien en entrée = personne.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_technician(_tenant uuid, _person uuid, _day date)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid:=qerp_module_internal.eam_person_of(_tenant,_person);
BEGIN
  IF _id IS NULL OR qerp_module_internal.eam_member_with(_tenant,_id,ARRAY['maintenance.execute']) THEN RETURN _id; END IF;
  PERFORM 1 FROM public.employees e JOIN public.eam_crew_members m ON m.tenant_id=e.tenant_id AND m.employee_id=e.id
    JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
   WHERE e.tenant_id=_tenant AND _id IN (e.user_id,e.id) AND e.status='active' AND c.active
     AND (m.valid_to IS NULL OR m.valid_to>=coalesce(_day,CURRENT_DATE));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Technicien inconnu dans la société ou sans le droit d''exécuter la maintenance, et membre d''aucune équipe active' USING ERRCODE='QG050';
  END IF;
  RETURN _id;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_person_name(_user uuid)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT coalesce((SELECT nullif(btrim(p.full_name),'') FROM public.profiles p WHERE p.id=_user),(SELECT coalesce(nullif(btrim(concat_ws(' ',e.first_name,e.last_name)),''),e.matricule) FROM public.employees e WHERE e.id=_user),_user::text)
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_user_day(_tenant uuid, _user uuid, _day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _employee uuid;
BEGIN
  IF _user IS NULL OR _day IS NULL THEN RETURN jsonb_build_object('state','unknown','hours',NULL,'day',_day); END IF;
  SELECT e.id INTO _employee FROM public.employees e WHERE e.tenant_id=_tenant AND _user IN (e.user_id,e.id);
  IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown','hours',NULL,'day',_day); END IF;
  RETURN qerp_module_internal.eam_person_day(_tenant,_employee,_day,
           (qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean)||jsonb_build_object('day',_day);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_load_days(_tenant uuid, _from date, _to date, _center uuid DEFAULT NULL::uuid)
 RETURNS TABLE(operation_id uuid, work_center_id uuid, assigned_to uuid, crew integer, day date, hours numeric)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _o record; _wc public.eam_work_centers%ROWTYPE; _hr boolean; _shifts jsonb:='{}'; _key text; _shift numeric; _employee uuid;
  _left numeric; _part numeric; _d date; _last date; _held numeric;
BEGIN
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  FOR _o IN SELECT w.*,e.id AS employee FROM qerp_module_internal.eam_open_work(_tenant) w
      LEFT JOIN public.employees e ON e.tenant_id=_tenant AND w.assigned_to IN (e.user_id,e.id)
      WHERE w.hours>0 AND w.work_center_id IS NOT NULL AND (_center IS NULL OR w.work_center_id=_center)
        AND w.start_on<=_to AND w.end_on>=_from ORDER BY w.work_center_id LOOP
    IF _wc.id IS DISTINCT FROM _o.work_center_id THEN
      SELECT * INTO _wc FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_o.work_center_id;
    END IF;
    operation_id:=_o.operation_id; work_center_id:=_o.work_center_id; assigned_to:=_o.assigned_to; crew:=_o.crew;
    _left:=_o.hours; _last:=NULL; _held:=0;
    -- Déjà commencé et pas en retard : ce qui reste se fait à partir d'aujourd'hui.
    _d:=CASE WHEN _o.start_on<CURRENT_DATE AND _o.end_on>=CURRENT_DATE THEN CURRENT_DATE ELSE _o.start_on END;
    WHILE _d<=_o.end_on AND _left>0 LOOP
      _shift:=NULL;
      -- La rotation de la personne affectée passe avant celle du poste.
      IF _o.employee IS NOT NULL THEN _shift:=(qerp_module_internal.eam_person_day(_tenant,_o.employee,_d,_hr)->>'hours')::numeric; END IF;
      IF _shift IS NULL THEN
        _key:=_wc.id::text||_d::text;
        IF NOT _shifts ? _key THEN _shifts:=_shifts||jsonb_build_object(_key,qerp_module_internal.eam_shift_hours(_wc,_d,_hr)); END IF;
        _shift:=(_shifts->>_key)::numeric;
      END IF;
      IF _shift>0 THEN
        -- Le jour travaillé précédent est rendu dès qu'un autre suit ; le dernier porte ce qui ne tient pas.
        IF _last IS NOT NULL THEN day:=_last; hours:=_held; RETURN NEXT; END IF;
        _part:=least(_left,_shift*_o.crew); _left:=_left-_part; _last:=_d; _held:=_part;
      END IF;
      _d:=_d+1;
    END LOOP;
    -- Aucun jour travaillé avant la fin : tout reste au jour prévu, face à une capacité nulle.
    day:=coalesce(_last,CASE WHEN _o.start_on<CURRENT_DATE AND _o.end_on>=CURRENT_DATE THEN CURRENT_DATE ELSE _o.start_on END);
    hours:=_held+_left;
    RETURN NEXT;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_assign_operation(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _op public.eam_work_order_operations%ROWTYPE; _user uuid; _avail jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id','user_id']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  SELECT * INTO _op FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id
     AND o.id=qerp_module_internal.eam_uuid(_data,'operation_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  _user:=qerp_module_internal.eam_uuid(_data,'user_id');
  _user:=qerp_module_internal.eam_technician(_tenant,_user,coalesce(_op.scheduled_on,_w.planned_start::date));
  -- E6 : disponibilité au jour prévu de l'opération (sinon début prévu de l'ordre). Avertit ; bloque si la société l'a choisi.
  _avail:=qerp_module_internal.eam_user_day(_tenant,_user,coalesce(_op.scheduled_on,_w.planned_start::date));
  IF _user IS NOT NULL AND _user IS DISTINCT FROM _op.assigned_to AND _avail->>'state' IN ('absent','rest','holiday')
     AND (qerp_module_internal.eam_settings_of(_tenant)->>'block_unavailable_assignment')::boolean THEN
    RAISE EXCEPTION 'Technicien indisponible le % (%)',to_char((_avail->>'day')::date,'DD/MM/YYYY'),
      CASE _avail->>'state' WHEN 'absent' THEN 'absent' WHEN 'rest' THEN 'repos' ELSE 'jour férié' END USING ERRCODE='QG050';
  END IF;
  IF _user IS DISTINCT FROM _op.assigned_to THEN
    UPDATE public.eam_work_order_operations SET assigned_to=_user,
      assigned_at=CASE WHEN _user IS NULL THEN NULL ELSE now() END,assigned_by=CASE WHEN _user IS NULL THEN NULL ELSE auth.uid() END
     WHERE tenant_id=_tenant AND id=_op.id;
    UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
    PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'assign_operation',
      jsonb_build_object('operation_id',_op.id,'seq',_op.seq,'from',_op.assigned_to,'to',_user));
  END IF;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id),
    'availability',CASE WHEN _user IS NULL THEN NULL ELSE _avail-'hours' END);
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
        _user:=qerp_module_internal.eam_technician(_tenant,_user,coalesce(
          (SELECT o.scheduled_on FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op_id),_start));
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

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date; _count integer; _rate numeric; _conf uuid;
  _final boolean; _seq integer; _tech uuid; _assigned uuid; _only boolean; _from timestamptz; _to timestamptz; _left numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id','work_date','hours','technician_name','technician_id','final','notes','started_at','ended_at','remaining_hours']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  _op:=qerp_module_internal.eam_uuid(_data,'operation_id');
  IF _op IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id AND o.id=_op;
    IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  ELSE
    SELECT count(*),min(o.id::text)::uuid INTO _count,_op FROM public.eam_work_order_operations o
     WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
    IF _count<>1 THEN
      RAISE EXCEPTION 'Ordre % : choisissez l''opération confirmée (l''ordre en compte %)',_w.number,_count USING ERRCODE='QG050';
    END IF;
  END IF;
  -- Le temps réel est toujours saisi : il n'est jamais recopié depuis le temps prévu.
  -- V468 : début et fin des travaux. Donnés tous les deux, ils fixent la durée quand elle n'est pas saisie.
  IF _data->>'started_at' IS NOT NULL THEN _from:=qerp_module_internal.eam_moment(_data,'started_at'); END IF;
  IF _data->>'ended_at' IS NOT NULL THEN _to:=qerp_module_internal.eam_moment(_data,'ended_at'); END IF;
  IF _from IS NOT NULL AND _to IS NOT NULL AND (_to<_from OR _to-_from>interval '24 hours') THEN
    RAISE EXCEPTION 'Fin des travaux : après le début, et 24 heures au plus par saisie' USING ERRCODE='QG050';
  END IF;
  IF _data->>'hours' IS NULL AND _from IS NOT NULL AND _to IS NOT NULL THEN
    _hours:=round((extract(epoch FROM _to-_from)/3600)::numeric,2);
  ELSE
    _hours:=qerp_module_internal.eam_number(_data,'hours',true);
  END IF;
  _left:=qerp_module_internal.eam_number(_data,'remaining_hours');
  IF _left IS NOT NULL AND (_left<0 OR _left>9999 OR round(_left,2)<>_left) THEN
    RAISE EXCEPTION 'Travail restant : entre 0 et 9999 heures' USING ERRCODE='QG050';
  END IF;
  _final:=qerp_module_internal.eam_bool(_data,'final',false);
  IF _final AND coalesce(_left,0)>0 THEN
    RAISE EXCEPTION 'Opération terminée : il ne peut pas rester de travail' USING ERRCODE='QG050';
  END IF;
  IF _hours<0 OR _hours>24 OR round(_hours,2)<>_hours OR (_hours=0 AND NOT _final) THEN
    RAISE EXCEPTION 'Durée réelle entre 0,01 et 24 heures requise' USING ERRCODE='QG050';
  END IF;
  IF _hours=0 AND qerp_module_internal.eam_text(_data,'notes',2000) IS NULL THEN
    RAISE EXCEPTION 'Opération terminée sans temps supplémentaire : indiquez la raison en note' USING ERRCODE='QG050';
  END IF;
  -- Une opération déjà terminée ne se termine pas deux fois : on contre-passe d'abord.
  SELECT o.seq INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op;
  IF _final AND NOT _seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,_w.id)) THEN
    RAISE EXCEPTION 'Ordre % : opération % déjà terminée, contre-passez sa confirmation finale avant d''en saisir une autre',_w.number,_seq
      USING ERRCODE='QG050';
  END IF;
  _date:=qerp_module_internal.eam_date(_data,'work_date',coalesce(_from::date,_to::date,CURRENT_DATE));
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- V506 : la personne qui a travaillé se choisit (l'appelant par défaut), son nom ne se saisit plus.
  IF qerp_module_internal.eam_text(_data,'technician_name',200) IS NOT NULL THEN
    RAISE EXCEPTION 'Choisissez le technicien dans la liste : son nom ne se saisit plus' USING ERRCODE='QG050';
  END IF;
  _tech:=qerp_module_internal.eam_technician(_tenant,coalesce(qerp_module_internal.eam_uuid(_data,'technician_id'),auth.uid()),_date);
  -- Réglage « seul l'affecté saisit son temps » : sur une opération affectée, le temps va à l'affecté ; un autre ne le saisit
  -- pour lui qu'avec le droit de planifier. Une opération non affectée reste ouverte à tous.
  SELECT qerp_module_internal.eam_person_of(_tenant,o.assigned_to) INTO _assigned FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op;
  _only:=(qerp_module_internal.eam_settings_of(_tenant)->>'assignee_only_confirms')::boolean;
  IF _only AND _assigned IS NOT NULL AND _tech<>_assigned THEN
    RAISE EXCEPTION 'Ordre % : l''opération % est affectée à %, seul son temps s''y saisit (réglage de la société)',
      _w.number,_seq,qerp_module_internal.eam_person_name(_assigned) USING ERRCODE='QG050';
  END IF;
  IF _only AND _assigned IS NOT NULL AND auth.uid()<>_assigned AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    RAISE EXCEPTION 'Ordre % : saisir le temps de % demande le droit de planifier la maintenance (réglage de la société)',
      _w.number,qerp_module_internal.eam_person_name(_assigned) USING ERRCODE='42501';
  END IF;
  -- D-A : taux du poste figé à la saisie.
  SELECT c.hourly_rate INTO _rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id WHERE o.tenant_id=_tenant AND o.id=_op;
  _conf:=gen_random_uuid();
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name,hourly_rate,technician_id,started_at,ended_at,remaining_hours)
  VALUES (_conf,_tenant,_w.id,_op,_date,_hours,_final,
    qerp_module_internal.eam_person_name(_tech),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name(),_rate,_tech,_from,_to,_left);
  PERFORM qerp_module_internal.eam_post_confirmation_labour(_tenant,_w,_conf);
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',_final,'work_date',_date,'operation_id',_op,'technician_id',_tech));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_start_operation(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _o public.eam_work_order_operations%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  SELECT * INTO _o FROM public.eam_work_order_operations o
   WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id AND o.id=qerp_module_internal.eam_uuid(_data,'operation_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  IF NOT _o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,_w.id)) THEN
    RAISE EXCEPTION 'Ordre % : opération % déjà terminée',_w.number,_o.seq USING ERRCODE='QG050';
  END IF;
  IF _o.started_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % : opération % déjà démarrée',_w.number,_o.seq USING ERRCODE='QG050';
  END IF;
  -- Même réglage que la saisie du temps : une opération affectée ne se démarre que par l'affecté, ou avec le droit de planifier.
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'assignee_only_confirms')::boolean AND _o.assigned_to IS NOT NULL
     AND qerp_module_internal.eam_person_of(_tenant,_o.assigned_to)<>auth.uid() AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    RAISE EXCEPTION 'Ordre % : l''opération % est affectée à % (réglage de la société)',
      _w.number,_o.seq,qerp_module_internal.eam_person_name(_o.assigned_to) USING ERRCODE='42501';
  END IF;
  UPDATE public.eam_work_order_operations SET started_at=now(),started_by=auth.uid() WHERE tenant_id=_tenant AND id=_o.id;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'start_operation',jsonb_build_object('operation_id',_o.id,'seq',_o.seq));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_technicians(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _plan boolean; _day date; _at date;
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan','maintenance.execute','maintenance.reports']) THEN
    RAISE EXCEPTION 'Droit requis : planifier, exécuter ou consulter les rapports de maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['day']);
  -- E6 : avec un jour, la disponibilité et la charge de chacun, pour la planification seulement (aucun motif).
  _plan:=_data ? 'day' AND qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan']);
  _day:=qerp_module_internal.eam_date(_data,'day',NULL); _at:=coalesce(_day,CURRENT_DATE);
  RETURN (WITH member AS (
      SELECT m.employee_id,m.valid_from,m.valid_to,c.work_center_id FROM public.eam_crew_members m
        JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
       WHERE m.tenant_id=_tenant AND c.active AND (m.valid_to IS NULL OR m.valid_to>=_at)),
    person AS (
      SELECT p.id,(SELECT e.id FROM public.employees e WHERE e.tenant_id=_tenant AND e.user_id=p.id LIMIT 1) AS employee_id
        FROM public.profiles p WHERE p.tenant_id=_tenant AND public.has_permission(p.id,'maintenance.execute') IS TRUE
      UNION
      SELECT coalesce(e.user_id,e.id),e.id FROM public.employees e
       WHERE e.tenant_id=_tenant AND e.status='active' AND e.id IN (SELECT employee_id FROM member)),
    work AS (SELECT qerp_module_internal.eam_person_of(_tenant,l.assigned_to) AS id,sum(l.hours/l.crew) AS hours
        FROM qerp_module_internal.eam_load_days(_tenant,_day,_day) l WHERE _plan AND _day IS NOT NULL AND l.day=_day AND l.assigned_to IS NOT NULL GROUP BY 1)
    SELECT jsonb_build_object('technicians',coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,
        'matricule',(SELECT e.matricule FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=x.employee_id),
        'work_centers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'name',c.name) ORDER BY c.code) FROM public.eam_work_centers c
           WHERE c.tenant_id=_tenant AND c.id IN (SELECT m.work_center_id FROM member m WHERE m.employee_id=x.employee_id AND m.valid_from<=_at)),'[]'::jsonb))
        ||CASE WHEN _plan THEN (SELECT jsonb_build_object('availability',a->>'state','capacity',(a->>'hours')::numeric,
             'load',round(coalesce((SELECT w.hours FROM work w WHERE w.id=x.id),0),2)) FROM qerp_module_internal.eam_user_day(_tenant,x.id,_day) a)
          ELSE '{}'::jsonb END ORDER BY lower(x.name),x.id),'[]'::jsonb))
      FROM (SELECT person.id,person.employee_id,qerp_module_internal.eam_person_name(person.id) AS name FROM person) x);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_center_people(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _center uuid; _from date; _to date; _hr boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['work_center_id','from','to']);
  _center:=qerp_module_internal.eam_uuid(_data,'work_center_id',true);
  IF NOT EXISTS (SELECT 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_center) THEN
    RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+27);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  RETURN (
    WITH op AS (
      SELECT qerp_module_internal.eam_person_of(_tenant,l.assigned_to) AS assigned_to,l.day,sum(l.hours/l.crew) AS hours,sum(l.hours) AS total
        FROM qerp_module_internal.eam_load_days(_tenant,_from,_to,_center) l
       WHERE l.day BETWEEN _from AND _to GROUP BY 1,2),
    member AS (
      SELECT DISTINCT m.employee_id,qerp_module_internal.eam_person_of(_tenant,m.employee_id) AS user_id
        FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
       WHERE m.tenant_id=_tenant AND c.work_center_id=_center AND c.active
         AND m.valid_from<=_to AND (m.valid_to IS NULL OR m.valid_to>=_from)),
    person AS (
      SELECT employee_id::text AS id,employee_id,user_id,qerp_module_internal.eam_employee_name(_tenant,employee_id) AS name,true AS in_crew FROM member
      UNION ALL
      SELECT DISTINCT op.assigned_to::text,NULL::uuid,op.assigned_to,qerp_module_internal.eam_person_name(op.assigned_to),false FROM op
       WHERE op.assigned_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user_id=op.assigned_to))
    SELECT jsonb_build_object('from',_from,'to',_to,
      'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'in_crew',p.in_crew,
          'days',(SELECT jsonb_agg(jsonb_build_object('day',d::date,
              -- Hors de l'équipe ce jour-là, la présence n'est pas connue pour ce poste.
              'capacity',CASE WHEN p.in_crew AND EXISTS (SELECT 1 FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
                    WHERE m.tenant_id=_tenant AND m.employee_id=p.employee_id AND c.work_center_id=_center AND c.active
                      AND d::date>=m.valid_from AND (m.valid_to IS NULL OR d::date<=m.valid_to))
                THEN coalesce((qerp_module_internal.eam_person_day(_tenant,p.employee_id,d::date,_hr)->>'hours')::numeric,0) END,
              'load',coalesce((SELECT round(op.hours,2) FROM op WHERE op.assigned_to=p.user_id AND op.day=d::date),0)) ORDER BY d)
            FROM generate_series(_from::timestamp,_to::timestamp,interval '1 day') d)) ORDER BY p.in_crew DESC,lower(p.name),p.id) FROM person p),'[]'::jsonb),
      'unassigned',(SELECT coalesce(sum(op.total),0) FROM op WHERE op.assigned_to IS NULL)));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_week_resources(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _first date; _last date; _center uuid; _hr boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['week','work_center_id']);
  _first:=date_trunc('week',qerp_module_internal.eam_date(_data,'week',CURRENT_DATE))::date; _last:=_first+6;
  _center:=qerp_module_internal.eam_uuid(_data,'work_center_id');
  IF _center IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_center) THEN
    RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  RETURN (WITH day AS (SELECT _first+g AS d FROM generate_series(0,6) g),
  -- Terminée dans sa semaine : même règle que le respect du planning (V486).
  op AS (
    SELECT o.id,o.seq,o.description,o.scheduled_on AS d,coalesce(o.planned_hours,0) AS hours,coalesce(o.crew_size,1) AS crew,qerp_module_internal.eam_person_of(_tenant,o.assigned_to) AS assigned_to,
        w.id AS order_id,w.number,w.title,w.emergency,wc.code AS center,
        EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=o.tenant_id AND c.work_order_id=o.work_order_id
            AND (c.operation_id=o.id OR c.operation_id IS NULL) AND c.is_final AND c.reversal_of IS NULL AND c.work_date<=_last
            AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)) AS done
      FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
      LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
     WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _first AND _last AND w.status<>'cancelled'
       AND (_center IS NULL OR o.work_center_id=_center)),
  -- Travail ajouté : urgence, ou heures passées sur une opération qui n'était pas prévue cette semaine-là.
  spent AS (
    SELECT c.work_date AS d,qerp_module_internal.eam_person_of(_tenant,c.technician_id) AS technician_id,c.hours,
        w.emergency OR coalesce(o.added_after_release,false)
          OR NOT EXISTS (SELECT 1 FROM public.eam_work_order_operations x WHERE x.tenant_id=c.tenant_id AND x.work_order_id=c.work_order_id
              AND (c.operation_id IS NULL OR x.id=c.operation_id) AND x.scheduled_on BETWEEN _first AND _last) AS extra
      FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
      LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
     WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _first AND _last AND (_center IS NULL OR o.work_center_id=_center)
    UNION ALL
    SELECT n.observed_at::date,n.reported_by,n.activity_hours,true FROM public.eam_notifications n
     WHERE n.tenant_id=_tenant AND n.activity_hours IS NOT NULL AND n.observed_at::date BETWEEN _first AND _last AND _center IS NULL),
  member AS (
    SELECT DISTINCT m.employee_id,qerp_module_internal.eam_person_of(_tenant,m.employee_id) AS user_id
      FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
     WHERE m.tenant_id=_tenant AND c.active AND (_center IS NULL OR c.work_center_id=_center)
       AND m.valid_from<=_last AND (m.valid_to IS NULL OR m.valid_to>=_first)),
  person AS (
    SELECT employee_id::text AS id,employee_id,user_id,qerp_module_internal.eam_employee_name(_tenant,employee_id) AS name FROM member
    UNION ALL
    SELECT u.id::text,NULL,u.id,qerp_module_internal.eam_person_name(u.id)
      FROM (SELECT assigned_to AS id FROM op UNION SELECT technician_id FROM spent) u
     WHERE u.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user_id=u.id))
  SELECT jsonb_build_object('from',_first,'to',_last,'today',CURRENT_DATE,
    'days',(SELECT jsonb_agg(jsonb_build_object('day',day.d,
        'available',(SELECT round(coalesce(sum(qerp_module_internal.eam_capacity(c,day.d)),0),2) FROM public.eam_work_centers c
           WHERE c.tenant_id=_tenant AND c.active AND (_center IS NULL OR c.id=_center)),
        'planned',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.d=day.d),
        'done',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.d=day.d AND op.done),
        'operations',(SELECT count(*) FROM op WHERE op.d=day.d),
        'operations_done',(SELECT count(*) FROM op WHERE op.d=day.d AND op.done),
        'actual',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.d=day.d),
        'extra',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.d=day.d AND s.extra)) ORDER BY day.d) FROM day),
    'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'in_crew',p.employee_id IS NOT NULL,
        'days',(SELECT jsonb_agg(jsonb_build_object('day',day.d)||CASE WHEN p.employee_id IS NULL
              THEN jsonb_build_object('state','unknown','capacity',NULL)
              ELSE (SELECT jsonb_build_object('state',x->>'state','capacity',(x->>'hours')::numeric)
                FROM qerp_module_internal.eam_person_day(_tenant,p.employee_id,day.d,_hr) x) END
            ||jsonb_build_object('planned',(SELECT round(coalesce(sum(op.hours/op.crew),0),2) FROM op WHERE op.assigned_to=p.user_id AND op.d=day.d),
              'actual',(SELECT coalesce(sum(s.hours),0) FROM spent s WHERE s.technician_id=p.user_id AND s.d=day.d)) ORDER BY day.d) FROM day))
        ORDER BY (p.employee_id IS NULL),lower(p.name),p.id) FROM person p),'[]'),
    'unassigned',(SELECT coalesce(sum(op.hours),0) FROM op WHERE op.assigned_to IS NULL AND NOT op.done),
    'pending',coalesce((SELECT jsonb_agg(x.j ORDER BY x.d,x.number,x.seq) FROM (SELECT op.d,op.number,op.seq,jsonb_build_object('id',op.id,
          'order_id',op.order_id,'number',op.number,'title',op.title,'seq',op.seq,'description',op.description,'day',op.d,'hours',op.hours,
          'center',op.center,'person',qerp_module_internal.eam_person_name(op.assigned_to)) AS j
        FROM op WHERE NOT op.done AND op.d<CURRENT_DATE ORDER BY op.d,op.number,op.seq LIMIT 200) x),'[]'),
    'reasons',coalesce((SELECT jsonb_agg(jsonb_build_object('label',x.label,'orders',x.n) ORDER BY x.n DESC,x.label) FROM (
        SELECT f.label,count(DISTINCT s.work_order_id) AS n FROM public.eam_order_reschedules s
          LEFT JOIN public.eam_references f ON f.tenant_id=s.tenant_id AND f.id=s.reason_id
         WHERE s.tenant_id=_tenant AND s.old_start BETWEEN _first AND _last AND s.new_start>s.old_start
           AND (_center IS NULL OR EXISTS (SELECT 1 FROM public.eam_work_order_operations o
             WHERE o.tenant_id=s.tenant_id AND o.work_order_id=s.work_order_id AND o.work_center_id=_center))
         GROUP BY f.label) x),'[]')));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_technician_hours(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _months integer; _today date:=CURRENT_DATE; _first date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['months']);
  IF _data ? 'months' AND coalesce(_data->>'months','') NOT IN ('3','6','12') THEN
    RAISE EXCEPTION 'Période : 3, 6 ou 12 mois' USING ERRCODE='22023';
  END IF;
  _months:=coalesce((_data->>'months')::integer,6);
  _first:=(date_trunc('month',_today)-make_interval(months=>_months-1))::date;
  RETURN (WITH m AS (
      SELECT g::date AS month,row_number() OVER (ORDER BY g) AS i
        FROM generate_series(_first::timestamp,date_trunc('month',_today),interval '1 month') g),
    c AS (
      SELECT qerp_module_internal.eam_person_of(_tenant,c.technician_id) AS technician_id,CASE WHEN c.technician_id IS NULL THEN coalesce(nullif(btrim(c.technician_name),''),'?') END AS free_name,
             date_trunc('month',c.work_date)::date AS month,sum(c.hours) AS hours
        FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_date BETWEEN _first AND _today
       GROUP BY 1,2,3),
    p AS (SELECT DISTINCT technician_id,free_name FROM c),
    t AS (
      SELECT p.technician_id,p.free_name,
             (SELECT jsonb_agg(coalesce((SELECT c.hours FROM c WHERE c.technician_id IS NOT DISTINCT FROM p.technician_id
                AND c.free_name IS NOT DISTINCT FROM p.free_name AND c.month=m.month),0) ORDER BY m.i) FROM m) AS hours,
             (SELECT sum(c.hours) FROM c WHERE c.technician_id IS NOT DISTINCT FROM p.technician_id
                AND c.free_name IS NOT DISTINCT FROM p.free_name) AS total
        FROM p)
    SELECT jsonb_build_object('months',_months,'today',_today,
      'points',(SELECT jsonb_agg(jsonb_build_object('month',to_char(m.month,'YYYY-MM'),'from',m.month,
          'to',least((m.month+interval '1 month')::date-1,_today),'partial',(m.month+interval '1 month')::date-1>_today) ORDER BY m.i) FROM m),
      'totals',(SELECT jsonb_agg((SELECT coalesce(sum(c.hours),0) FROM c WHERE c.month=m.month) ORDER BY m.i) FROM m),
      'technicians',coalesce((SELECT jsonb_agg(jsonb_build_object('technician_id',t.technician_id,
          'name',coalesce(qerp_module_internal.eam_person_name(t.technician_id),t.free_name),
          'matricule',(SELECT e.matricule FROM public.employees e WHERE e.tenant_id=_tenant AND t.technician_id IN (e.user_id,e.id) LIMIT 1),'attributed',t.technician_id IS NOT NULL,'hours',t.hours,'total',t.total)
          ORDER BY t.total DESC,coalesce(qerp_module_internal.eam_person_name(t.technician_id),t.free_name)) FROM t),'[]'::jsonb)));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_my_work(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(x.item ORDER BY x.day NULLS LAST,x.priority,x.number,x.seq) FROM (
    SELECT coalesce(o.scheduled_on,w.planned_start::date) AS day,w.priority,w.number,o.seq,jsonb_build_object(
      'order_id',w.id,'order_number',w.number,'order_version',w.version,'order_status',w.status,'order_type',w.order_type,
      'priority',w.priority,'title',w.title,'requires_shutdown',w.requires_shutdown,
      'equipment_code',e.code,'equipment_name',e.name,
      'operation_id',o.id,'seq',o.seq,'description',o.description,'instructions',o.instructions,
      'planned_hours',o.planned_hours,'started_at',o.started_at,'equipment_id',w.equipment_id,
      'work_center_code',(SELECT c.code FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=o.work_center_id),
      'notification_number',(SELECT n.number FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=w.notification_id),
      'breakdown_open',coalesce((SELECT n.breakdown AND n.breakdown_end IS NULL FROM public.eam_notifications n
         WHERE n.tenant_id=_tenant AND n.id=w.notification_id),false),
      'waiting',qerp_module_internal.eam_open_wait(_tenant,w.id),
      'pending_checks',qerp_module_internal.eam_missing_checks(_tenant,w.id,o.id),
      'parts_to_issue',(SELECT count(*) FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.work_order_id=w.id
         AND m.planned_quantity-m.issued_quantity+m.returned_quantity>0),
      'open_operations',cardinality(qerp_module_internal.eam_unfinished_operations(_tenant,w.id)),'scheduled_on',coalesce(o.scheduled_on,w.planned_start::date),
      'availability',qerp_module_internal.eam_user_day(_tenant,auth.uid(),coalesce(o.scheduled_on,w.planned_start::date))->>'state',
      'my_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c
         WHERE c.tenant_id=_tenant AND c.operation_id=o.id AND qerp_module_internal.eam_person_of(_tenant,c.technician_id)=auth.uid()),
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.operation_id=o.id)) AS item
    FROM public.eam_work_order_operations o
    JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    LEFT JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
   WHERE o.tenant_id=_tenant AND o.assigned_to IN (SELECT auth.uid() UNION ALL SELECT e.id FROM public.employees e WHERE e.tenant_id=_tenant AND e.user_id=auth.uid()) AND w.status IN ('released','in_progress')
     AND o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,w.id))) x),'[]'::jsonb));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
