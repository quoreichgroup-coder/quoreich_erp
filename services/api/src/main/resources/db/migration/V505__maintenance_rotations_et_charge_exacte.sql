-- Maintenance après MVP, WM-5 (suite) : rotations sans liste nominative et charge exacte des postes de travail.
-- Capacité : une équipe suit son cycle (7/7, 14/14, 5/2…), avec ses membres ou, à défaut, avec son effectif.
-- Charge (modèle SAP) : heures restantes d'une opération, réparties sur les jours travaillés entre son jour prévu et la fin
-- de l'ordre. Ce qui ne tient pas avant la fin reste sur le dernier jour travaillé : la surcharge se voit, rien n'est caché.

-- Effectif d'une équipe dont les personnes ne sont pas nommées (facultatif ; NULL = seuls les membres comptent).
ALTER TABLE public.eam_crews ADD COLUMN IF NOT EXISTS headcount integer CHECK (headcount BETWEEN 1 AND 500);

-- Journée type d'une équipe : son cycle, sinon le calendrier du poste ; jours exceptionnels et fériés RH compris, congés exclus.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_crew_shift(_tenant uuid, _crew public.eam_crews, _day date, _hr_holidays boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _wc public.eam_work_centers%ROWTYPE; _cycle numeric[]; _hours numeric; _exception numeric; _len integer;
BEGIN
  SELECT * INTO _wc FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_crew.work_center_id;
  SELECT d.hours INTO _exception FROM public.eam_calendar_days d
   WHERE d.tenant_id=_tenant AND d.calendar_id=_wc.calendar_id AND d.day=_day;
  IF _crew.rotation_id IS NOT NULL THEN
    SELECT p.day_hours INTO _cycle FROM public.eam_rotation_patterns p WHERE p.tenant_id=_tenant AND p.id=_crew.rotation_id;
    _len:=cardinality(_cycle);
    -- Modulo positif : un jour antérieur au premier jour du cycle tombe aussi dans le cycle.
    _hours:=_cycle[(((_day-_crew.cycle_start)%_len)+_len)%_len+1];
  ELSIF _exception IS NULL AND NOT extract(isodow FROM _day)::smallint=ANY(coalesce((SELECT c.working_days FROM public.eam_calendars c
          WHERE c.tenant_id=_tenant AND c.id=_wc.calendar_id),ARRAY[1,2,3,4,5]::smallint[])) THEN
    _hours:=0;
  ELSE
    _hours:=_wc.hours_per_day;
  END IF;
  IF _exception IS NOT NULL THEN _hours:=least(_hours,_exception); END IF;
  IF _hours<=0 THEN RETURN jsonb_build_object('state','rest','hours',0); END IF;
  IF _exception IS NULL AND _hr_holidays AND public.company_module_active('HR')
     AND EXISTS (SELECT 1 FROM public.hr_holiday_dates(_tenant,_day,_day)) THEN
    RETURN jsonb_build_object('state','holiday','hours',0);
  END IF;
  RETURN jsonb_build_object('state','work','hours',_hours);
END $function$;

-- Présence d'une personne : journée de son équipe, moins ses absences approuvées. Mêmes états qu'avant.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_person_day(_tenant uuid, _employee uuid, _day date, _hr_holidays boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _crew public.eam_crews%ROWTYPE; _shift jsonb; _hours numeric; _hr boolean:=public.company_module_active('HR');
  _day_leave boolean:=false; _hour_leave numeric:=0;
BEGIN
  IF _hr THEN
    SELECT coalesce(bool_or(t.unit='day'),false),
           coalesce(sum(CASE WHEN t.unit='hour' THEN r.quantity/((r.end_date-r.start_date)+1) END),0)
      INTO _day_leave,_hour_leave
      FROM public.hr_time_requests r JOIN public.hr_time_types t ON t.tenant_id=r.tenant_id AND t.id=r.type_id
     WHERE r.tenant_id=_tenant AND r.employee_id=_employee AND r.status='approved' AND t.kind IN ('absence','leave')
       AND _day BETWEEN r.start_date AND r.end_date;
  END IF;
  SELECT c.* INTO _crew FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
   WHERE m.tenant_id=_tenant AND m.employee_id=_employee AND c.active AND _day>=m.valid_from AND (m.valid_to IS NULL OR _day<=m.valid_to)
   ORDER BY m.valid_from DESC LIMIT 1;
  IF NOT FOUND THEN
    IF _day_leave THEN RETURN jsonb_build_object('state','absent','hours',NULL); END IF;
    IF _hr AND _hr_holidays AND EXISTS (SELECT 1 FROM public.hr_holiday_dates(_tenant,_day,_day)) THEN
      RETURN jsonb_build_object('state','holiday','hours',NULL);
    END IF;
    RETURN jsonb_build_object('state','unknown','hours',NULL);
  END IF;
  _shift:=qerp_module_internal.eam_crew_shift(_tenant,_crew,_day,_hr_holidays);
  IF _shift->>'state'<>'work' THEN RETURN _shift; END IF;
  IF _day_leave THEN RETURN jsonb_build_object('state','absent','hours',0); END IF;
  IF _hour_leave>0 THEN
    _hours:=greatest((_shift->>'hours')::numeric-_hour_leave,0);
    RETURN jsonb_build_object('state',CASE WHEN _hours=0 THEN 'absent' ELSE 'partial' END,'hours',_hours);
  END IF;
  RETURN _shift;
END $function$;

-- Capacité d'un poste un jour donné. Une équipe sans membre ce jour-là compte son effectif s'il est renseigné, sinon rien.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_capacity(_wc eam_work_centers, _day date)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _hr boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active) THEN
    _hr:=(qerp_module_internal.eam_settings_of(_wc.tenant_id)->>'hr_holidays_off')::boolean;
    RETURN coalesce((SELECT sum(coalesce((qerp_module_internal.eam_person_day(_wc.tenant_id,m.employee_id,_day,_hr)->>'hours')::numeric,0))
      FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
     WHERE m.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active
       AND _day>=m.valid_from AND (m.valid_to IS NULL OR _day<=m.valid_to)),0)
     +coalesce((SELECT sum(c.headcount*(qerp_module_internal.eam_crew_shift(_wc.tenant_id,c,_day,_hr)->>'hours')::numeric)
      FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active AND c.headcount IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.eam_crew_members m WHERE m.tenant_id=c.tenant_id AND m.crew_id=c.id
         AND _day>=m.valid_from AND (m.valid_to IS NULL OR _day<=m.valid_to))),0);
  END IF;
  RETURN (SELECT CASE
    WHEN d.hours IS NOT NULL THEN least(d.hours,_wc.hours_per_day)*_wc.headcount
    WHEN extract(isodow FROM _day)::smallint=ANY(coalesce(c.working_days,ARRAY[1,2,3,4,5]::smallint[])) THEN _wc.hours_per_day*_wc.headcount
    ELSE 0 END
  FROM (SELECT 1) one
  LEFT JOIN public.eam_calendars c ON c.tenant_id=_wc.tenant_id AND c.id=_wc.calendar_id
  LEFT JOIN public.eam_calendar_days d ON d.tenant_id=_wc.tenant_id AND d.calendar_id=_wc.calendar_id AND d.day=_day);
END $function$;

-- Durée du poste d'une personne ce jour-là : la plus longue des équipes présentes, sinon la journée du calendrier.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_shift_hours(_wc eam_work_centers, _day date, _hr_holidays boolean)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active) THEN
    RETURN coalesce((SELECT max((qerp_module_internal.eam_crew_shift(_wc.tenant_id,c,_day,_hr_holidays)->>'hours')::numeric)
      FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active
       AND (c.headcount IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_crew_members m WHERE m.tenant_id=c.tenant_id AND m.crew_id=c.id
         AND _day>=m.valid_from AND (m.valid_to IS NULL OR _day<=m.valid_to)))),0);
  END IF;
  RETURN qerp_module_internal.eam_capacity(_wc,_day)/greatest(_wc.headcount,1);
END $function$;

-- Travail restant des ordres ouverts, une ligne par opération non terminée. Jour : celui de l'opération, sinon le début de l'ordre.
-- Restant : dernier reste déclaré, sinon prévu moins heures confirmées (même règle que le carnet).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_open_work(_tenant uuid)
 RETURNS TABLE(operation_id uuid, work_order_id uuid, work_center_id uuid, assigned_to uuid, crew integer, hours numeric, start_on date, end_on date)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH alive AS (SELECT c.* FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.reversal_of IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)),
  spent AS (SELECT a.operation_id,sum(a.hours) AS hours,(array_agg(a.remaining_hours ORDER BY a.created_at DESC,a.id DESC))[1] AS remaining
      FROM alive a WHERE a.operation_id IS NOT NULL GROUP BY a.operation_id)
  SELECT o.id,o.work_order_id,o.work_center_id,o.assigned_to,coalesce(o.crew_size,1)::integer,
      greatest(coalesce(s.remaining,coalesce(o.planned_hours,0)-coalesce(s.hours,0)),0),
      coalesce(o.scheduled_on,w.planned_start::date),
      greatest(coalesce(o.scheduled_on,w.planned_start::date),coalesce(w.planned_end,w.planned_start)::date)
    FROM public.eam_work_orders w JOIN public.eam_work_order_operations o ON o.tenant_id=w.tenant_id AND o.work_order_id=w.id
    LEFT JOIN spent s ON s.operation_id=o.id
   WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
     AND NOT EXISTS (SELECT 1 FROM alive a WHERE a.is_final AND a.work_order_id=w.id AND (a.operation_id=o.id OR a.operation_id IS NULL))
$function$;

-- Charge jour par jour des opérations qui touchent la fenêtre (tous les jours de l'opération sont rendus : l'appelant filtre).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_load_days(_tenant uuid, _from date, _to date, _center uuid DEFAULT NULL)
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
      LEFT JOIN public.employees e ON e.tenant_id=_tenant AND e.user_id=w.assigned_to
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

-- Équipe : effectif facultatif, pour une équipe dont les personnes ne sont pas nommées.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_crew(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; _row public.eam_crews%ROWTYPE; _wc uuid; _rot uuid; _start date; _m jsonb; _emp uuid; _from date; _to date;
  _clash text; _count numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','work_center_id','rotation_id','cycle_start',
    'headcount','active','members']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _row FROM public.eam_crews c WHERE c.tenant_id=_tenant AND c.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipe introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(_data->>'code')<>upper(_row.code) THEN RAISE EXCEPTION 'Le code d''une équipe ne change pas' USING ERRCODE='QG050'; END IF;
  END IF;
  _wc:=CASE WHEN _data ? 'work_center_id' THEN qerp_module_internal.eam_uuid(_data,'work_center_id',true) ELSE _row.work_center_id END;
  IF _wc IS NULL THEN RAISE EXCEPTION 'Poste de travail requis' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_wc) THEN
    RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='QG050';
  END IF;
  _rot:=CASE WHEN _data ? 'rotation_id' THEN qerp_module_internal.eam_uuid(_data,'rotation_id') ELSE _row.rotation_id END;
  _start:=CASE WHEN _data ? 'cycle_start' THEN qerp_module_internal.eam_date(_data,'cycle_start',NULL) ELSE _row.cycle_start END;
  IF _rot IS NULL THEN _start:=NULL;
  ELSE
    IF _rot IS DISTINCT FROM _row.rotation_id AND NOT EXISTS (SELECT 1 FROM public.eam_rotation_patterns p
        WHERE p.tenant_id=_tenant AND p.id=_rot AND p.active) THEN
      RAISE EXCEPTION 'Cycle de rotation inconnu ou inactif' USING ERRCODE='QG050';
    END IF;
    IF _start IS NULL THEN RAISE EXCEPTION 'Premier jour du cycle requis avec une rotation' USING ERRCODE='QG050'; END IF;
  END IF;
  _count:=CASE WHEN _data ? 'headcount' THEN qerp_module_internal.eam_number(_data,'headcount') ELSE _row.headcount END;
  IF _count IS NOT NULL AND (_count<1 OR _count>500 OR _count<>trunc(_count)) THEN
    RAISE EXCEPTION 'Effectif de l''équipe : un nombre entier de 1 à 500' USING ERRCODE='QG050';
  END IF;
  IF _id IS NULL THEN
    BEGIN
      INSERT INTO public.eam_crews(tenant_id,code,name,work_center_id,rotation_id,cycle_start,headcount,active)
      VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
        _wc,_rot,_start,_count::integer,qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Code d''équipe déjà utilisé' USING ERRCODE='QG050';
              WHEN check_violation THEN RAISE EXCEPTION 'Code d''équipe : lettres, chiffres, point, tiret' USING ERRCODE='QG050';
    END;
  ELSE
    UPDATE public.eam_crews SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),work_center_id=_wc,
      rotation_id=_rot,cycle_start=_start,headcount=_count::integer,active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  IF _data ? 'members' THEN
    IF jsonb_typeof(_data->'members')<>'array' OR jsonb_array_length(_data->'members')>500 THEN
      RAISE EXCEPTION 'Cinq cents rattachements au plus' USING ERRCODE='22023';
    END IF;
    -- Un verrou par société sérialise les rattachements : deux enregistrements simultanés ne peuvent pas placer la même
    -- personne dans deux équipes à la même date.
    PERFORM pg_advisory_xact_lock(hashtext('eam_crew_members:'||_tenant::text));
    DELETE FROM public.eam_crew_members WHERE tenant_id=_tenant AND crew_id=_row.id;
    FOR _m IN SELECT x FROM jsonb_array_elements(_data->'members') x LOOP
      PERFORM qerp_module_internal.eam_only(_m,ARRAY['employee_id','valid_from','valid_to']);
      _emp:=qerp_module_internal.eam_uuid(_m,'employee_id',true);
      _from:=qerp_module_internal.eam_date(_m,'valid_from',NULL);
      _to:=qerp_module_internal.eam_date(_m,'valid_to',NULL);
      IF _from IS NULL THEN RAISE EXCEPTION 'Date de début du rattachement requise' USING ERRCODE='22023'; END IF;
      IF _to IS NOT NULL AND _to<_from THEN RAISE EXCEPTION 'Fin du rattachement avant son début' USING ERRCODE='QG050'; END IF;
      IF NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=_emp) THEN
        RAISE EXCEPTION 'Salarié introuvable dans la société active' USING ERRCODE='QG050';
      END IF;
      SELECT c.code INTO _clash FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
       WHERE m.tenant_id=_tenant AND m.employee_id=_emp
         AND m.valid_from<=coalesce(_to,'infinity'::date) AND coalesce(m.valid_to,'infinity'::date)>=_from LIMIT 1;
      IF FOUND THEN
        RAISE EXCEPTION 'Une personne appartient à une seule équipe à une date : % est déjà dans l''équipe % sur cette période',
          (SELECT btrim(coalesce(e.first_name,'')||' '||coalesce(e.last_name,'')) FROM public.employees e WHERE e.id=_emp),_clash
          USING ERRCODE='QG050';
      END IF;
      INSERT INTO public.eam_crew_members(tenant_id,crew_id,employee_id,valid_from,valid_to) VALUES (_tenant,_row.id,_emp,_from,_to);
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'crew',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'work_center_id',_row.work_center_id,'rotation_id',_row.rotation_id,
      'members',(SELECT count(*) FROM public.eam_crew_members m WHERE m.tenant_id=_tenant AND m.crew_id=_row.id)));
  RETURN jsonb_build_object('crew',to_jsonb(_row)-'tenant_id');
END $function$;

-- Calendrier de l'équipe : la journée de l'équipe elle-même, utile sans membre nommé.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_crew_calendar(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _crew public.eam_crews%ROWTYPE; _first date; _last date; _hr boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['crew_id','month']);
  SELECT * INTO _crew FROM public.eam_crews c WHERE c.tenant_id=_tenant AND c.id=qerp_module_internal.eam_uuid(_data,'crew_id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipe introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF coalesce(_data->>'month','') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Mois au format AAAA-MM' USING ERRCODE='22023'; END IF;
  _first:=to_date(_data->>'month'||'-01','YYYY-MM-DD');
  _last:=(_first+interval '1 month')::date-1;
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  RETURN jsonb_build_object('crew_id',_crew.id,'month',_data->>'month','from',_first,'to',_last,
    'shift',(SELECT jsonb_agg(qerp_module_internal.eam_crew_shift(_tenant,_crew,d::date,_hr)||jsonb_build_object('day',d::date) ORDER BY d)
      FROM generate_series(_first::timestamp,_last::timestamp,interval '1 day') d),
    'members',coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id',p.employee_id,
        'name',qerp_module_internal.eam_employee_name(_tenant,p.employee_id),
        'days',(SELECT jsonb_agg(CASE WHEN EXISTS (SELECT 1 FROM public.eam_crew_members m WHERE m.tenant_id=_tenant AND m.crew_id=_crew.id
                    AND m.employee_id=p.employee_id AND d::date>=m.valid_from AND (m.valid_to IS NULL OR d::date<=m.valid_to))
                  THEN qerp_module_internal.eam_person_day(_tenant,p.employee_id,d::date,_hr)||jsonb_build_object('day',d::date)
                  ELSE jsonb_build_object('day',d::date,'state','outside','hours',NULL) END ORDER BY d)
                FROM generate_series(_first::timestamp,_last::timestamp,interval '1 day') d))
        ORDER BY lower(qerp_module_internal.eam_employee_name(_tenant,p.employee_id)))
      FROM (SELECT DISTINCT m.employee_id FROM public.eam_crew_members m WHERE m.tenant_id=_tenant AND m.crew_id=_crew.id
             AND m.valid_from<=_last AND (m.valid_to IS NULL OR m.valid_to>=_first)) p),'[]'::jsonb));
END $function$;

-- Charge par personne : même calcul que la charge du poste.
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
      SELECT l.assigned_to,l.day,sum(l.hours/l.crew) AS hours,sum(l.hours) AS total
        FROM qerp_module_internal.eam_load_days(_tenant,_from,_to,_center) l
       WHERE l.day BETWEEN _from AND _to GROUP BY l.assigned_to,l.day),
    member AS (
      SELECT DISTINCT m.employee_id,(SELECT e.user_id FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=m.employee_id) AS user_id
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

-- Planning : charge restante répartie selon les rotations, heures en retard et règle de capacité de chaque poste.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _from date; _to date; _orders jsonb; _load jsonb; _conflicts jsonb:='[]'; _done jsonb:='[]'; _spread jsonb; _open jsonb; _late jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to','baseline_id','with_done']);
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE-7);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+41);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  SELECT coalesce(jsonb_object_agg(l.k,l.hours),'{}') INTO _spread FROM (SELECT x.work_center_id::text||x.day::text AS k,round(sum(x.hours),2) AS hours
    FROM qerp_module_internal.eam_load_days(_tenant,_from,_to) x GROUP BY 1) l;
  SELECT coalesce(jsonb_object_agg(x.operation_id,x.hours),'{}') INTO _open FROM qerp_module_internal.eam_open_work(_tenant) x;
  SELECT coalesce(jsonb_object_agg(l.work_center_id,l.hours),'{}') INTO _late FROM (SELECT x.work_center_id,sum(x.hours) AS hours
    FROM qerp_module_internal.eam_open_work(_tenant) x WHERE x.work_center_id IS NOT NULL AND x.end_on<CURRENT_DATE GROUP BY 1) l;
  -- Ordres ouverts : carnet (sans date) et planifiés dans la fenêtre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'priority',w.priority,'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
      'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
      'version',w.version,'parent_id',w.parent_id,
      'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'seq',o.seq,'description',o.description,'planned_hours',o.planned_hours,
          'work_center_id',o.work_center_id,'work_center_code',c.code,'scheduled_on',o.scheduled_on,
          -- Heures encore à faire : zéro pour une opération terminée.
          'remaining_hours',coalesce((_open->>o.id::text)::numeric,0)) ORDER BY o.seq)
        FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
        WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
      'baseline_start',b.planned_start,'baseline_end',b.planned_end)||qerp_module_internal.eam_order_actual(w.tenant_id,w.id)
      ORDER BY w.planned_start NULLS FIRST,w.priority DESC,w.number),'[]')
    INTO _orders
    FROM public.eam_work_orders w
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_baseline_items b ON b.tenant_id=w.tenant_id AND b.work_order_id=w.id
      AND b.baseline_id=qerp_module_internal.eam_uuid(_data,'baseline_id')
   WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
     AND (w.planned_start IS NULL OR (w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from));
  -- Ordres terminés de la fenêtre, à la demande : ils servent à comparer le prévu au réalisé, jamais à la charge ni aux conflits.
  IF qerp_module_internal.eam_bool(_data,'with_done',false) THEN
    SELECT coalesce(jsonb_agg(x.j ORDER BY x.start_day,x.number),'[]') INTO _done FROM (
      SELECT w.number,coalesce(w.planned_start,(a.j->>'actual_start')::date) AS start_day,
        jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,'priority',w.priority,
          'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
          'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
          'version',w.version,'parent_id',w.parent_id,
          'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id))||a.j AS j
      FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
      CROSS JOIN LATERAL (SELECT qerp_module_internal.eam_order_actual(w.tenant_id,w.id) AS j) a
      WHERE w.tenant_id=_tenant AND w.status='technically_closed'
        AND ((w.planned_start IS NOT NULL AND w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from)
          OR ((a.j->>'actual_start')::date<=_to AND (a.j->>'actual_end')::date>=_from))) x;
  END IF;
  -- Capacité et charge par poste et par jour.
  SELECT coalesce(jsonb_agg(jsonb_build_object('work_center_id',c.id,'code',c.code,'name',c.name,'hours_per_day',c.hours_per_day,'headcount',c.headcount,
      -- Ce que suit la capacité : équipes et cycles, sinon le calendrier du poste.
      'crews',coalesce((SELECT jsonb_agg(jsonb_build_object('code',k.code,'name',k.name,'day_hours',p.day_hours,'headcount',k.headcount,
          'members',(SELECT count(*) FROM public.eam_crew_members m WHERE m.tenant_id=k.tenant_id AND m.crew_id=k.id
             AND m.valid_from<=_to AND (m.valid_to IS NULL OR m.valid_to>=_from))) ORDER BY k.code)
        FROM public.eam_crews k LEFT JOIN public.eam_rotation_patterns p ON p.tenant_id=k.tenant_id AND p.id=k.rotation_id
       WHERE k.tenant_id=c.tenant_id AND k.work_center_id=c.id AND k.active),'[]'),
      'late_hours',coalesce((_late->>c.id::text)::numeric,0),
      'days',
      (SELECT jsonb_agg(jsonb_build_object('day',d::date,'capacity',qerp_module_internal.eam_capacity(c,d::date),
          'load',coalesce((_spread->>(c.id::text||d::date::text))::numeric,0)) ORDER BY d)
        FROM generate_series(_from,_to,interval '1 day') d)) ORDER BY c.code),'[]')
    INTO _load FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.active;
  -- Conflits.
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','overload','work_center_code',x->>'code','day',d->>'day',
      'capacity',(d->>'capacity')::numeric,'load',(d->>'load')::numeric))
    FROM jsonb_array_elements(_load) x, jsonb_array_elements(x->'days') d WHERE (d->>'load')::numeric>(d->>'capacity')::numeric),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_window','order_number',w.number,'operation',o.seq,'day',o.scheduled_on))
    FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _from AND _to AND w.status IN ('draft','released','in_progress')
      AND (w.planned_start IS NULL OR o.scheduled_on<w.planned_start OR o.scheduled_on>coalesce(w.planned_end,w.planned_start))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','equipment_overlap','equipment_code',e.code,
      'order_number',a.number,'other_number',b.number))
    FROM public.eam_work_orders a JOIN public.eam_work_orders b ON b.tenant_id=a.tenant_id AND b.equipment_id=a.equipment_id AND b.number>a.number
    JOIN public.inventory_equipment e ON e.tenant_id=a.tenant_id AND e.id=a.equipment_id
    WHERE a.tenant_id=_tenant AND a.status IN ('draft','released','in_progress') AND b.status IN ('draft','released','in_progress')
      AND a.planned_start IS NOT NULL AND b.planned_start IS NOT NULL
      AND a.planned_start<=coalesce(b.planned_end,b.planned_start) AND b.planned_start<=coalesce(a.planned_end,a.planned_start)
      AND a.planned_start<=_to AND coalesce(a.planned_end,a.planned_start)>=_from
      -- Un ordre supérieur et ses sous-ordres se recouvrent par construction : ce n'est pas un conflit.
      AND b.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,a.id))
      AND a.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,b.id))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_parent','order_number',w.number,
      'other_number',p.number))
    FROM public.eam_work_orders w JOIN public.eam_work_orders p ON p.tenant_id=w.tenant_id AND p.id=w.parent_id
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND p.status IN ('draft','released','in_progress')
      AND w.planned_start IS NOT NULL AND p.planned_start IS NOT NULL
      AND (w.planned_start<p.planned_start OR coalesce(w.planned_end,w.planned_start)>coalesce(p.planned_end,p.planned_start))
      AND w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','shutdown_missing','order_number',w.number))
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.requires_shutdown AND w.shutdown_id IS NULL
      AND w.status IN ('draft','released','in_progress')),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','material_shortage','order_number',w.number,
      'item_code',x->>'item_code','shortage',(x->>'shortage')::numeric,'residual',(x->>'residual')::numeric,
      'expected_on',x->>'expected_on'))
    FROM public.eam_work_orders w, jsonb_array_elements(qerp_module_internal.eam_availability(w.tenant_id,w.id)) x
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND w.planned_start BETWEEN _from AND _to
      -- Une pièce livrée au plus tard le jour du début n'est pas un conflit.
      AND x->>'status' IN ('at_risk','requested','missing')),'[]');
  RETURN jsonb_build_object('from',_from,'to',_to,'orders',_orders,'done_orders',_done,'work_centers',_load,'conflicts',_conflicts,
    'shutdowns',coalesce((SELECT jsonb_agg(to_jsonb(s)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=s.tenant_id AND w.shutdown_id=s.id AND w.status<>'cancelled'))
        ORDER BY s.start_date) FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant),'[]'),
    'calendars',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('exceptions',
        coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.day) FROM public.eam_calendar_days d WHERE d.calendar_id=c.id),'[]'))
        ORDER BY c.code) FROM public.eam_calendars c WHERE c.tenant_id=_tenant),'[]'),
    'baselines',coalesce((SELECT jsonb_agg(to_jsonb(b)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_baseline_items i WHERE i.baseline_id=b.id)) ORDER BY b.created_at DESC)
        FROM public.eam_baselines b WHERE b.tenant_id=_tenant),'[]'));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
