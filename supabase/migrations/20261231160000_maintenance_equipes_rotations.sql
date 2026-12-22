-- V443 : Maintenance après MVP, lot E6. Équipes, rotations et disponibilité des personnes.
-- Décisions du propriétaire (22/12/2026) : rotation par équipe ; équipes et rotations dans la Maintenance, personnes et
-- congés à la RH ; un congé avertit à l'affectation, un paramètre société peut bloquer ; fériés RH retirés de la capacité
-- des équipes par défaut ; la Maintenance voit « absent » sans motif ni type d'absence.
-- Sans équipe active sur un poste de travail, la capacité garde l'ancienne règle (effectif × heures), fériés RH compris :
-- une société qui n'utilise pas les équipes ne voit aucun changement.

ALTER TABLE public.eam_settings
  ADD COLUMN hr_holidays_off boolean NOT NULL DEFAULT true,
  ADD COLUMN block_unavailable_assignment boolean NOT NULL DEFAULT false;

-- Cycle de rotation : heures de chaque jour du cycle (0 = repos). Exemple : 14 jours à 12 h puis 14 jours de repos.
CREATE TABLE public.eam_rotation_patterns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  day_hours numeric[] NOT NULL CHECK (cardinality(day_hours) BETWEEN 1 AND 366 AND array_position(day_hours,NULL) IS NULL
    AND 0<=ALL(day_hours) AND 24>=ALL(day_hours) AND 0<ANY(day_hours)),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_rotation_patterns_code ON public.eam_rotation_patterns(tenant_id,upper(code));

-- Équipe d'un poste de travail. Le premier jour du cycle est porté par l'équipe : deux équipes peuvent suivre le même
-- cycle en opposition (l'une travaille pendant que l'autre se repose).
CREATE TABLE public.eam_crews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  work_center_id uuid NOT NULL,
  rotation_id uuid,
  cycle_start date,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK ((rotation_id IS NULL)=(cycle_start IS NULL)),
  FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id),
  FOREIGN KEY (tenant_id,rotation_id) REFERENCES public.eam_rotation_patterns(tenant_id,id)
);
CREATE UNIQUE INDEX eam_crews_code ON public.eam_crews(tenant_id,upper(code));
CREATE INDEX eam_crews_work_center ON public.eam_crews(tenant_id,work_center_id);

-- Rattachement daté d'un salarié à une équipe. Une personne, une équipe à une date (contrôlé à l'écriture).
CREATE TABLE public.eam_crew_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  crew_id uuid NOT NULL,
  employee_id uuid NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  CHECK (valid_to IS NULL OR valid_to>=valid_from),
  FOREIGN KEY (tenant_id,crew_id) REFERENCES public.eam_crews(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (employee_id,tenant_id) REFERENCES public.employees(id,tenant_id) ON DELETE CASCADE
);
CREATE INDEX eam_crew_members_crew ON public.eam_crew_members(tenant_id,crew_id);
CREATE INDEX eam_crew_members_employee ON public.eam_crew_members(tenant_id,employee_id,valid_from);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_rotation_patterns','eam_crews','eam_crew_members'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated '
      'USING ((SELECT public.can_access_alert_module(''Maintenance'')))', t);
  END LOOP;
END $$;

ALTER TABLE public.eam_events DROP CONSTRAINT IF EXISTS eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type = ANY (ARRAY['notification','work_order',
  'object','location','reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point',
  'alert','shutdown','baseline','calendar','cost','reliability','crew','rotation']));

-- Disponibilité d'un salarié un jour, calculée à la lecture (rien n'est recopié depuis la RH).
-- États : work (heures pleines), partial (absence en heures), rest (repos du cycle ou jour non ouvré), holiday (férié RH),
-- absent (congé ou absence RH approuvé, sans motif ni type), unknown (pas d'équipe ce jour-là et aucune absence connue).
-- Une exception datée du calendrier du poste plafonne les heures et prime sur le férié (travail prévu un jour férié).
CREATE FUNCTION qerp_module_internal.eam_person_day(_tenant uuid,_employee uuid,_day date,_hr_holidays boolean)
 RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _crew public.eam_crews%ROWTYPE; _wc public.eam_work_centers%ROWTYPE; _rot public.eam_rotation_patterns%ROWTYPE;
  _hours numeric; _exception numeric; _len integer; _hr boolean:=public.company_module_active('HR');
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
  SELECT * INTO _wc FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_crew.work_center_id;
  SELECT d.hours INTO _exception FROM public.eam_calendar_days d
   WHERE d.tenant_id=_tenant AND d.calendar_id=_wc.calendar_id AND d.day=_day;
  IF _crew.rotation_id IS NOT NULL THEN
    SELECT * INTO _rot FROM public.eam_rotation_patterns p WHERE p.tenant_id=_tenant AND p.id=_crew.rotation_id;
    _len:=cardinality(_rot.day_hours);
    -- Modulo positif : un jour antérieur au premier jour du cycle tombe aussi dans le cycle.
    _hours:=_rot.day_hours[(((_day-_crew.cycle_start)%_len)+_len)%_len+1];
  ELSIF _exception IS NULL AND NOT extract(isodow FROM _day)::smallint=ANY(coalesce((SELECT c.working_days FROM public.eam_calendars c
          WHERE c.tenant_id=_tenant AND c.id=_wc.calendar_id),ARRAY[1,2,3,4,5]::smallint[])) THEN
    _hours:=0;
  ELSE
    _hours:=_wc.hours_per_day;
  END IF;
  IF _exception IS NOT NULL THEN _hours:=least(_hours,_exception); END IF;
  IF _hours<=0 THEN RETURN jsonb_build_object('state','rest','hours',0); END IF;
  IF _exception IS NULL AND _hr AND _hr_holidays AND EXISTS (SELECT 1 FROM public.hr_holiday_dates(_tenant,_day,_day)) THEN
    RETURN jsonb_build_object('state','holiday','hours',0);
  END IF;
  IF _day_leave THEN RETURN jsonb_build_object('state','absent','hours',0); END IF;
  IF _hour_leave>0 THEN
    _hours:=greatest(_hours-_hour_leave,0);
    RETURN jsonb_build_object('state',CASE WHEN _hours=0 THEN 'absent' ELSE 'partial' END,'hours',_hours);
  END IF;
  RETURN jsonb_build_object('state','work','hours',_hours);
END $function$;

-- Disponibilité d'un utilisateur : par son dossier salarié (un utilisateur, au plus un salarié par société).
CREATE FUNCTION qerp_module_internal.eam_user_day(_tenant uuid,_user uuid,_day date) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _employee uuid;
BEGIN
  IF _user IS NULL OR _day IS NULL THEN RETURN jsonb_build_object('state','unknown','hours',NULL,'day',_day); END IF;
  SELECT e.id INTO _employee FROM public.employees e WHERE e.tenant_id=_tenant AND e.user_id=_user;
  IF NOT FOUND THEN RETURN jsonb_build_object('state','unknown','hours',NULL,'day',_day); END IF;
  RETURN qerp_module_internal.eam_person_day(_tenant,_employee,_day,
           (qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean)||jsonb_build_object('day',_day);
END $function$;

-- Capacité d'un poste : avec une équipe active, somme des heures disponibles de ses membres ce jour-là (0 si personne) ;
-- sans équipe active, ancienne règle inchangée.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_capacity(_wc public.eam_work_centers,_day date) RETURNS numeric
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _hr boolean;
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_crews c WHERE c.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active) THEN
    _hr:=(qerp_module_internal.eam_settings_of(_wc.tenant_id)->>'hr_holidays_off')::boolean;
    RETURN coalesce((SELECT sum(coalesce((qerp_module_internal.eam_person_day(_wc.tenant_id,m.employee_id,_day,_hr)->>'hours')::numeric,0))
      FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
     WHERE m.tenant_id=_wc.tenant_id AND c.work_center_id=_wc.id AND c.active
       AND _day>=m.valid_from AND (m.valid_to IS NULL OR _day<=m.valid_to)),0);
  END IF;
  RETURN (SELECT CASE
    WHEN d.hours IS NOT NULL THEN least(d.hours,_wc.hours_per_day)*_wc.headcount
    WHEN extract(isodow FROM _day)::smallint=ANY(coalesce(c.working_days,ARRAY[1,2,3,4,5]::smallint[])) THEN _wc.hours_per_day*_wc.headcount
    ELSE 0 END
  FROM (SELECT 1) one
  LEFT JOIN public.eam_calendars c ON c.tenant_id=_wc.tenant_id AND c.id=_wc.calendar_id
  LEFT JOIN public.eam_calendar_days d ON d.tenant_id=_wc.tenant_id AND d.calendar_id=_wc.calendar_id AND d.day=_day);
END $function$;

-- Cycles de rotation : paramétrage, même droit que les calendriers.
CREATE FUNCTION qerp_module_internal.eam_save_rotation(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _id uuid; _row public.eam_rotation_patterns%ROWTYPE; _hours numeric[];
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','day_hours','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _data ? 'day_hours' THEN
    IF jsonb_typeof(_data->'day_hours')<>'array' OR jsonb_array_length(_data->'day_hours') NOT BETWEEN 1 AND 366 THEN
      RAISE EXCEPTION 'Cycle : de 1 à 366 jours' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_data->'day_hours') x WHERE jsonb_typeof(x)<>'number') THEN
      RAISE EXCEPTION 'Cycle : un nombre d''heures par jour (0 = repos)' USING ERRCODE='22023';
    END IF;
    SELECT array_agg((x)::numeric ORDER BY i) INTO _hours FROM jsonb_array_elements_text(_data->'day_hours') WITH ORDINALITY a(x,i);
    IF NOT (0<=ALL(_hours) AND 24>=ALL(_hours)) THEN RAISE EXCEPTION 'Heures d''un jour du cycle entre 0 et 24' USING ERRCODE='QG050'; END IF;
    IF NOT (0<ANY(_hours)) THEN RAISE EXCEPTION 'Un cycle compte au moins un jour travaillé' USING ERRCODE='QG050'; END IF;
  ELSIF _id IS NULL THEN
    RAISE EXCEPTION 'Jours du cycle requis' USING ERRCODE='22023';
  END IF;
  IF _id IS NULL THEN
    BEGIN
      INSERT INTO public.eam_rotation_patterns(tenant_id,code,name,day_hours,active)
      VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
        _hours,qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Code de cycle déjà utilisé' USING ERRCODE='QG050';
              WHEN check_violation THEN RAISE EXCEPTION 'Code de cycle : lettres, chiffres, point, tiret' USING ERRCODE='QG050';
    END;
  ELSE
    SELECT * INTO _row FROM public.eam_rotation_patterns p WHERE p.tenant_id=_tenant AND p.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(_data->>'code')<>upper(_row.code) THEN RAISE EXCEPTION 'Le code d''un cycle ne change pas' USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_rotation_patterns SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),
      day_hours=coalesce(_hours,day_hours),active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'rotation',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'days',cardinality(_row.day_hours),'active',_row.active));
  RETURN jsonb_build_object('rotation',to_jsonb(_row)-'tenant_id');
END $function$;

-- Équipe et ses membres datés (la liste envoyée remplace les rattachements de l'équipe).
CREATE FUNCTION qerp_module_internal.eam_save_crew(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _id uuid; _row public.eam_crews%ROWTYPE; _wc uuid; _rot uuid; _start date; _m jsonb; _emp uuid; _from date; _to date;
  _clash text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','work_center_id','rotation_id','cycle_start',
    'active','members']);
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
  IF _id IS NULL THEN
    BEGIN
      INSERT INTO public.eam_crews(tenant_id,code,name,work_center_id,rotation_id,cycle_start,active)
      VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
        _wc,_rot,_start,qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Code d''équipe déjà utilisé' USING ERRCODE='QG050';
              WHEN check_violation THEN RAISE EXCEPTION 'Code d''équipe : lettres, chiffres, point, tiret' USING ERRCODE='QG050';
    END;
  ELSE
    UPDATE public.eam_crews SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),work_center_id=_wc,
      rotation_id=_rot,cycle_start=_start,active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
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

CREATE FUNCTION qerp_module_internal.eam_employee_name(_tenant uuid,_employee uuid) RETURNS text
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT coalesce(nullif(btrim(coalesce(e.first_name,'')||' '||coalesce(e.last_name,'')),''),e.matricule)
    FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=_employee
$function$;

-- Équipes, cycles et salariés proposés (nom et matricule seulement : aucune donnée de paie ni de contrat).
CREATE FUNCTION qerp_module_internal.eam_read_crews(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.engineering','maintenance.plan']) THEN
    RAISE EXCEPTION 'Droit requis : ingénierie ou planification de la maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object(
    'rotations',coalesce((SELECT jsonb_agg(to_jsonb(p)-'tenant_id' ORDER BY upper(p.code)) FROM public.eam_rotation_patterns p
       WHERE p.tenant_id=_tenant),'[]'::jsonb),
    'crews',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object(
        'work_center_code',w.code,'work_center_name',w.name,
        'members',coalesce((SELECT jsonb_agg(jsonb_build_object('employee_id',m.employee_id,'valid_from',m.valid_from,'valid_to',m.valid_to,
            'name',qerp_module_internal.eam_employee_name(_tenant,m.employee_id),
            'matricule',(SELECT e.matricule FROM public.employees e WHERE e.id=m.employee_id))
            ORDER BY m.valid_from,qerp_module_internal.eam_employee_name(_tenant,m.employee_id))
          FROM public.eam_crew_members m WHERE m.tenant_id=_tenant AND m.crew_id=c.id),'[]'::jsonb)) ORDER BY upper(c.code))
       FROM public.eam_crews c JOIN public.eam_work_centers w ON w.tenant_id=c.tenant_id AND w.id=c.work_center_id
      WHERE c.tenant_id=_tenant),'[]'::jsonb),
    'employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'matricule',e.matricule,
        'name',qerp_module_internal.eam_employee_name(_tenant,e.id),'has_user',e.user_id IS NOT NULL)
        ORDER BY lower(qerp_module_internal.eam_employee_name(_tenant,e.id)))
       FROM public.employees e WHERE e.tenant_id=_tenant AND e.status='active'),'[]'::jsonb));
END $function$;

-- Calendrier mensuel d'une équipe : état de chaque membre chaque jour, sans motif. Réservé à la planification.
CREATE FUNCTION qerp_module_internal.eam_read_crew_calendar(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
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

-- Paramètres : fériés RH retirés de la capacité des équipes (oui par défaut), blocage d'une affectation un jour
-- d'indisponibilité (non par défaut).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,
                       'post_labour_cost',s.post_labour_cost,'labour_expense_account_id',s.labour_expense_account_id,
                       'labour_absorption_account_id',s.labour_absorption_account_id,
                       'availability_basis',s.availability_basis,'availability_calendar_id',s.availability_calendar_id,
                       'availability_hours_per_day',s.availability_hours_per_day,
                       'baseline_approval',s.baseline_approval,'baseline_second_person',s.baseline_second_person,
                       'parts_consumption_account_id',s.parts_consumption_account_id,
                       'over_issue_tolerance_pct',s.over_issue_tolerance_pct,'auto_scheduling',s.auto_scheduling,
                       'request_retention_days',s.request_retention_days,
                       'availability_includes_failure_free',s.availability_includes_failure_free,
                       'analytics_required_before_issue',s.analytics_required_before_issue,
                       'labour_posting_timing',s.labour_posting_timing,'assignee_only_confirms',s.assignee_only_confirms,
                       'hr_holidays_off',s.hr_holidays_off,'block_unavailable_assignment',s.block_unavailable_assignment,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,
                    'labour_posting_timing','confirmation','assignee_only_confirms',false,
                    'hr_holidays_off',true,'block_unavailable_assignment',false,'version',0))
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean; _timing text; _assignee boolean; _holidays boolean; _block boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','assignee_only_confirms','hr_holidays_off','block_unavailable_assignment','expected_version']);
  _release:=qerp_module_internal.eam_bool(_data,'release_second_person',(_cur->>'release_second_person')::boolean);
  _checks:=qerp_module_internal.eam_bool(_data,'checks_required_for_final',(_cur->>'checks_required_for_final')::boolean);
  _horizon:=coalesce(qerp_module_internal.eam_number(_data,'default_call_horizon_days'),(_cur->>'default_call_horizon_days')::numeric);
  _tolerance:=coalesce(qerp_module_internal.eam_number(_data,'preventive_tolerance_days'),(_cur->>'preventive_tolerance_days')::numeric);
  _post:=qerp_module_internal.eam_bool(_data,'post_labour_cost',(_cur->>'post_labour_cost')::boolean);
  _exp:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_expense_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_expense_account_id') ELSE (_cur->>'labour_expense_account_id')::uuid END);
  _abs:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_absorption_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_absorption_account_id') ELSE (_cur->>'labour_absorption_account_id')::uuid END);
  _basis:=qerp_module_internal.eam_choice(_data,'availability_basis',ARRAY['continuous','calendar'],_cur->>'availability_basis');
  _cal:=CASE WHEN _data ? 'availability_calendar_id' THEN qerp_module_internal.eam_uuid(_data,'availability_calendar_id')
    ELSE (_cur->>'availability_calendar_id')::uuid END;
  IF _cal IS DISTINCT FROM (_cur->>'availability_calendar_id')::uuid THEN _cal:=qerp_module_internal.eam_active_calendar(_tenant,_cal); END IF;
  _hpd:=coalesce(qerp_module_internal.eam_number(_data,'availability_hours_per_day'),(_cur->>'availability_hours_per_day')::numeric);
  _approval:=qerp_module_internal.eam_bool(_data,'baseline_approval',(_cur->>'baseline_approval')::boolean);
  _second:=qerp_module_internal.eam_bool(_data,'baseline_second_person',(_cur->>'baseline_second_person')::boolean);
  _parts:=CASE WHEN _data ? 'parts_consumption_account_id' THEN qerp_module_internal.eam_uuid(_data,'parts_consumption_account_id')
    ELSE (_cur->>'parts_consumption_account_id')::uuid END;
  IF _parts IS DISTINCT FROM (_cur->>'parts_consumption_account_id')::uuid THEN
    _parts:=qerp_module_internal.eam_postable_account(_tenant,_parts);
    PERFORM qerp_module_internal.eam_require('accounting.chart');
  END IF;
  -- Clé présente et vide = sans limite ; clé absente = valeur actuelle.
  _over:=CASE WHEN _data ? 'over_issue_tolerance_pct' THEN qerp_module_internal.eam_number(_data,'over_issue_tolerance_pct')
    ELSE (_cur->>'over_issue_tolerance_pct')::numeric END;
  _auto:=qerp_module_internal.eam_bool(_data,'auto_scheduling',(_cur->>'auto_scheduling')::boolean);
  _retention:=coalesce(qerp_module_internal.eam_number(_data,'request_retention_days'),(_cur->>'request_retention_days')::numeric);
  _free:=qerp_module_internal.eam_bool(_data,'availability_includes_failure_free',(_cur->>'availability_includes_failure_free')::boolean);
  _analytics:=qerp_module_internal.eam_bool(_data,'analytics_required_before_issue',(_cur->>'analytics_required_before_issue')::boolean);
  _timing:=qerp_module_internal.eam_choice(_data,'labour_posting_timing',ARRAY['confirmation','financial_close'],_cur->>'labour_posting_timing');
  _assignee:=qerp_module_internal.eam_bool(_data,'assignee_only_confirms',(_cur->>'assignee_only_confirms')::boolean);
  _holidays:=qerp_module_internal.eam_bool(_data,'hr_holidays_off',(_cur->>'hr_holidays_off')::boolean);
  _block:=qerp_module_internal.eam_bool(_data,'block_unavailable_assignment',(_cur->>'block_unavailable_assignment')::boolean);
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
  END IF;
  IF _hpd<=0 OR _hpd>24 THEN RAISE EXCEPTION 'Heures d''ouverture par jour : plus de 0 et au plus 24' USING ERRCODE='QG050'; END IF;
  IF _over IS NOT NULL AND (_over<0 OR _over>1000) THEN
    RAISE EXCEPTION 'Tolérance de sortie entre 0 et 1000 %% (vide = sans limite)' USING ERRCODE='QG050';
  END IF;
  IF _retention NOT BETWEEN 7 AND 3650 THEN
    RAISE EXCEPTION 'Conservation des requêtes entre 7 et 3650 jours' USING ERRCODE='QG050';
  END IF;
  IF _post AND (_exp IS NULL OR _abs IS NULL OR _exp=_abs) THEN
    RAISE EXCEPTION 'Comptabilisation de la main-d''œuvre : deux comptes distincts requis (charge et production immobilisée ou transfert)'
      USING ERRCODE='QG050';
  END IF;
  IF _post THEN PERFORM qerp_module_internal.eam_require('accounting.chart'); END IF;
  SELECT * INTO s FROM public.eam_settings x WHERE x.tenant_id=_tenant FOR UPDATE;
  IF FOUND THEN
    PERFORM qerp_module_internal.eam_version(_data,s.version);
    UPDATE public.eam_settings SET release_second_person=_release,checks_required_for_final=_checks,default_call_horizon_days=_horizon,
      preventive_tolerance_days=_tolerance,post_labour_cost=_post,labour_expense_account_id=_exp,labour_absorption_account_id=_abs,
      availability_basis=_basis,availability_calendar_id=_cal,availability_hours_per_day=_hpd,baseline_approval=_approval,
      baseline_second_person=_second,parts_consumption_account_id=_parts,over_issue_tolerance_pct=_over,auto_scheduling=_auto,
      request_retention_days=_retention,availability_includes_failure_free=_free,analytics_required_before_issue=_analytics,labour_posting_timing=_timing,assignee_only_confirms=_assignee,
      hr_holidays_off=_holidays,block_unavailable_assignment=_block,
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,assignee_only_confirms,hr_holidays_off,block_unavailable_assignment,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,_assignee,_holidays,_block,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $function$;

-- Affectation (E2) : disponibilité renvoyée à côté de l'ordre.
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
  IF _user IS NOT NULL AND NOT qerp_module_internal.eam_member_with(_tenant,_user,ARRAY['maintenance.execute']) THEN
    RAISE EXCEPTION 'Technicien inconnu dans la société ou sans le droit d''exécuter la maintenance' USING ERRCODE='QG050';
  END IF;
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

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_technicians(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _plan boolean; _day date;
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan','maintenance.execute','maintenance.reports']) THEN
    RAISE EXCEPTION 'Droit requis : planifier, exécuter ou consulter les rapports de maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['day']);
  -- E6 : avec un jour, la disponibilité de chacun, pour la planification seulement (aucun motif).
  _plan:=_data ? 'day' AND qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan']);
  _day:=qerp_module_internal.eam_date(_data,'day',NULL);
  RETURN jsonb_build_object('technicians',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,
      'name',coalesce(nullif(btrim(p.full_name),''),p.id::text))
      ||CASE WHEN _plan THEN jsonb_build_object('availability',qerp_module_internal.eam_user_day(_tenant,p.id,_day)->>'state') ELSE '{}'::jsonb END ORDER BY lower(coalesce(nullif(btrim(p.full_name),''),p.id::text)),p.id)
    FROM public.profiles p WHERE p.tenant_id=_tenant AND public.has_permission(p.id,'maintenance.execute') IS TRUE),'[]'::jsonb));
END $function$;

-- « Mes travaux » : l'état de l'appelant lui-même au jour prévu, sans motif.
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
      'planned_hours',o.planned_hours,'scheduled_on',coalesce(o.scheduled_on,w.planned_start::date),
      'availability',qerp_module_internal.eam_user_day(_tenant,auth.uid(),coalesce(o.scheduled_on,w.planned_start::date))->>'state',
      'my_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c
         WHERE c.tenant_id=_tenant AND c.operation_id=o.id AND c.technician_id=auth.uid()),
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.operation_id=o.id)) AS item
    FROM public.eam_work_order_operations o
    JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    LEFT JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
   WHERE o.tenant_id=_tenant AND o.assigned_to=auth.uid() AND w.status IN ('released','in_progress')
     AND o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,w.id))) x),'[]'::jsonb));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('save_rotation','eam_save_rotation',false),
  ('save_crew','eam_save_crew',false),
  ('read_crews','eam_read_crews',true),
  ('read_crew_calendar','eam_read_crew_calendar',true);

SELECT public.install_tenant_isolation_triggers();

-- Comme V436 à V442 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
