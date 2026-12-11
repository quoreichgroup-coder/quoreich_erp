-- V252 : Maintenance (EAM) — maintenance préventive et conditionnelle (FC-05, FC-06).
-- Points de mesure et compteurs cumulatifs, documents de mesure non modifiables (annulation tracée), seuils et alertes
-- qualifiables (une alerte n'est jamais une panne inventée), checklists des ordres, stratégies et packages, plans
-- calendaires ou compteur, calcul des échéances, génération des appels et des ordres sans doublon, simulation.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.preventive','maintenance','preventive','Gérer les plans de maintenance préventive et lancer leur planification'),
 ('maintenance.measure','maintenance','measure','Saisir les relevés de mesure et de compteur');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
 ('admin','maintenance.preventive'),('admin','maintenance.measure');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM public.erp_roles r CROSS JOIN (VALUES ('maintenance.preventive'),('maintenance.measure')) p(code)
WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Paramètres ajoutés (tous désactivables).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_settings
  ADD COLUMN checks_required_for_final boolean NOT NULL DEFAULT true,
  ADD COLUMN default_call_horizon_days integer NOT NULL DEFAULT 14 CHECK (default_call_horizon_days BETWEEN 0 AND 365),
  ADD COLUMN preventive_tolerance_days integer NOT NULL DEFAULT 0 CHECK (preventive_tolerance_days BETWEEN 0 AND 365);

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'version',0))
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','expected_version']);
  _release:=qerp_module_internal.eam_bool(_data,'release_second_person',(_cur->>'release_second_person')::boolean);
  _checks:=qerp_module_internal.eam_bool(_data,'checks_required_for_final',(_cur->>'checks_required_for_final')::boolean);
  _horizon:=coalesce(qerp_module_internal.eam_number(_data,'default_call_horizon_days'),(_cur->>'default_call_horizon_days')::numeric);
  _tolerance:=coalesce(qerp_module_internal.eam_number(_data,'preventive_tolerance_days'),(_cur->>'preventive_tolerance_days')::numeric);
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
  END IF;
  SELECT * INTO s FROM public.eam_settings x WHERE x.tenant_id=_tenant FOR UPDATE;
  IF FOUND THEN
    PERFORM qerp_module_internal.eam_version(_data,s.version);
    UPDATE public.eam_settings SET release_second_person=_release,checks_required_for_final=_checks,default_call_horizon_days=_horizon,
      preventive_tolerance_days=_tolerance,version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,updated_by) VALUES (_tenant,_release,_checks,_horizon,_tolerance,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Points de mesure, compteurs, documents de mesure, alertes (FC-06).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_measuring_points (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=200),
  kind text NOT NULL CHECK (kind IN ('measurement','counter')),
  unit text NOT NULL CHECK (btrim(unit)<>'' AND length(unit)<=20),
  lower_limit numeric,
  upper_limit numeric,
  annual_estimate numeric CHECK (annual_estimate IS NULL OR annual_estimate>0),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  CHECK (lower_limit IS NULL OR upper_limit IS NULL OR lower_limit<upper_limit),
  CHECK (kind='counter' OR annual_estimate IS NULL)
);
CREATE UNIQUE INDEX eam_measuring_points_code ON public.eam_measuring_points(tenant_id,equipment_id,upper(code));

-- Un document de mesure ne se modifie jamais : une erreur s'annule (motif, auteur, date) et se ressaisit.
-- total_value : valeur cumulée du compteur (un changement de compteur repart de la valeur lue sans perdre le cumul).
CREATE TABLE public.eam_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  point_id uuid NOT NULL,
  reading_at timestamptz NOT NULL,
  value numeric NOT NULL,
  total_value numeric,
  counter_replaced boolean NOT NULL DEFAULT false,
  work_order_id uuid,
  notes text CHECK (notes IS NULL OR length(notes)<=1000),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz,
  cancelled_by uuid,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason)<=1000),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.eam_measuring_points(tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  CHECK ((cancelled_at IS NULL)=(cancel_reason IS NULL))
);
CREATE INDEX eam_measurements_point ON public.eam_measurements(tenant_id,point_id,reading_at);

CREATE TABLE public.eam_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  point_id uuid NOT NULL,
  measurement_id uuid NOT NULL,
  equipment_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('above','below')),
  value numeric NOT NULL,
  limit_value numeric NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','converted','dismissed')),
  notification_id uuid,
  handled_by uuid,
  handled_by_name text,
  handled_at timestamptz,
  comment text CHECK (comment IS NULL OR length(comment)<=1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,measurement_id),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.eam_measuring_points(tenant_id,id),
  FOREIGN KEY (tenant_id,measurement_id) REFERENCES public.eam_measurements(tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,notification_id) REFERENCES public.eam_notifications(tenant_id,id),
  CHECK ((status='converted')=(notification_id IS NOT NULL)),
  CHECK (status<>'dismissed' OR comment IS NOT NULL)
);

-- Résultat d'un contrôle de checklist, saisi à l'exécution.
ALTER TABLE public.eam_work_order_checks
  ADD COLUMN result text CHECK (result IN ('pass','fail')),
  ADD COLUMN measured_value numeric,
  ADD COLUMN out_of_range boolean,
  ADD COLUMN notes text CHECK (notes IS NULL OR length(notes)<=1000),
  ADD COLUMN recorded_by uuid,
  ADD COLUMN recorded_by_name text,
  ADD COLUMN recorded_at timestamptz,
  ADD CONSTRAINT eam_work_order_checks_answer CHECK ((recorded_at IS NULL)=(result IS NULL));

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Stratégies, plans, cycles, appels (FC-05).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  unit text NOT NULL CHECK (unit IN ('day','week','month','counter')),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_strategies_code ON public.eam_strategies(tenant_id,upper(code));

CREATE TABLE public.eam_strategy_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  strategy_id uuid NOT NULL,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$'),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=200),
  interval_value numeric NOT NULL CHECK (interval_value>0),
  UNIQUE (tenant_id,strategy_id,code),
  FOREIGN KEY (tenant_id,strategy_id) REFERENCES public.eam_strategies(tenant_id,id) ON DELETE CASCADE
);

CREATE TABLE public.eam_maintenance_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  equipment_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('time','counter')),
  point_id uuid,
  strategy_id uuid,
  scheduling text NOT NULL DEFAULT 'fixed' CHECK (scheduling IN ('fixed','from_completion')),
  start_date date NOT NULL,
  start_counter numeric,
  call_horizon_days integer CHECK (call_horizon_days IS NULL OR call_horizon_days BETWEEN 0 AND 365),
  counter_call_offset numeric NOT NULL DEFAULT 0 CHECK (counter_call_offset>=0),
  priority text NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high','urgent')),
  warehouse_id uuid,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.eam_measuring_points(tenant_id,id),
  FOREIGN KEY (tenant_id,strategy_id) REFERENCES public.eam_strategies(tenant_id,id),
  FOREIGN KEY (warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
  CHECK ((kind='counter')=(point_id IS NOT NULL AND start_counter IS NOT NULL))
);
CREATE UNIQUE INDEX eam_maintenance_plans_code ON public.eam_maintenance_plans(tenant_id,upper(code));

-- Un cycle = un package : intervalle et gamme (par code, la version libérée au moment de l'appel s'applique).
CREATE TABLE public.eam_plan_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 50),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=200),
  interval_value numeric NOT NULL CHECK (interval_value>0),
  unit text NOT NULL CHECK (unit IN ('day','week','month','counter')),
  task_list_code text,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,plan_id,seq),
  FOREIGN KEY (tenant_id,plan_id) REFERENCES public.eam_maintenance_plans(tenant_id,id) ON DELETE CASCADE,
  CHECK (unit<>'day' OR interval_value=trunc(interval_value)),
  CHECK (unit NOT IN ('week','month') OR interval_value=trunc(interval_value))
);

-- Un appel par plan et par échéance : l'index unique interdit tout doublon, même sous deux lancements simultanés.
CREATE TABLE public.eam_plan_calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL,
  due_date date,
  due_counter numeric,
  cycle_ids uuid[] NOT NULL,
  status text NOT NULL DEFAULT 'called' CHECK (status IN ('called','completed','skipped')),
  work_order_id uuid,
  called_at timestamptz NOT NULL DEFAULT now(),
  called_by uuid NOT NULL,
  completed_on date,
  completed_counter numeric,
  skip_reason text CHECK (skip_reason IS NULL OR length(skip_reason)<=1000),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,plan_id) REFERENCES public.eam_maintenance_plans(tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  CHECK (num_nonnulls(due_date,due_counter)>=1),
  CHECK (status<>'skipped' OR skip_reason IS NOT NULL),
  CHECK (status<>'completed' OR completed_on IS NOT NULL)
);
CREATE UNIQUE INDEX eam_plan_calls_due_date ON public.eam_plan_calls(tenant_id,plan_id,due_date) WHERE due_counter IS NULL;
CREATE UNIQUE INDEX eam_plan_calls_due_counter ON public.eam_plan_calls(tenant_id,plan_id,due_counter) WHERE due_counter IS NOT NULL;
CREATE UNIQUE INDEX eam_plan_calls_order ON public.eam_plan_calls(tenant_id,work_order_id) WHERE work_order_id IS NOT NULL;

ALTER TABLE public.eam_work_orders ADD COLUMN plan_id uuid,
  ADD FOREIGN KEY (tenant_id,plan_id) REFERENCES public.eam_maintenance_plans(tenant_id,id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_measuring_points','eam_measurements','eam_alerts','eam_strategies','eam_strategy_packages',
    'eam_maintenance_plans','eam_plan_cycles','eam_plan_calls'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Points et relevés.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_measuring_point(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_measuring_points%ROWTYPE; _eq uuid; _kind text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','equipment_id','code','label','kind','unit','lower_limit',
    'upper_limit','annual_estimate','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    _kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['measurement','counter'],NULL);
    INSERT INTO public.eam_measuring_points(tenant_id,equipment_id,code,label,kind,unit,lower_limit,upper_limit,annual_estimate,active)
    VALUES (_tenant,_eq,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'label',200,true),_kind,
      qerp_module_internal.eam_text(_data,'unit',20,true),qerp_module_internal.eam_number(_data,'lower_limit'),
      qerp_module_internal.eam_number(_data,'upper_limit'),
      CASE WHEN _kind='counter' THEN qerp_module_internal.eam_number(_data,'annual_estimate') END,
      qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Point de mesure introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'kind' AND _data->>'kind'<>_row.kind) OR (_data ? 'code' AND upper(_data->>'code')<>upper(_row.code))
       OR (_data ? 'equipment_id' AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _row.equipment_id)
       OR (_data ? 'unit' AND qerp_module_internal.eam_text(_data,'unit',20,true)<>_row.unit
           AND EXISTS (SELECT 1 FROM public.eam_measurements m WHERE m.tenant_id=_tenant AND m.point_id=_id)) THEN
      RAISE EXCEPTION 'Code, type, équipement et unité (après un relevé) d''un point ne changent pas' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_measuring_points SET label=qerp_module_internal.eam_text(_data,'label',200,true),
      unit=coalesce(qerp_module_internal.eam_text(_data,'unit',20),unit),
      lower_limit=CASE WHEN _data ? 'lower_limit' THEN qerp_module_internal.eam_number(_data,'lower_limit') ELSE lower_limit END,
      upper_limit=CASE WHEN _data ? 'upper_limit' THEN qerp_module_internal.eam_number(_data,'upper_limit') ELSE upper_limit END,
      annual_estimate=CASE WHEN kind='counter' AND _data ? 'annual_estimate' THEN qerp_module_internal.eam_number(_data,'annual_estimate') ELSE annual_estimate END,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'measuring_point',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'lower_limit',_row.lower_limit,'upper_limit',_row.upper_limit));
  RETURN jsonb_build_object('point',to_jsonb(_row)-'tenant_id');
END $$;

-- Dernier relevé valable (non annulé) d'un point.
CREATE FUNCTION qerp_module_internal.eam_last_measurement(_tenant uuid,_point uuid) RETURNS public.eam_measurements
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT m.* FROM public.eam_measurements m WHERE m.tenant_id=_tenant AND m.point_id=_point AND m.cancelled_at IS NULL
  ORDER BY m.reading_at DESC,m.created_at DESC LIMIT 1
$$;

CREATE FUNCTION qerp_module_internal.eam_record_measurement(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_measuring_points%ROWTYPE; _last public.eam_measurements%ROWTYPE; _at timestamptz; _value numeric;
  _replaced boolean; _total numeric; _id uuid:=gen_random_uuid(); _order uuid; _alert jsonb; _calls jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.measure');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['point_id','reading_at','value','counter_replaced','work_order_id','notes']);
  SELECT * INTO _p FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.id=qerp_module_internal.eam_uuid(_data,'point_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Point de mesure introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF NOT _p.active THEN RAISE EXCEPTION 'Point de mesure inactif' USING ERRCODE='QG050'; END IF;
  _at:=qerp_module_internal.eam_moment(_data,'reading_at');
  -- La valeur est toujours lue sur le terrain : elle n'est jamais déduite ni recopiée.
  _value:=qerp_module_internal.eam_number(_data,'value',true);
  _replaced:=qerp_module_internal.eam_bool(_data,'counter_replaced',false);
  _order:=qerp_module_internal.eam_uuid(_data,'work_order_id');
  IF _order IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order AND w.equipment_id=_p.equipment_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail étranger à l''équipement du point' USING ERRCODE='QG050'; END IF;
  END IF;
  _last:=qerp_module_internal.eam_last_measurement(_tenant,_p.id);
  IF _last.id IS NOT NULL AND _at<_last.reading_at THEN
    RAISE EXCEPTION 'Relevé antérieur au dernier relevé valable (%) : saisissez dans l''ordre',to_char(_last.reading_at,'DD/MM/YYYY HH24:MI')
      USING ERRCODE='QG050';
  END IF;
  IF _p.kind='counter' THEN
    IF _value<0 THEN RAISE EXCEPTION 'Valeur de compteur négative refusée' USING ERRCODE='QG050'; END IF;
    IF _last.id IS NULL THEN _total:=_value;
    ELSIF _replaced THEN _total:=_last.total_value+_value;
    ELSIF _value<_last.value THEN
      RAISE EXCEPTION 'Compteur en recul (% < %) : indiquez un changement de compteur si c''est le cas',_value,_last.value USING ERRCODE='QG050';
    ELSE _total:=_last.total_value+(_value-_last.value);
    END IF;
  ELSIF _replaced THEN RAISE EXCEPTION 'Changement de compteur sans objet pour une mesure' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_measurements(id,tenant_id,point_id,reading_at,value,total_value,counter_replaced,work_order_id,notes,created_by,created_by_name)
  VALUES (_id,_tenant,_p.id,_at,_value,_total,_replaced,_order,qerp_module_internal.eam_text(_data,'notes',1000),auth.uid(),
    qerp_module_internal.eam_actor_name());
  -- Seuil franchi : une alerte à qualifier, jamais une panne enregistrée d'office.
  IF _p.upper_limit IS NOT NULL AND _value>_p.upper_limit OR _p.lower_limit IS NOT NULL AND _value<_p.lower_limit THEN
    INSERT INTO public.eam_alerts(tenant_id,point_id,measurement_id,equipment_id,direction,value,limit_value)
    VALUES (_tenant,_p.id,_id,_p.equipment_id,CASE WHEN _value>_p.upper_limit THEN 'above' ELSE 'below' END,_value,
      CASE WHEN _value>_p.upper_limit THEN _p.upper_limit ELSE _p.lower_limit END)
    RETURNING to_jsonb(eam_alerts.*)-'tenant_id' INTO _alert;
    PERFORM qerp_module_internal.eam_log(_tenant,'alert',(_alert->>'id')::uuid,'create',_alert);
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'measuring_point',_p.id,'measure',jsonb_build_object('value',_value,'reading_at',_at,'total',_total));
  -- Plans compteur rattachés : appel immédiat si l'échéance est atteinte.
  IF _p.kind='counter' THEN
    _calls:=qerp_module_internal.eam_schedule(_tenant,NULL,_p.id,CURRENT_DATE);
  END IF;
  RETURN jsonb_build_object('measurement',(SELECT to_jsonb(m)-'tenant_id' FROM public.eam_measurements m WHERE m.id=_id),
    'alert',_alert,'calls',coalesce(_calls,'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_cancel_measurement(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _m public.eam_measurements%ROWTYPE; _reason text; _later boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.measure');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','reason']);
  SELECT * INTO _m FROM public.eam_measurements m WHERE m.tenant_id=_tenant AND m.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Relevé introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _m.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Relevé déjà annulé' USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  -- Un compteur ne s'annule qu'au dernier relevé : sinon les cumuls suivants deviendraient faux.
  SELECT EXISTS (SELECT 1 FROM public.eam_measurements x WHERE x.tenant_id=_tenant AND x.point_id=_m.point_id AND x.cancelled_at IS NULL
    AND (x.reading_at,x.created_at)>(_m.reading_at,_m.created_at)) INTO _later;
  IF _m.total_value IS NOT NULL AND _later THEN
    RAISE EXCEPTION 'Seul le dernier relevé d''un compteur peut être annulé' USING ERRCODE='QG050';
  END IF;
  IF EXISTS (SELECT 1 FROM public.eam_alerts a WHERE a.tenant_id=_tenant AND a.measurement_id=_m.id AND a.status='converted') THEN
    RAISE EXCEPTION 'Relevé à l''origine d''une anomalie : traitez l''anomalie' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_measurements SET cancelled_at=now(),cancelled_by=auth.uid(),cancel_reason=_reason WHERE id=_m.id;
  UPDATE public.eam_alerts SET status='dismissed',comment='Relevé annulé : '||_reason,handled_by=auth.uid(),
    handled_by_name=qerp_module_internal.eam_actor_name(),handled_at=now(),version=version+1
   WHERE tenant_id=_tenant AND measurement_id=_m.id AND status IN ('open','acknowledged');
  PERFORM qerp_module_internal.eam_log(_tenant,'measuring_point',_m.point_id,'cancel_measurement',jsonb_build_object('measurement_id',_m.id,'reason',_reason));
  RETURN jsonb_build_object('measurement',(SELECT to_jsonb(m)-'tenant_id' FROM public.eam_measurements m WHERE m.id=_m.id));
END $$;

-- Alerte : prise en compte, classement (motif) ou conversion en anomalie qualifiable.
CREATE FUNCTION qerp_module_internal.eam_handle_alert(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _a public.eam_alerts%ROWTYPE; _decision text; _comment text; _p public.eam_measuring_points%ROWTYPE; _n jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','decision','comment','priority']);
  SELECT * INTO _a FROM public.eam_alerts a WHERE a.tenant_id=_tenant AND a.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Alerte introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_a.version);
  IF _a.status NOT IN ('open','acknowledged') THEN RAISE EXCEPTION 'Alerte déjà traitée' USING ERRCODE='QG050'; END IF;
  _decision:=qerp_module_internal.eam_choice(_data,'decision',ARRAY['acknowledge','dismiss','convert'],NULL);
  _comment:=qerp_module_internal.eam_text(_data,'comment',1000,_decision='dismiss');
  SELECT * INTO _p FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.id=_a.point_id;
  IF _decision='convert' THEN
    PERFORM qerp_module_internal.eam_require('maintenance.notify');
    _n:=qerp_module_internal.eam_notify(_tenant,jsonb_build_object('equipment_id',_a.equipment_id,
      'title',left(format('Seuil %s franchi : %s %s (limite %s)',_p.label,trim_scale(_a.value),_p.unit,trim_scale(_a.limit_value)),200),
      'description',_comment,'priority',coalesce(_data->>'priority','medium'),
      'observed_at',(SELECT m.reading_at FROM public.eam_measurements m WHERE m.id=_a.measurement_id)));
    UPDATE public.eam_alerts SET status='converted',notification_id=(_n->'notification'->>'id')::uuid,comment=_comment,handled_by=auth.uid(),
      handled_by_name=qerp_module_internal.eam_actor_name(),handled_at=now(),version=version+1 WHERE id=_a.id;
  ELSE
    PERFORM qerp_module_internal.eam_require('maintenance.plan');
    UPDATE public.eam_alerts SET status=CASE _decision WHEN 'acknowledge' THEN 'acknowledged' ELSE 'dismissed' END,comment=coalesce(_comment,comment),
      handled_by=auth.uid(),handled_by_name=qerp_module_internal.eam_actor_name(),handled_at=now(),version=version+1 WHERE id=_a.id;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'alert',_a.id,_decision,jsonb_build_object('comment',_comment));
  RETURN jsonb_build_object('alert',(SELECT to_jsonb(a)-'tenant_id' FROM public.eam_alerts a WHERE a.id=_a.id),'notification',_n->'notification');
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5. Checklists : saisie des résultats ; la confirmation finale peut exiger toutes les réponses (paramètre).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_record_checks(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _k public.eam_work_order_checks%ROWTYPE; _result text; _value numeric; _out boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','results']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  IF jsonb_typeof(_data->'results') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'results') NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Un à cinq cents résultats attendus' USING ERRCODE='22023';
  END IF;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'results') x LOOP
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['check_id','result','value','notes']);
    SELECT k.* INTO _k FROM public.eam_work_order_checks k JOIN public.eam_work_order_operations o ON o.tenant_id=k.tenant_id AND o.id=k.operation_id
     WHERE k.tenant_id=_tenant AND k.id=qerp_module_internal.eam_uuid(_line,'check_id',true) AND o.work_order_id=_w.id FOR UPDATE OF k;
    IF NOT FOUND THEN RAISE EXCEPTION 'Contrôle étranger à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
    _value:=NULL; _out:=NULL;
    IF _k.kind='value' THEN
      _value:=qerp_module_internal.eam_number(_line,'value',true);
      _out:=(_k.min_value IS NOT NULL AND _value<_k.min_value) OR (_k.max_value IS NOT NULL AND _value>_k.max_value);
      _result:=CASE WHEN _out THEN 'fail' ELSE 'pass' END;
    ELSE
      _result:=qerp_module_internal.eam_choice(_line,'result',ARRAY['pass','fail'],NULL);
    END IF;
    IF _result='fail' AND qerp_module_internal.eam_text(_line,'notes',1000) IS NULL THEN
      RAISE EXCEPTION 'Contrôle « % » non conforme : constat requis',_k.label USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_work_order_checks SET result=_result,measured_value=_value,out_of_range=_out,notes=qerp_module_internal.eam_text(_line,'notes',1000),
      recorded_by=auth.uid(),recorded_by_name=qerp_module_internal.eam_actor_name(),recorded_at=now() WHERE id=_k.id;
  END LOOP;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'record_checks',jsonb_build_object('results',_data->'results'));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_final_requires_checks() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _missing integer;
BEGIN
  IF NEW.is_final AND NEW.reversal_of IS NULL AND (qerp_module_internal.eam_settings_of(NEW.tenant_id)->>'checks_required_for_final')::boolean THEN
    SELECT count(*) INTO _missing FROM public.eam_work_order_checks k JOIN public.eam_work_order_operations o ON o.tenant_id=k.tenant_id AND o.id=k.operation_id
     WHERE k.tenant_id=NEW.tenant_id AND o.work_order_id=NEW.work_order_id AND k.result IS NULL;
    IF _missing>0 THEN RAISE EXCEPTION 'Confirmation finale : % contrôle(s) de la checklist sans réponse',_missing USING ERRCODE='QG050'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_final_requires_checks BEFORE INSERT ON public.eam_confirmations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_final_requires_checks();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Stratégies et plans.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_strategy(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_strategies%ROWTYPE; _p jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','unit','active','packages']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_strategies(tenant_id,code,name,unit,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
      qerp_module_internal.eam_choice(_data,'unit',ARRAY['day','week','month','counter'],NULL),qerp_module_internal.eam_bool(_data,'active',true))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_strategies s WHERE s.tenant_id=_tenant AND s.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stratégie introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'unit' AND _data->>'unit'<>_row.unit) OR (_data ? 'code' AND upper(_data->>'code')<>upper(_row.code)) THEN
      RAISE EXCEPTION 'Le code et l''unité d''une stratégie ne changent pas' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_strategies SET name=qerp_module_internal.eam_text(_data,'name',200,true),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE id=_id RETURNING * INTO _row;
  END IF;
  IF _data ? 'packages' THEN
    IF jsonb_typeof(_data->'packages')<>'array' OR jsonb_array_length(_data->'packages')>50 THEN
      RAISE EXCEPTION 'Cinquante packages au plus' USING ERRCODE='22023';
    END IF;
    DELETE FROM public.eam_strategy_packages WHERE tenant_id=_tenant AND strategy_id=_row.id;
    FOR _p IN SELECT x FROM jsonb_array_elements(_data->'packages') x LOOP
      PERFORM qerp_module_internal.eam_only(_p,ARRAY['code','label','interval_value']);
      IF qerp_module_internal.eam_number(_p,'interval_value',true)<=0
         OR (_row.unit<>'counter' AND qerp_module_internal.eam_number(_p,'interval_value',true)<>trunc(qerp_module_internal.eam_number(_p,'interval_value',true))) THEN
        RAISE EXCEPTION 'Intervalle positif requis (entier pour une unité de temps)' USING ERRCODE='QG050';
      END IF;
      BEGIN
        INSERT INTO public.eam_strategy_packages(tenant_id,strategy_id,code,label,interval_value)
        VALUES (_tenant,_row.id,qerp_module_internal.eam_text(_p,'code',20,true),qerp_module_internal.eam_text(_p,'label',200,true),
          qerp_module_internal.eam_number(_p,'interval_value',true));
      EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Package % cité deux fois',_p->>'code' USING ERRCODE='QG050'; END;
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'plan',_row.id,'save_strategy',jsonb_build_object('code',_row.code));
  RETURN jsonb_build_object('strategy',to_jsonb(_row)-'tenant_id'||jsonb_build_object('packages',
    coalesce((SELECT jsonb_agg(to_jsonb(p)-'tenant_id' ORDER BY p.interval_value) FROM public.eam_strategy_packages p WHERE p.strategy_id=_row.id),'[]')));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_plan(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_maintenance_plans%ROWTYPE; _kind text; _eq uuid; _point uuid; _strategy public.eam_strategies%ROWTYPE;
  _c jsonb; _seq integer:=0; _unit text; _tl text; _wh uuid; _called boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','equipment_id','kind','point_id','strategy_id',
    'scheduling','start_date','start_counter','call_horizon_days','counter_call_offset','priority','warehouse_id','status','cycles']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _wh:=qerp_module_internal.eam_uuid(_data,'warehouse_id');
  IF _wh IS NOT NULL THEN
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    _kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['time','counter'],NULL);
    _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq AND o.technical_status<>'decommissioned';
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement à décrire en maintenance (et non déclassé) avant de planifier' USING ERRCODE='QG050'; END IF;
    _point:=qerp_module_internal.eam_uuid(_data,'point_id');
    IF _kind='counter' THEN
      PERFORM 1 FROM public.eam_measuring_points m WHERE m.tenant_id=_tenant AND m.id=_point AND m.kind='counter' AND m.equipment_id=_eq AND m.active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Plan compteur : compteur actif de l''équipement requis' USING ERRCODE='QG050'; END IF;
      IF qerp_module_internal.eam_number(_data,'start_counter',true)<0 THEN RAISE EXCEPTION 'Compteur de départ négatif' USING ERRCODE='QG050'; END IF;
    ELSE _point:=NULL;
    END IF;
    INSERT INTO public.eam_maintenance_plans(tenant_id,code,name,equipment_id,kind,point_id,scheduling,start_date,start_counter,
      call_horizon_days,counter_call_offset,priority,warehouse_id,created_by)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),_eq,_kind,_point,
      qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],'fixed'),
      qerp_module_internal.eam_date(_data,'start_date',CURRENT_DATE),
      CASE WHEN _kind='counter' THEN qerp_module_internal.eam_number(_data,'start_counter',true) END,
      qerp_module_internal.eam_number(_data,'call_horizon_days'),coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),0),
      qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],'medium'),_wh,auth.uid())
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Plan introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    _called:=EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_id);
    IF (_data ? 'code' AND upper(_data->>'code')<>upper(_row.code)) OR (_data ? 'kind' AND _data->>'kind'<>_row.kind)
       OR (_data ? 'equipment_id' AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _row.equipment_id)
       OR (_data ? 'point_id' AND qerp_module_internal.eam_uuid(_data,'point_id') IS DISTINCT FROM _row.point_id) THEN
      RAISE EXCEPTION 'Code, type, équipement et compteur d''un plan ne changent pas' USING ERRCODE='QG050';
    END IF;
    IF _called AND ((_data ? 'start_date' AND qerp_module_internal.eam_date(_data,'start_date',NULL) IS DISTINCT FROM _row.start_date)
       OR (_data ? 'start_counter' AND qerp_module_internal.eam_number(_data,'start_counter') IS DISTINCT FROM _row.start_counter)
       OR (_data ? 'scheduling' AND _data->>'scheduling'<>_row.scheduling)) THEN
      RAISE EXCEPTION 'Plan déjà appelé : départ et mode de calcul ne changent plus (créez un nouveau plan)' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_maintenance_plans SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),
      scheduling=qerp_module_internal.eam_choice(_data,'scheduling',ARRAY['fixed','from_completion'],scheduling),
      start_date=qerp_module_internal.eam_date(_data,'start_date',start_date),
      start_counter=CASE WHEN kind='counter' THEN coalesce(qerp_module_internal.eam_number(_data,'start_counter'),start_counter) END,
      call_horizon_days=CASE WHEN _data ? 'call_horizon_days' THEN qerp_module_internal.eam_number(_data,'call_horizon_days') ELSE call_horizon_days END,
      counter_call_offset=coalesce(qerp_module_internal.eam_number(_data,'counter_call_offset'),counter_call_offset),
      priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],priority),
      warehouse_id=CASE WHEN _data ? 'warehouse_id' THEN _wh ELSE warehouse_id END,
      status=qerp_module_internal.eam_choice(_data,'status',ARRAY['active','inactive'],status),
      version=version+1,updated_at=now() WHERE id=_id RETURNING * INTO _row;
  END IF;
  -- Cycles : donnés explicitement, ou copiés des packages de la stratégie.
  IF _data ? 'strategy_id' AND qerp_module_internal.eam_uuid(_data,'strategy_id') IS NOT NULL THEN
    SELECT * INTO _strategy FROM public.eam_strategies s WHERE s.tenant_id=_tenant AND s.id=qerp_module_internal.eam_uuid(_data,'strategy_id') AND s.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stratégie inconnue ou inactive' USING ERRCODE='QG050'; END IF;
    IF (_strategy.unit='counter')<>(_row.kind='counter') THEN RAISE EXCEPTION 'Stratégie incompatible avec le type du plan' USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_maintenance_plans SET strategy_id=_strategy.id WHERE id=_row.id;
    IF NOT (_data ? 'cycles') THEN
      DELETE FROM public.eam_plan_cycles WHERE tenant_id=_tenant AND plan_id=_row.id;
      INSERT INTO public.eam_plan_cycles(tenant_id,plan_id,seq,label,interval_value,unit)
      SELECT _tenant,_row.id,row_number() OVER (ORDER BY p.interval_value,p.code),p.label,p.interval_value,_strategy.unit
        FROM public.eam_strategy_packages p WHERE p.tenant_id=_tenant AND p.strategy_id=_strategy.id;
    END IF;
  END IF;
  IF _data ? 'cycles' THEN
    IF jsonb_typeof(_data->'cycles')<>'array' OR jsonb_array_length(_data->'cycles') NOT BETWEEN 1 AND 50 THEN
      RAISE EXCEPTION 'Un à cinquante cycles' USING ERRCODE='22023';
    END IF;
    DELETE FROM public.eam_plan_cycles WHERE tenant_id=_tenant AND plan_id=_row.id;
    FOR _c IN SELECT x FROM jsonb_array_elements(_data->'cycles') x LOOP
      PERFORM qerp_module_internal.eam_only(_c,ARRAY['label','interval_value','unit','task_list_code']);
      _unit:=qerp_module_internal.eam_choice(_c,'unit',ARRAY['day','week','month','counter'],CASE WHEN _row.kind='counter' THEN 'counter' ELSE 'month' END);
      IF (_unit='counter')<>(_row.kind='counter') THEN RAISE EXCEPTION 'Unité de cycle incompatible avec le type du plan' USING ERRCODE='QG050'; END IF;
      _tl:=qerp_module_internal.eam_text(_c,'task_list_code',30);
      IF _tl IS NOT NULL THEN
        PERFORM 1 FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=upper(_tl) AND t.status='released'
          AND (t.kind='generic' OR t.equipment_id=_row.equipment_id);
        IF NOT FOUND THEN RAISE EXCEPTION 'Gamme % : aucune version libérée applicable à l''équipement',_tl USING ERRCODE='QG050'; END IF;
      END IF;
      _seq:=_seq+1;
      INSERT INTO public.eam_plan_cycles(tenant_id,plan_id,seq,label,interval_value,unit,task_list_code)
      VALUES (_tenant,_row.id,_seq,coalesce(qerp_module_internal.eam_text(_c,'label',200),'Cycle '||_seq),
        qerp_module_internal.eam_number(_c,'interval_value',true),_unit,upper(_tl));
    END LOOP;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_row.id) THEN
    RAISE EXCEPTION 'Plan sans cycle : indiquez au moins un cycle ou une stratégie' USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'plan',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'status',_row.status));
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_row.id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7. Calcul des échéances. Mode « fixe » : départ + k × intervalle (sans dérive). Mode « depuis réalisation » :
--    dernière réalisation + intervalle. Un appel compte pour tous les cycles qu'il regroupe.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_add_interval(_from date,_value numeric,_unit text) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT CASE _unit WHEN 'day' THEN _from+_value::integer WHEN 'week' THEN _from+7*_value::integer
    ELSE (_from+make_interval(months=>_value::integer))::date END
$$;

-- Prochaine échéance de chaque cycle (date ou compteur), après le dernier appel du cycle ; _extra = appels simulés.
CREATE FUNCTION qerp_module_internal.eam_cycle_next(_p public.eam_maintenance_plans,_c public.eam_plan_cycles,_after_date date,
  _after_counter numeric,_base_date date,_base_counter numeric) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE k integer; d date; v numeric;
BEGIN
  IF _p.kind='time' THEN
    IF _p.scheduling='from_completion' AND _base_date IS NOT NULL THEN
      RETURN jsonb_build_object('due_date',qerp_module_internal.eam_add_interval(_base_date,_c.interval_value,_c.unit));
    END IF;
    k:=1;
    LOOP
      d:=CASE _c.unit WHEN 'month' THEN (_p.start_date+make_interval(months=>(k*_c.interval_value)::integer))::date
        ELSE qerp_module_internal.eam_add_interval(_p.start_date,k*_c.interval_value,_c.unit) END;
      EXIT WHEN _after_date IS NULL OR d>_after_date;
      k:=k+1;
      IF k>100000 THEN RAISE EXCEPTION 'Échéance introuvable' USING ERRCODE='QG050'; END IF;
    END LOOP;
    RETURN jsonb_build_object('due_date',d);
  END IF;
  IF _p.scheduling='from_completion' AND _base_counter IS NOT NULL THEN
    RETURN jsonb_build_object('due_counter',_base_counter+_c.interval_value);
  END IF;
  v:=_p.start_counter+_c.interval_value*greatest(1,floor((coalesce(_after_counter,_p.start_counter)-_p.start_counter)/_c.interval_value)+1);
  RETURN jsonb_build_object('due_counter',v);
END $$;

CREATE FUNCTION qerp_module_internal.eam_next_dues(_tenant uuid,_plan uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _last_date date; _last_counter numeric;
  _base_date date; _base_counter numeric;
BEGIN
  SELECT * INTO _p FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_plan;
  FOR _c IN SELECT * FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_plan ORDER BY c.seq LOOP
    SELECT max(x.due_date),max(x.due_counter) INTO _last_date,_last_counter FROM public.eam_plan_calls x
     WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids);
    -- Premier appel d'un plan démarré dans le passé : seule la dernière échéance dépassée est rattrapée, jamais toutes.
    IF _last_date IS NULL AND _p.kind='time' THEN
      _last_date:=qerp_module_internal.eam_add_interval(CURRENT_DATE,-_c.interval_value,_c.unit);
    END IF;
    IF _last_counter IS NULL AND _p.kind='counter' THEN
      _last_counter:=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id
        AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)-_c.interval_value;
    END IF;
    -- Réalisation : un appel ouvert du cycle bloque le mode « depuis réalisation » jusqu'à sa clôture.
    IF _p.scheduling='from_completion' THEN
      IF EXISTS (SELECT 1 FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids) AND x.status='called') THEN
        _out:=_out||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'waiting_completion',true);
        CONTINUE;
      END IF;
      SELECT x.completed_on,x.completed_counter INTO _base_date,_base_counter FROM public.eam_plan_calls x
       WHERE x.tenant_id=_tenant AND x.plan_id=_plan AND _c.id=ANY(x.cycle_ids) AND x.status IN ('completed','skipped')
       ORDER BY coalesce(x.completed_on,x.due_date) DESC NULLS LAST,x.called_at DESC LIMIT 1;
    ELSE _base_date:=NULL; _base_counter:=NULL;
    END IF;
    _out:=_out||(qerp_module_internal.eam_cycle_next(_p,_c,_last_date,_last_counter,_base_date,_base_counter)
      ||jsonb_build_object('cycle_id',_c.id,'label',_c.label,'interval_value',_c.interval_value,'unit',_c.unit,'task_list_code',_c.task_list_code));
  END LOOP;
  RETURN _out;
END $$;

CREATE FUNCTION qerp_module_internal.eam_plan_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT to_jsonb(p)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,'point_code',m.code,'point_unit',m.unit,
    'strategy_code',s.code,
    'cycles',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id' ORDER BY c.seq) FROM public.eam_plan_cycles c WHERE c.tenant_id=p.tenant_id AND c.plan_id=p.id),'[]'),
    'calls',coalesce((SELECT jsonb_agg(to_jsonb(x)-'tenant_id'||jsonb_build_object('order_number',w.number,'order_status',w.status)
        ORDER BY coalesce(x.due_date,'infinity'::date) DESC,x.due_counter DESC NULLS LAST)
      FROM public.eam_plan_calls x LEFT JOIN public.eam_work_orders w ON w.tenant_id=x.tenant_id AND w.id=x.work_order_id
      WHERE x.tenant_id=p.tenant_id AND x.plan_id=p.id),'[]'),
    'current_counter',(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=p.tenant_id AND l.point_id=p.point_id
      AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1),
    'next',qerp_module_internal.eam_next_dues(p.tenant_id,p.id))
  FROM public.eam_maintenance_plans p
  JOIN public.inventory_equipment e ON e.tenant_id=p.tenant_id AND e.id=p.equipment_id
  LEFT JOIN public.eam_measuring_points m ON m.tenant_id=p.tenant_id AND m.id=p.point_id
  LEFT JOIN public.eam_strategies s ON s.tenant_id=p.tenant_id AND s.id=p.strategy_id
  WHERE p.tenant_id=_tenant AND p.id=_id
$$;

-- Ajoute à un ordre en préparation la version libérée d'une gamme (opérations, contrôles, pièces).
CREATE FUNCTION qerp_module_internal.eam_copy_task_list(_tenant uuid,_order uuid,_task_list uuid,_warehouse uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _seq integer; _op record; _new_op uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_task_list) THEN
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_warehouse AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt de sortie des pièces requis (actif, dans la société)' USING ERRCODE='QG050'; END IF;
  END IF;
  SELECT coalesce(max(o.seq),0) INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_order;
  FOR _op IN SELECT * FROM public.eam_task_list_operations o WHERE o.tenant_id=_tenant AND o.task_list_id=_task_list ORDER BY o.seq LOOP
    _seq:=_seq+1;
    IF _seq>999 THEN RAISE EXCEPTION 'Trop d''opérations sur l''ordre' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,task_list_operation_id)
    VALUES (_tenant,_order,_seq,_op.description,_op.planned_hours,_op.instructions,_op.work_center_id,_op.id) RETURNING id INTO _new_op;
    INSERT INTO public.eam_work_order_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
    SELECT _tenant,_new_op,k.seq,k.label,k.kind,k.unit,k.min_value,k.max_value FROM public.eam_task_list_checks k
     WHERE k.tenant_id=_tenant AND k.operation_id=_op.id;
  END LOOP;
  INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity)
  SELECT _tenant,_order,m.item_id,_warehouse,m.quantity FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_task_list
  ON CONFLICT (tenant_id,work_order_id,item_id,warehouse_id) DO UPDATE
    SET planned_quantity=eam_work_order_materials.planned_quantity+EXCLUDED.planned_quantity;
END $$;

-- Planification : crée un appel (et son ordre préventif) pour chaque échéance entrée dans l'horizon. Les cycles d'un
-- même plan échus à la même date sont regroupés en un seul ordre. Rejouer ne crée rien de plus (index uniques).
CREATE FUNCTION qerp_module_internal.eam_schedule(_tenant uuid,_plan uuid,_point uuid,_as_of date) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_maintenance_plans%ROWTYPE; _horizon integer; _dues jsonb; _group record; _counter numeric; _call uuid;
  _order uuid; _number text; _out jsonb:='[]'; _code text; _tl uuid; _cycle public.eam_plan_cycles%ROWTYPE; _title text;
BEGIN
  FOR _p IN SELECT * FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active'
      AND (_plan IS NULL OR p.id=_plan) AND (_point IS NULL OR p.point_id=_point) ORDER BY p.code FOR UPDATE LOOP
    IF EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id
               AND o.technical_status='decommissioned') THEN CONTINUE; END IF;
    _horizon:=coalesce(_p.call_horizon_days,(qerp_module_internal.eam_settings_of(_tenant)->>'default_call_horizon_days')::integer);
    _counter:=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id AND l.cancelled_at IS NULL
               ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1);
    _dues:=qerp_module_internal.eam_next_dues(_tenant,_p.id);
    FOR _group IN
      SELECT (d->>'due_date')::date AS due_date,(d->>'due_counter')::numeric AS due_counter,array_agg((d->>'cycle_id')::uuid) AS cycles
        FROM jsonb_array_elements(_dues) d
       WHERE NOT coalesce((d->>'waiting_completion')::boolean,false)
         AND ((_p.kind='time' AND (d->>'due_date')::date<=_as_of+_horizon)
           OR (_p.kind='counter' AND _counter IS NOT NULL AND _counter>=(d->>'due_counter')::numeric-_p.counter_call_offset))
       GROUP BY 1,2 ORDER BY 1,2 LOOP
      _call:=gen_random_uuid();
      BEGIN
        INSERT INTO public.eam_plan_calls(id,tenant_id,plan_id,due_date,due_counter,cycle_ids,called_by)
        VALUES (_call,_tenant,_p.id,CASE WHEN _p.kind='time' THEN _group.due_date END,_group.due_counter,_group.cycles,auth.uid());
      EXCEPTION WHEN unique_violation THEN CONTINUE;  -- déjà appelé : aucun doublon
      END;
      _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
      _order:=gen_random_uuid();
      SELECT string_agg(c.label,' + ' ORDER BY c.seq) INTO _title FROM public.eam_plan_cycles c WHERE c.id=ANY(_group.cycles);
      INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,plan_id,equipment_id,functional_location_id,title,priority,planned_start,
        created_by,created_by_name)
      SELECT _order,_tenant,_number,'preventive',_p.id,_p.equipment_id,o.functional_location_id,left(_p.name||' — '||_title,200),_p.priority,
        greatest(coalesce(_group.due_date,_as_of),_as_of),auth.uid(),qerp_module_internal.eam_actor_name()
        FROM (SELECT 1) one LEFT JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.equipment_id=_p.equipment_id;
      FOR _cycle IN SELECT * FROM public.eam_plan_cycles c WHERE c.id=ANY(_group.cycles) AND c.task_list_code IS NOT NULL ORDER BY c.seq LOOP
        SELECT t.id INTO _tl FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=_cycle.task_list_code AND t.status='released';
        IF _tl IS NULL THEN RAISE EXCEPTION 'Plan % : la gamme % n''a plus de version libérée',_p.code,_cycle.task_list_code USING ERRCODE='QG050'; END IF;
        PERFORM qerp_module_internal.eam_copy_task_list(_tenant,_order,_tl,_p.warehouse_id);
        UPDATE public.eam_work_orders SET task_list_id=coalesce(task_list_id,_tl) WHERE id=_order;
      END LOOP;
      UPDATE public.eam_plan_calls SET work_order_id=_order WHERE id=_call;
      PERFORM qerp_module_internal.eam_log(_tenant,'plan',_p.id,'call',jsonb_build_object('due_date',_group.due_date,'due_counter',_group.due_counter,
        'order',_number));
      PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_order,'create',jsonb_build_object('number',_number,'plan',_p.code));
      _out:=_out||jsonb_build_object('plan_code',_p.code,'due_date',_group.due_date,'due_counter',_group.due_counter,'order_id',_order,'order_number',_number);
    END LOOP;
  END LOOP;
  RETURN _out;
END $$;

CREATE FUNCTION qerp_module_internal.eam_run_scheduling(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _as_of date; _calls jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['plan_id','as_of']);
  _as_of:=qerp_module_internal.eam_date(_data,'as_of',CURRENT_DATE);
  IF _as_of<>CURRENT_DATE THEN RAISE EXCEPTION 'La planification se lance à la date du jour (utilisez la simulation pour une autre date)' USING ERRCODE='QG050'; END IF;
  _calls:=qerp_module_internal.eam_schedule(_tenant,qerp_module_internal.eam_uuid(_data,'plan_id'),NULL,_as_of);
  RETURN jsonb_build_object('calls',_calls);
END $$;

-- Simulation : échéances des N prochains jours, sans rien écrire. Un compteur est projeté au rythme annuel estimé ;
-- sans estimation, la date reste inconnue.
CREATE FUNCTION qerp_module_internal.eam_read_simulation(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _days integer; _p public.eam_maintenance_plans%ROWTYPE; _c public.eam_plan_cycles%ROWTYPE; _out jsonb:='[]'; _next jsonb;
  _last date; _counter numeric; _rate numeric; _base date; _n integer; _due numeric; _point public.eam_measuring_points%ROWTYPE;
  _last_counter numeric; _from_date date;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['plan_id','days']);
  _days:=coalesce(qerp_module_internal.eam_number(_data,'days'),365);
  IF _days NOT BETWEEN 1 AND 1830 THEN RAISE EXCEPTION 'Horizon de simulation entre 1 et 1830 jours' USING ERRCODE='22023'; END IF;
  FOR _p IN SELECT * FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.status='active'
      AND (qerp_module_internal.eam_uuid(_data,'plan_id') IS NULL OR p.id=qerp_module_internal.eam_uuid(_data,'plan_id')) LOOP
    IF _p.kind='counter' THEN
      SELECT * INTO _point FROM public.eam_measuring_points m WHERE m.id=_p.point_id;
      SELECT l.total_value,l.reading_at::date INTO _counter,_base FROM public.eam_measurements l WHERE l.tenant_id=_tenant AND l.point_id=_p.point_id
        AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1;
      _rate:=_point.annual_estimate/365.0;
    END IF;
    FOR _c IN SELECT * FROM public.eam_plan_cycles c WHERE c.tenant_id=_tenant AND c.plan_id=_p.id ORDER BY c.seq LOOP
      SELECT max(x.due_date),max(x.due_counter) INTO _last,_last_counter FROM public.eam_plan_calls x
       WHERE x.tenant_id=_tenant AND x.plan_id=_p.id AND _c.id=ANY(x.cycle_ids);
      IF _last IS NULL AND _p.kind='time' THEN _last:=qerp_module_internal.eam_add_interval(CURRENT_DATE,-_c.interval_value,_c.unit); END IF;
      _n:=0;
      _from_date:=CASE WHEN _p.scheduling='from_completion' THEN coalesce(_last,CURRENT_DATE) END;
      LOOP
        _n:=_n+1;
        EXIT WHEN _n>200;
        IF _p.kind='time' THEN
          IF _p.scheduling='from_completion' THEN
            _from_date:=qerp_module_internal.eam_add_interval(_from_date,_c.interval_value,_c.unit);
            _next:=jsonb_build_object('due_date',_from_date);
          ELSE
            _next:=qerp_module_internal.eam_cycle_next(_p,_c,_last,NULL,NULL,NULL);
            _last:=(_next->>'due_date')::date;
          END IF;
          EXIT WHEN (_next->>'due_date')::date>CURRENT_DATE+_days;
          _out:=_out||jsonb_build_object('plan_code',_p.code,'plan_name',_p.name,'cycle',_c.label,'due_date',_next->>'due_date','estimated',false);
        ELSE
          _due:=CASE WHEN _p.scheduling='from_completion' THEN coalesce(_last_counter,_p.start_counter)+_c.interval_value
            ELSE (qerp_module_internal.eam_cycle_next(_p,_c,NULL,coalesce(_last_counter,_counter),NULL,NULL)->>'due_counter')::numeric END;
          _last_counter:=_due;
          IF _rate IS NULL OR _counter IS NULL THEN
            _out:=_out||jsonb_build_object('plan_code',_p.code,'plan_name',_p.name,'cycle',_c.label,'due_counter',_due,'due_date',NULL,'estimated',true);
            EXIT;
          END IF;
          EXIT WHEN _base+ceil(greatest(_due-_counter,0)/_rate)::integer>CURRENT_DATE+_days;
          _out:=_out||jsonb_build_object('plan_code',_p.code,'plan_name',_p.name,'cycle',_c.label,'due_counter',_due,
            'due_date',_base+ceil(greatest(_due-_counter,0)/_rate)::integer,'estimated',true);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('dues',coalesce((SELECT jsonb_agg(x ORDER BY x->>'due_date' NULLS LAST,x->>'plan_code') FROM jsonb_array_elements(_out) x),'[]'));
END $$;

-- Sauter un appel (ordre encore en préparation, motif obligatoire) : l'échéance reste consommée, sans doublon.
CREATE FUNCTION qerp_module_internal.eam_skip_call(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _x public.eam_plan_calls%ROWTYPE; _reason text; _w public.eam_work_orders%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.preventive');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','reason']);
  SELECT * INTO _x FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appel introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _x.status<>'called' THEN RAISE EXCEPTION 'Appel déjà réalisé ou sauté' USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_x.work_order_id FOR UPDATE;
  IF FOUND AND _w.status NOT IN ('draft','cancelled') THEN
    RAISE EXCEPTION 'Ordre % déjà libéré : annulez-le ou réalisez-le',_w.number USING ERRCODE='QG050';
  END IF;
  IF FOUND AND _w.status='draft' THEN
    UPDATE public.eam_work_orders SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),cancel_reason='Appel sauté : '||_reason,
      version=version+1,updated_at=now() WHERE id=_w.id;
  END IF;
  UPDATE public.eam_plan_calls SET status='skipped',skip_reason=_reason,completed_on=CURRENT_DATE WHERE id=_x.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'plan',_x.plan_id,'skip_call',jsonb_build_object('call',_x.id,'reason',_reason));
  RETURN jsonb_build_object('plan',qerp_module_internal.eam_plan_json(_tenant,_x.plan_id));
END $$;

-- Réalisation : la clôture technique d'un ordre préventif solde son appel (date et compteur du jour) ; son
-- annulation le saute avec le motif d'annulation.
CREATE FUNCTION qerp_module_internal.eam_call_follow_order() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _point uuid;
BEGIN
  IF NEW.status='technically_closed' AND OLD.status<>'technically_closed' THEN
    SELECT p.point_id INTO _point FROM public.eam_maintenance_plans p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.plan_id;
    UPDATE public.eam_plan_calls SET status='completed',completed_on=NEW.closed_at::date,
      completed_counter=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=NEW.tenant_id AND l.point_id=_point
        AND l.cancelled_at IS NULL ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status='called';
  ELSIF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
    UPDATE public.eam_plan_calls SET status='skipped',skip_reason=coalesce(NEW.cancel_reason,'Ordre annulé'),completed_on=NEW.cancelled_at::date
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status='called';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_call_follow_order AFTER UPDATE OF status ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_call_follow_order();

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_before_decommission(_tenant uuid,_equipment uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _plans text;
BEGIN
  SELECT string_agg(p.code,', ' ORDER BY p.code) INTO _plans FROM public.eam_maintenance_plans p
   WHERE p.tenant_id=_tenant AND p.equipment_id=_equipment AND p.status='active';
  IF _plans IS NOT NULL THEN RAISE EXCEPTION 'Plans préventifs encore actifs : % (désactivez-les)',_plans USING ERRCODE='QG050'; END IF;
END $$;

-- La gamme appliquée à la main passe aussi par la copie commune.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_apply_task_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _t public.eam_task_lists%ROWTYPE; _class uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','task_list_id','warehouse_id']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  SELECT * INTO _t FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.id=qerp_module_internal.eam_uuid(_data,'task_list_id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _t.status<>'released' THEN RAISE EXCEPTION 'Gamme % : seule la version libérée s''applique',_t.code USING ERRCODE='QG050'; END IF;
  IF _t.kind='specific' AND _t.equipment_id<>_w.equipment_id THEN RAISE EXCEPTION 'Gamme spécifique d''un autre équipement' USING ERRCODE='QG050'; END IF;
  IF _t.class_id IS NOT NULL THEN
    SELECT o.class_id INTO _class FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_w.equipment_id;
    IF _class IS DISTINCT FROM _t.class_id THEN RAISE EXCEPTION 'Gamme réservée à une autre classe d''équipement' USING ERRCODE='QG050'; END IF;
  END IF;
  PERFORM qerp_module_internal.eam_copy_task_list(_tenant,_w.id,_t.id,qerp_module_internal.eam_uuid(_data,'warehouse_id'));
  UPDATE public.eam_work_orders SET task_list_id=_t.id,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'apply_task_list',jsonb_build_object('code',_t.code,'revision',_t.revision));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8. Lectures.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_read_preventive(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object(
    'strategies',coalesce((SELECT jsonb_agg(to_jsonb(s)-'tenant_id'||jsonb_build_object('packages',
        coalesce((SELECT jsonb_agg(to_jsonb(p)-'tenant_id' ORDER BY p.interval_value) FROM public.eam_strategy_packages p WHERE p.strategy_id=s.id),'[]'))
        ORDER BY s.code) FROM public.eam_strategies s WHERE s.tenant_id=_tenant),'[]'),
    'plans',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_plan_json(_tenant,p.id) ORDER BY p.code) FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant),'[]'),
    'points',coalesce((SELECT jsonb_agg(to_jsonb(m)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
        'last',(SELECT to_jsonb(l)-'tenant_id' FROM public.eam_measurements l WHERE l.tenant_id=m.tenant_id AND l.point_id=m.id AND l.cancelled_at IS NULL
                ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)) ORDER BY e.code,m.code)
      FROM public.eam_measuring_points m JOIN public.inventory_equipment e ON e.tenant_id=m.tenant_id AND e.id=m.equipment_id WHERE m.tenant_id=_tenant),'[]'),
    'alerts',coalesce((SELECT jsonb_agg(to_jsonb(a)-'tenant_id'||jsonb_build_object('point_code',m.code,'point_label',m.label,'unit',m.unit,
        'equipment_code',e.code,'equipment_name',e.name,'reading_at',x.reading_at) ORDER BY a.created_at DESC)
      FROM public.eam_alerts a JOIN public.eam_measuring_points m ON m.tenant_id=a.tenant_id AND m.id=a.point_id
      JOIN public.eam_measurements x ON x.id=a.measurement_id
      JOIN public.inventory_equipment e ON e.tenant_id=a.tenant_id AND e.id=a.equipment_id WHERE a.tenant_id=_tenant),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_measurements(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _point uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['point_id']);
  _point:=qerp_module_internal.eam_uuid(_data,'point_id',true);
  PERFORM 1 FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.id=_point;
  IF NOT FOUND THEN RAISE EXCEPTION 'Point de mesure introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('measurements',coalesce((SELECT jsonb_agg(to_jsonb(m)-'tenant_id' ORDER BY m.reading_at DESC,m.created_at DESC)
    FROM public.eam_measurements m WHERE m.tenant_id=_tenant AND m.point_id=_point),'[]'));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_preventive','eam_read_preventive',true),
 ('read_measurements','eam_read_measurements',true),
 ('read_simulation','eam_read_simulation',true),
 ('save_measuring_point','eam_save_measuring_point',false),
 ('record_measurement','eam_record_measurement',false),
 ('cancel_measurement','eam_cancel_measurement',false),
 ('handle_alert','eam_handle_alert',false),
 ('record_checks','eam_record_checks',false),
 ('save_strategy','eam_save_strategy',false),
 ('save_plan','eam_save_plan',false),
 ('run_scheduling','eam_run_scheduling',false),
 ('skip_call','eam_skip_call',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
