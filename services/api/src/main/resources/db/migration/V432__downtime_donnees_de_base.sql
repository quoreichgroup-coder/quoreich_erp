-- V432 : Arrêts, données de base réelles (lot MII-1 ; modèle SAP MII / OEE, décisions M3 à M8 et M13).
-- Lignes, points d'arrêt, motifs, quarts et règles de la société. Aucun arrêt réel, aucun indicateur : lots suivants.
-- Aucune copie : le centre de travail, l'équipement, le site et le calendrier restent chez leur module propriétaire.
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.master','downtime','master','Gérer les données de base des arrêts (lignes, points, motifs, quarts)'),
  ('downtime.settings','downtime','settings','Modifier les règles de calcul des arrêts');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
  ('admin','downtime.master'),('admin','downtime.settings');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM public.erp_roles r CROSS JOIN (VALUES ('downtime.master'),('downtime.settings')) AS p(code)
WHERE r.is_system AND r.code='admin' ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- M13 : le numéro du pilote était unique pour toute la base ; une archive de société rechargée ailleurs aurait été refusée.
ALTER TABLE public.downtime_pilot_events DROP CONSTRAINT downtime_pilot_events_event_no_key;
ALTER TABLE public.downtime_pilot_events ADD CONSTRAINT downtime_pilot_events_number UNIQUE (tenant_id,event_no);

CREATE TABLE public.downtime_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  minor_stop_minutes integer NOT NULL DEFAULT 10 CHECK (minor_stop_minutes BETWEEN 0 AND 240),
  include_minor_stops boolean NOT NULL DEFAULT false,
  line_rule text NOT NULL DEFAULT 'any_bottleneck' CHECK (line_rule IN ('any_bottleneck','all_bottlenecks')),
  late_entry_hours integer CHECK (late_entry_hours BETWEEN 1 AND 8760), -- NULL : pas de contrôle de saisie tardive
  reason_required boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.downtime_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  site_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_lines_code UNIQUE (tenant_id,code),
  FOREIGN KEY (site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id)
);

CREATE TABLE public.downtime_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  line_id uuid NOT NULL,
  work_center_id uuid NOT NULL,
  equipment_id uuid,
  bottleneck boolean NOT NULL DEFAULT false,
  valid_from date NOT NULL,
  valid_to date CHECK (valid_to>=valid_from),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_points_code UNIQUE (tenant_id,code),
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id),
  FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id)
);
CREATE INDEX downtime_points_line ON public.downtime_points(tenant_id,line_id);
-- Une même machine suivie par deux points actifs serait comptée deux fois.
CREATE UNIQUE INDEX downtime_points_resource ON public.downtime_points
  (tenant_id,work_center_id,coalesce(equipment_id,'00000000-0000-0000-0000-000000000000')) WHERE active;

-- Famille (1) → catégorie (2) → motif (3). Seul le motif porte l'élément de temps de SAP.
CREATE TABLE public.downtime_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  parent_id uuid,
  level smallint NOT NULL CHECK (level BETWEEN 1 AND 3),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  time_element text CHECK (time_element IN ('scheduled','unscheduled','flow')),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_reasons_code UNIQUE (tenant_id,code),
  CHECK ((level=1)=(parent_id IS NULL)), CHECK ((level=3)=(time_element IS NOT NULL)),
  FOREIGN KEY (tenant_id,parent_id) REFERENCES public.downtime_reasons(tenant_id,id)
);

-- Aucun point indiqué : le motif est proposé partout.
CREATE TABLE public.downtime_reason_points (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  reason_id uuid NOT NULL, point_id uuid NOT NULL,
  PRIMARY KEY (tenant_id,reason_id,point_id),
  FOREIGN KEY (tenant_id,reason_id) REFERENCES public.downtime_reasons(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id) ON DELETE CASCADE
);

-- Heures locales du site (core_sites.timezone). Fin ≤ début : le quart finit le lendemain.
CREATE TABLE public.downtime_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  site_id uuid NOT NULL,
  line_id uuid, -- renseignée : ce quart remplace ceux du site pour la ligne
  calendar_id uuid, -- absent : tous les jours
  start_time time NOT NULL CHECK (extract(second FROM start_time)=0),
  end_time time NOT NULL CHECK (extract(second FROM end_time)=0),
  breaks jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(breaks)='array'),
  valid_from date NOT NULL,
  valid_to date CHECK (valid_to>=valid_from),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_shifts_code UNIQUE (tenant_id,code),
  FOREIGN KEY (site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id),
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id),
  FOREIGN KEY (tenant_id,calendar_id) REFERENCES public.eam_calendars(tenant_id,id)
);

CREATE TABLE public.downtime_master_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  object_type text NOT NULL CHECK (object_type IN ('settings','line','point','reason','shift')),
  object_id uuid NOT NULL, version integer NOT NULL,
  actor_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), snapshot jsonb NOT NULL,
  UNIQUE (tenant_id,object_type,object_id,version)
);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['downtime_settings','downtime_lines','downtime_points','downtime_reasons','downtime_reason_points',
    'downtime_shifts','downtime_master_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))', t);
  END LOOP;
END $close$;

-- Minutes de la semaine couvertes par un quart (0 = lundi 00:00), quart de nuit du dimanche compris.
CREATE FUNCTION qerp_module_internal.dt_shift_week(_start time,_end time,_days smallint[]) RETURNS int4multirange
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  SELECT range_agg(r) FROM (
    SELECT (d-1)*1440+(extract(epoch FROM _start)/60)::integer AS a,
           (d-1)*1440+(extract(epoch FROM _end)/60)::integer+CASE WHEN _end<=_start THEN 1440 ELSE 0 END AS b
    FROM unnest(coalesce(_days,ARRAY[1,2,3,4,5,6,7]::smallint[])) d) w
  CROSS JOIN LATERAL (VALUES (int4range(a,least(b,10080))),(int4range(0,greatest(b-10080,0)))) v(r) WHERE NOT isempty(r)
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_shift_week(time,time,smallint[]) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.downtime_master(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $master$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  kind text; result jsonb; _id uuid; _version integer; is_new boolean;
  _code text; _name text; _active boolean; _from date; _to date;
  line public.downtime_lines; point public.downtime_points; reason public.downtime_reasons; shift public.downtime_shifts;
  parent public.downtime_reasons; setting public.downtime_settings;
  _site uuid; _line uuid; _calendar uuid; _wc uuid; _equipment uuid; _points uuid[];
  _start time; _end time; _length integer; _breaks jsonb := '[]'; _days smallint[]; item jsonb; b0 integer; b1 integer; last_end integer := 0;
  other text; blocked text; hit_constraint text;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');

  IF _action IN ('snapshot','search_equipment') THEN
    IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN
      RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501';
    END IF;
    IF _action='search_equipment' THEN
      SELECT coalesce(jsonb_agg(jsonb_build_object('code',e.code,'name',e.name) ORDER BY e.code),'[]'::jsonb) INTO result
      FROM (SELECT q.code,q.name FROM public.inventory_equipment q
        WHERE q.tenant_id=t AND length(btrim(coalesce(_data->>'q','')))>=2
          AND strpos(lower(q.code||' '||q.name),lower(btrim(_data->>'q')))>0 ORDER BY q.code LIMIT 20) e;
      RETURN jsonb_build_object('tenant_id',t,'equipment',result);
    END IF;
    RETURN jsonb_build_object('tenant_id',t,
      'settings',(SELECT to_jsonb(x) FROM (SELECT coalesce(s.minor_stop_minutes,10) AS minor_stop_minutes,
          coalesce(s.include_minor_stops,false) AS include_minor_stops,coalesce(s.line_rule,'any_bottleneck') AS line_rule,
          s.late_entry_hours,coalesce(s.reason_required,false) AS reason_required,coalesce(s.version,0) AS version
        FROM (SELECT t AS id) k LEFT JOIN public.downtime_settings s ON s.tenant_id=k.id) x),
      'sites',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'code',s.code,'name',s.name,'timezone',s.timezone,'active',s.active) ORDER BY s.code),'[]')
        FROM public.core_sites s WHERE s.tenant_id=t),
      'work_centers',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'code',w.code,'name',w.name,'site_id',b.site_id,'active',b.active AND w.active) ORDER BY w.code),'[]')
        FROM public.production_work_center_bindings b JOIN public.eam_work_centers w ON w.tenant_id=b.tenant_id AND w.id=b.work_center_id WHERE b.tenant_id=t),
      'calendars',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'name',c.name,'active',c.active) ORDER BY c.code),'[]')
        FROM public.eam_calendars c WHERE c.tenant_id=t),
      'lines',(SELECT coalesce(jsonb_agg(to_jsonb(l)-'tenant_id'-'updated_by' ORDER BY l.code),'[]') FROM public.downtime_lines l WHERE l.tenant_id=t),
      'points',(SELECT coalesce(jsonb_agg((to_jsonb(p)-'tenant_id'-'updated_by')||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name) ORDER BY p.code),'[]')
        FROM public.downtime_points p LEFT JOIN public.inventory_equipment e ON e.tenant_id=p.tenant_id AND e.id=p.equipment_id WHERE p.tenant_id=t),
      'reasons',(SELECT coalesce(jsonb_agg((to_jsonb(r)-'tenant_id'-'updated_by')||jsonb_build_object('point_ids',
          (SELECT coalesce(jsonb_agg(rp.point_id ORDER BY rp.point_id),'[]') FROM public.downtime_reason_points rp WHERE rp.tenant_id=t AND rp.reason_id=r.id)) ORDER BY r.level,r.code),'[]')
        FROM public.downtime_reasons r WHERE r.tenant_id=t),
      'shifts',(SELECT coalesce(jsonb_agg((to_jsonb(s)-'tenant_id'-'updated_by')||jsonb_build_object('start_time',to_char(s.start_time,'HH24:MI'),'end_time',to_char(s.end_time,'HH24:MI')) ORDER BY s.code),'[]')
        FROM public.downtime_shifts s WHERE s.tenant_id=t));
  END IF;

  IF _action IS NULL OR _action NOT IN ('save_settings','save_line','save_point','save_reason','save_shift','propose_reasons') THEN
    RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023';
  END IF;
  IF public.has_permission(actor,CASE WHEN _action='save_settings' THEN 'downtime.settings' ELSE 'downtime.master' END) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : %',CASE WHEN _action='save_settings' THEN 'modifier les règles des arrêts' ELSE 'gérer les données de base des arrêts' END USING ERRCODE='42501';
  END IF;
  -- Une écriture à la fois par société : les contrôles croisés (chevauchement, activité) restent vrais.
  PERFORM pg_advisory_xact_lock(hashtextextended('downtime_master:'||t::text,0));

  IF _action='propose_reasons' THEN
    IF EXISTS (SELECT 1 FROM public.downtime_reasons WHERE tenant_id=t) THEN
      RAISE EXCEPTION 'Des motifs existent déjà : complétez-les un par un' USING ERRCODE='22023';
    END IF;
    -- Point de départ à adapter ; la société reste libre de tout modifier.
    INSERT INTO public.downtime_reasons(tenant_id,level,code,name,updated_by)
      VALUES (t,1,'PLAN','Arrêts planifiés',actor),(t,1,'NONPLAN','Arrêts non planifiés',actor),(t,1,'FLUX','Attentes de flux',actor);
    INSERT INTO public.downtime_reasons(tenant_id,parent_id,level,code,name,updated_by)
      SELECT t,p.id,2,v.code,v.name,actor FROM (VALUES ('PLAN','PLAN-ORG','Organisation'),('PLAN','PLAN-MNT','Maintenance planifiée'),
        ('NONPLAN','PANNE','Pannes'),('NONPLAN','PROCEDE','Procédé et réglages'),('FLUX','ATTENTE','Attentes amont et aval')) v(top,code,name)
      JOIN public.downtime_reasons p ON p.tenant_id=t AND p.code=v.top;
    INSERT INTO public.downtime_reasons(tenant_id,parent_id,level,code,name,time_element,updated_by)
      SELECT t,p.id,3,v.code,v.name,v.element,actor FROM (VALUES
        ('PLAN-ORG','PLAN-REUNION','Réunion ou relève','scheduled'),('PLAN-ORG','PLAN-NETTOYAGE','Nettoyage planifié','scheduled'),
        ('PLAN-MNT','PLAN-PREVENTIF','Maintenance préventive','scheduled'),
        ('PANNE','PANNE-MECA','Panne mécanique','unscheduled'),('PANNE','PANNE-ELEC','Panne électrique','unscheduled'),('PANNE','PANNE-INSTR','Panne d''instrumentation','unscheduled'),
        ('PROCEDE','REGLAGE','Réglage ou changement de série','unscheduled'),('PROCEDE','BLOCAGE','Blocage ou bourrage','unscheduled'),
        ('ATTENTE','ATT-MATIERE','Attente de matière','flow'),('ATTENTE','ATT-AVAL','Aval saturé','flow')) v(top,code,name,element)
      JOIN public.downtime_reasons p ON p.tenant_id=t AND p.code=v.top;
    INSERT INTO public.downtime_master_history(tenant_id,object_type,object_id,version,actor_id,snapshot)
      SELECT t,'reason',r.id,r.version,actor,to_jsonb(r) FROM public.downtime_reasons r WHERE r.tenant_id=t;
    RETURN jsonb_build_object('tenant_id',t,'created',(SELECT count(*) FROM public.downtime_reasons WHERE tenant_id=t));
  END IF;

  kind := substr(_action,6);
  BEGIN
    _version := coalesce((_data->>'version')::integer,0);
    IF kind='settings' THEN
      SELECT * INTO setting FROM public.downtime_settings WHERE tenant_id=t;
      IF coalesce(setting.version,0)<>_version THEN
        RAISE EXCEPTION 'Les règles ont été modifiées : rechargez la page' USING ERRCODE='40001';
      END IF;
      INSERT INTO public.downtime_settings AS s(tenant_id,minor_stop_minutes,include_minor_stops,line_rule,late_entry_hours,reason_required,updated_by)
        VALUES (t,(_data->>'minor_stop_minutes')::integer,(_data->>'include_minor_stops')::boolean,_data->>'line_rule',
          nullif(_data->>'late_entry_hours','')::integer,(_data->>'reason_required')::boolean,actor)
      ON CONFLICT (tenant_id) DO UPDATE SET minor_stop_minutes=excluded.minor_stop_minutes,include_minor_stops=excluded.include_minor_stops,
        line_rule=excluded.line_rule,late_entry_hours=excluded.late_entry_hours,reason_required=excluded.reason_required,
        version=s.version+1,updated_by=actor,updated_at=now() RETURNING * INTO setting;
      _id := t; result := to_jsonb(setting);
    ELSE
      _id := nullif(_data->>'id','')::uuid; is_new := _id IS NULL;
      _code := upper(btrim(coalesce(_data->>'code',''))); _name := btrim(coalesce(_data->>'name','')); _active := coalesce((_data->>'active')::boolean,true);
      _from := nullif(_data->>'valid_from','')::date; _to := nullif(_data->>'valid_to','')::date;
      IF _code !~ '^[A-Z0-9][A-Z0-9._-]{0,29}$' THEN
        RAISE EXCEPTION 'Code invalide : 30 caractères au plus, lettres sans accent, chiffres, point, tiret' USING ERRCODE='22023';
      END IF;
      IF length(_name) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'Libellé obligatoire (160 caractères au plus)' USING ERRCODE='22023'; END IF;
      IF kind IN ('point','shift') AND (_from IS NULL OR _to<_from) THEN
        RAISE EXCEPTION 'Dates de validité invalides : début obligatoire, fin après le début' USING ERRCODE='22023';
      END IF;

      IF kind='line' THEN
        _site := nullif(_data->>'site_id','')::uuid;
        IF NOT is_new THEN SELECT * INTO line FROM public.downtime_lines WHERE tenant_id=t AND id=_id FOR UPDATE; END IF;
        IF NOT is_new AND line.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Cette ligne a été modifiée ou n''existe plus : rechargez la page' USING ERRCODE='40001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.core_sites s WHERE s.tenant_id=t AND s.id=_site AND (s.active OR NOT _active)) THEN
          RAISE EXCEPTION 'Site inconnu ou inactif' USING ERRCODE='22023';
        END IF;
        IF NOT is_new AND line.site_id<>_site AND (EXISTS (SELECT 1 FROM public.downtime_points WHERE tenant_id=t AND line_id=_id)
            OR EXISTS (SELECT 1 FROM public.downtime_shifts WHERE tenant_id=t AND line_id=_id)) THEN
          RAISE EXCEPTION 'Le site ne change plus : la ligne porte déjà des points ou des quarts' USING ERRCODE='22023';
        END IF;
        IF NOT _active THEN
          SELECT p.code INTO blocked FROM public.downtime_points p WHERE p.tenant_id=t AND p.line_id=_id AND p.active ORDER BY p.code LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'Désactivez d''abord le point % de cette ligne',blocked USING ERRCODE='22023'; END IF;
          SELECT s.code INTO blocked FROM public.downtime_shifts s WHERE s.tenant_id=t AND s.line_id=_id AND s.active ORDER BY s.code LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'Désactivez d''abord le quart % de cette ligne',blocked USING ERRCODE='22023'; END IF;
        END IF;
        IF is_new THEN INSERT INTO public.downtime_lines(tenant_id,code,name,site_id,active,updated_by) VALUES (t,_code,_name,_site,_active,actor) RETURNING * INTO line;
        ELSE UPDATE public.downtime_lines SET code=_code,name=_name,site_id=_site,active=_active,version=version+1,updated_by=actor,updated_at=now()
          WHERE tenant_id=t AND id=_id RETURNING * INTO line; END IF;
        _id := line.id; result := to_jsonb(line);

      ELSIF kind='point' THEN
        _line := nullif(_data->>'line_id','')::uuid; _wc := nullif(_data->>'work_center_id','')::uuid;
        IF NOT is_new THEN SELECT * INTO point FROM public.downtime_points WHERE tenant_id=t AND id=_id FOR UPDATE; END IF;
        IF NOT is_new AND point.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Ce point a été modifié ou n''existe plus : rechargez la page' USING ERRCODE='40001'; END IF;
        SELECT * INTO line FROM public.downtime_lines WHERE tenant_id=t AND id=_line;
        IF line.id IS NULL OR (_active AND NOT line.active) THEN RAISE EXCEPTION 'Ligne inconnue ou inactive' USING ERRCODE='22023'; END IF;
        IF _active AND NOT EXISTS (SELECT 1 FROM public.production_work_center_bindings b JOIN public.eam_work_centers w ON w.tenant_id=b.tenant_id AND w.id=b.work_center_id
            WHERE b.tenant_id=t AND b.work_center_id=_wc AND b.site_id=line.site_id AND b.active AND w.active) THEN
          RAISE EXCEPTION 'Poste de production non rattaché au site de la ligne : rattachez-le d''abord dans Production' USING ERRCODE='22023';
        END IF;
        IF nullif(btrim(_data->>'equipment_code'),'') IS NOT NULL THEN
          SELECT e.id INTO _equipment FROM public.inventory_equipment e WHERE e.tenant_id=t AND e.code=btrim(_data->>'equipment_code');
          IF NOT FOUND THEN RAISE EXCEPTION 'Équipement % inconnu',btrim(_data->>'equipment_code') USING ERRCODE='22023'; END IF;
        END IF;
        IF is_new THEN INSERT INTO public.downtime_points(tenant_id,code,name,line_id,work_center_id,equipment_id,bottleneck,valid_from,valid_to,active,updated_by)
          VALUES (t,_code,_name,_line,_wc,_equipment,coalesce((_data->>'bottleneck')::boolean,false),_from,_to,_active,actor) RETURNING * INTO point;
        ELSE UPDATE public.downtime_points SET code=_code,name=_name,line_id=_line,work_center_id=_wc,equipment_id=_equipment,
          bottleneck=coalesce((_data->>'bottleneck')::boolean,false),valid_from=_from,valid_to=_to,active=_active,version=version+1,updated_by=actor,updated_at=now()
          WHERE tenant_id=t AND id=_id RETURNING * INTO point; END IF;
        _id := point.id; result := to_jsonb(point);

      ELSIF kind='reason' THEN
        IF NOT is_new THEN SELECT * INTO reason FROM public.downtime_reasons WHERE tenant_id=t AND id=_id FOR UPDATE; END IF;
        IF NOT is_new AND reason.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Ce motif a été modifié ou n''existe plus : rechargez la page' USING ERRCODE='40001'; END IF;
        IF nullif(_data->>'parent_id','') IS NOT NULL THEN
          SELECT * INTO parent FROM public.downtime_reasons WHERE tenant_id=t AND id=(_data->>'parent_id')::uuid;
          IF parent.id IS NULL OR parent.level=3 OR (_active AND NOT parent.active) THEN RAISE EXCEPTION 'Niveau supérieur inconnu, inactif ou déjà un motif' USING ERRCODE='22023'; END IF;
        END IF;
        IF NOT is_new AND reason.level<>coalesce(parent.level,0)+1 THEN RAISE EXCEPTION 'Le niveau d''un motif ne change pas : créez-en un autre' USING ERRCODE='22023'; END IF;
        IF coalesce(parent.level,0)=2 AND coalesce(_data->>'time_element','') NOT IN ('scheduled','unscheduled','flow') THEN
          RAISE EXCEPTION 'Choisissez l''effet sur le temps : planifié, non planifié ou flux' USING ERRCODE='22023';
        END IF;
        IF NOT _active THEN
          SELECT c.code INTO blocked FROM public.downtime_reasons c WHERE c.tenant_id=t AND c.parent_id=_id AND c.active ORDER BY c.code LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'Désactivez d''abord % qui en dépend',blocked USING ERRCODE='22023'; END IF;
        END IF;
        IF is_new THEN INSERT INTO public.downtime_reasons(tenant_id,parent_id,level,code,name,time_element,active,updated_by)
          VALUES (t,parent.id,coalesce(parent.level,0)+1,_code,_name,CASE WHEN parent.level=2 THEN _data->>'time_element' END,_active,actor) RETURNING * INTO reason;
        ELSE UPDATE public.downtime_reasons SET parent_id=parent.id,code=_code,name=_name,time_element=CASE WHEN level=3 THEN _data->>'time_element' END,
          active=_active,version=version+1,updated_by=actor,updated_at=now() WHERE tenant_id=t AND id=_id RETURNING * INTO reason; END IF;
        _id := reason.id;
        SELECT coalesce(array_agg(DISTINCT v::uuid),'{}') INTO _points FROM jsonb_array_elements_text(coalesce(_data->'point_ids','[]')) v;
        IF cardinality(_points)>0 AND reason.level<3 THEN RAISE EXCEPTION 'Seul un motif de dernier niveau se limite à des points' USING ERRCODE='22023'; END IF;
        IF (SELECT count(*) FROM public.downtime_points WHERE tenant_id=t AND id=ANY(_points))<>cardinality(_points) THEN RAISE EXCEPTION 'Point d''arrêt inconnu' USING ERRCODE='22023'; END IF;
        DELETE FROM public.downtime_reason_points WHERE tenant_id=t AND reason_id=_id;
        INSERT INTO public.downtime_reason_points(tenant_id,reason_id,point_id) SELECT t,_id,v FROM unnest(_points) v;
        result := to_jsonb(reason)||jsonb_build_object('point_ids',to_jsonb(_points));

      ELSE
        _site := nullif(_data->>'site_id','')::uuid; _line := nullif(_data->>'line_id','')::uuid; _calendar := nullif(_data->>'calendar_id','')::uuid;
        IF NOT is_new THEN SELECT * INTO shift FROM public.downtime_shifts WHERE tenant_id=t AND id=_id FOR UPDATE; END IF;
        IF NOT is_new AND shift.version IS DISTINCT FROM _version THEN RAISE EXCEPTION 'Ce quart a été modifié ou n''existe plus : rechargez la page' USING ERRCODE='40001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.core_sites s WHERE s.tenant_id=t AND s.id=_site AND (s.active OR NOT _active)) THEN RAISE EXCEPTION 'Site inconnu ou inactif' USING ERRCODE='22023'; END IF;
        IF _line IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.downtime_lines l WHERE l.tenant_id=t AND l.id=_line AND l.site_id=_site AND (l.active OR NOT _active)) THEN
          RAISE EXCEPTION 'Cette ligne n''appartient pas au site choisi ou est inactive' USING ERRCODE='22023';
        END IF;
        IF _calendar IS NOT NULL THEN
          SELECT c.working_days INTO _days FROM public.eam_calendars c WHERE c.tenant_id=t AND c.id=_calendar AND (c.active OR NOT _active);
          IF NOT FOUND THEN RAISE EXCEPTION 'Calendrier inconnu ou inactif' USING ERRCODE='22023'; END IF;
        END IF;
        IF coalesce(_data->>'start_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR coalesce(_data->>'end_time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
          RAISE EXCEPTION 'Heures invalides : format HH:MM' USING ERRCODE='22023';
        END IF;
        _start := (_data->>'start_time')::time; _end := (_data->>'end_time')::time;
        _length := (extract(epoch FROM _end-_start)/60)::integer+CASE WHEN _end<=_start THEN 1440 ELSE 0 END;
        -- Pauses rangées dans l'ordre du quart, comptées depuis son début (un quart de nuit passe minuit).
        FOR item,b0,b1 IN SELECT v,mod((extract(epoch FROM (v->>'start')::time-_start)/60)::integer+1440,1440),mod((extract(epoch FROM (v->>'end')::time-_start)/60)::integer+1440,1440)
            FROM jsonb_array_elements(coalesce(_data->'breaks','[]')) v ORDER BY 2 LOOP
          IF b1=0 THEN b1 := 1440; END IF;
          IF b0 IS NULL OR b1 IS NULL OR b1<=b0 OR b0<last_end OR b1>_length THEN
            RAISE EXCEPTION 'Pause % – % : elle doit tenir dans le quart et ne pas en chevaucher une autre',coalesce(item->>'start','?'),coalesce(item->>'end','?') USING ERRCODE='22023';
          END IF;
          last_end := b1; _breaks := _breaks||jsonb_build_array(jsonb_build_object('start',item->>'start','end',item->>'end'));
        END LOOP;
        IF _active THEN
          SELECT s.code INTO other FROM public.downtime_shifts s LEFT JOIN public.eam_calendars c ON c.tenant_id=s.tenant_id AND c.id=s.calendar_id
          WHERE s.tenant_id=t AND s.active AND s.id IS DISTINCT FROM _id AND s.site_id=_site AND s.line_id IS NOT DISTINCT FROM _line
            AND daterange(s.valid_from,s.valid_to,'[]') && daterange(_from,_to,'[]')
            AND qerp_module_internal.dt_shift_week(s.start_time,s.end_time,c.working_days) && qerp_module_internal.dt_shift_week(_start,_end,_days)
          ORDER BY s.code LIMIT 1;
          IF FOUND THEN RAISE EXCEPTION 'Ce quart chevauche le quart % : le même temps serait compté deux fois',other USING ERRCODE='22023'; END IF;
        END IF;
        IF is_new THEN INSERT INTO public.downtime_shifts(tenant_id,code,name,site_id,line_id,calendar_id,start_time,end_time,breaks,valid_from,valid_to,active,updated_by)
          VALUES (t,_code,_name,_site,_line,_calendar,_start,_end,_breaks,_from,_to,_active,actor) RETURNING * INTO shift;
        ELSE UPDATE public.downtime_shifts SET code=_code,name=_name,site_id=_site,line_id=_line,calendar_id=_calendar,start_time=_start,end_time=_end,breaks=_breaks,
          valid_from=_from,valid_to=_to,active=_active,version=version+1,updated_by=actor,updated_at=now() WHERE tenant_id=t AND id=_id RETURNING * INTO shift; END IF;
        _id := shift.id; result := to_jsonb(shift);
      END IF;
    END IF;
  EXCEPTION
    WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS hit_constraint = CONSTRAINT_NAME;
      IF hit_constraint='downtime_points_resource' THEN RAISE EXCEPTION 'Cette machine est déjà suivie par un autre point actif' USING ERRCODE='23505'; END IF;
      RAISE EXCEPTION 'Le code % est déjà utilisé',_code USING ERRCODE='23505';
    WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range OR check_violation
      OR not_null_violation OR foreign_key_violation THEN
      RAISE EXCEPTION 'Valeur manquante ou hors limites' USING ERRCODE='22023';
  END;
  INSERT INTO public.downtime_master_history(tenant_id,object_type,object_id,version,actor_id,snapshot)
    VALUES (t,kind,_id,(result->>'version')::integer,actor,result);
  RETURN jsonb_build_object('tenant_id',t,'id',_id,'version',result->'version');
END $master$;
REVOKE ALL ON FUNCTION public.downtime_master(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_master(text,jsonb) TO authenticated;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
