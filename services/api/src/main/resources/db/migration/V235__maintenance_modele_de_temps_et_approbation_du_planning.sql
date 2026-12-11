-- V235 : Maintenance (EAM) — disponibilité selon un modèle de temps paramétrable (FC-12-P0-08) et approbation
-- paramétrable du planning figé (FC-07-P0-08). Rien n'est imposé : par défaut le temps d'ouverture reste continu
-- (24 h sur 24, comportement de V234) et un planning figé est approuvé dès sa création (comportement de V233).
-- La société choisit son modèle (calendrier industriel + heures par jour ouvré) ; un équipement peut avoir le sien.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.approve_baseline','maintenance','approve_baseline','Approuver ou refuser un planning de maintenance figé');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','maintenance.approve_baseline');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'maintenance.approve_baseline' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Paramètres de la société et surcharge par équipement.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_settings
  ADD COLUMN availability_basis text NOT NULL DEFAULT 'continuous' CHECK (availability_basis IN ('continuous','calendar')),
  ADD COLUMN availability_calendar_id uuid,
  ADD COLUMN availability_hours_per_day numeric(5,2) NOT NULL DEFAULT 24
    CHECK (availability_hours_per_day>0 AND availability_hours_per_day<=24),
  ADD COLUMN baseline_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN baseline_second_person boolean NOT NULL DEFAULT true,
  ADD FOREIGN KEY (tenant_id,availability_calendar_id) REFERENCES public.eam_calendars(tenant_id,id);

ALTER TABLE public.eam_technical_objects
  ADD COLUMN operating_calendar_id uuid,
  ADD COLUMN operating_hours_per_day numeric(5,2) CHECK (operating_hours_per_day IS NULL
    OR (operating_hours_per_day>0 AND operating_hours_per_day<=24)),
  ADD FOREIGN KEY (tenant_id,operating_calendar_id) REFERENCES public.eam_calendars(tenant_id,id);

ALTER TABLE public.eam_baselines
  ADD COLUMN status text NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved','rejected')),
  ADD COLUMN decided_by uuid,
  ADD COLUMN decided_by_name text,
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN decision_comment text CHECK (decision_comment IS NULL OR length(decision_comment)<=1000),
  ADD CONSTRAINT eam_baselines_rejection_reason CHECK (status<>'rejected' OR btrim(coalesce(decision_comment,''))<>'');

CREATE FUNCTION qerp_module_internal.eam_active_calendar(_tenant uuid,_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF _id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=_id AND c.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Calendrier inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,
                       'post_labour_cost',s.post_labour_cost,'labour_expense_account_id',s.labour_expense_account_id,
                       'labour_absorption_account_id',s.labour_absorption_account_id,
                       'availability_basis',s.availability_basis,'availability_calendar_id',s.availability_calendar_id,
                       'availability_hours_per_day',s.availability_hours_per_day,
                       'baseline_approval',s.baseline_approval,'baseline_second_person',s.baseline_second_person,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'version',0))
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'expected_version']);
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
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
  END IF;
  IF _hpd<=0 OR _hpd>24 THEN RAISE EXCEPTION 'Heures d''ouverture par jour : plus de 0 et au plus 24' USING ERRCODE='QG050'; END IF;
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
      baseline_second_person=_second,version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

-- Modèle de temps propre à un équipement (null = celui de la société).
CREATE FUNCTION qerp_module_internal.eam_set_object_time_model(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _row public.eam_technical_objects%ROWTYPE; _cal uuid; _hpd numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','operating_calendar_id','operating_hours_per_day']);
  _row:=qerp_module_internal.eam_lock_object(_tenant,_data);
  _cal:=qerp_module_internal.eam_uuid(_data,'operating_calendar_id');
  IF _cal IS DISTINCT FROM _row.operating_calendar_id THEN _cal:=qerp_module_internal.eam_active_calendar(_tenant,_cal); END IF;
  _hpd:=qerp_module_internal.eam_number(_data,'operating_hours_per_day');
  IF _hpd IS NOT NULL AND (_hpd<=0 OR _hpd>24) THEN
    RAISE EXCEPTION 'Heures d''ouverture par jour : plus de 0 et au plus 24' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_technical_objects SET operating_calendar_id=_cal,operating_hours_per_day=_hpd,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND equipment_id=_row.equipment_id RETURNING * INTO _row;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_row.equipment_id,'time_model',
    jsonb_build_object('operating_calendar_id',_cal,'operating_hours_per_day',_hpd));
  RETURN jsonb_build_object('object',to_jsonb(_row)-'tenant_id');
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Temps d'ouverture et arrêts dans ce temps, jour par jour.
-- Un jour vaut : continu = 24 h ; calendrier = heures de l'exception datée, sinon heures par jour si le jour est
-- ouvré, sinon 0 ; sans calendrier = heures par jour chaque jour. Le jour en cours est borné à maintenant.
-- La panne comptée un jour est plafonnée au temps d'ouverture de ce jour (pas de panne hors ouverture).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_equipment_time(_tenant uuid,_equipment uuid,_start timestamptz,_end timestamptz,
  OUT operating_hours numeric,OUT downtime_hours numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH s AS (
    SELECT coalesce(x.availability_basis,'continuous') AS basis,x.availability_calendar_id AS cal,
      coalesce(x.availability_hours_per_day,24) AS hpd
    FROM (SELECT 1) one LEFT JOIN public.eam_settings x ON x.tenant_id=_tenant
  ), m AS (
    SELECT s.basis,coalesce(o.operating_calendar_id,s.cal) AS cal,coalesce(o.operating_hours_per_day,s.hpd) AS hpd
    FROM s LEFT JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.equipment_id=_equipment
  ), d AS (
    SELECT g::date AS day,greatest(g,_start) AS a,least(g+interval '1 day',_end) AS b
    FROM generate_series(date_trunc('day',_start),_end-interval '1 microsecond',interval '1 day') g
    WHERE _end>_start
  ), op AS (
    SELECT d.a,d.b,least(extract(epoch FROM d.b-d.a)/3600.0,
      CASE WHEN m.basis='continuous' THEN 24
           WHEN m.cal IS NULL THEN m.hpd
           ELSE coalesce((SELECT c.hours FROM public.eam_calendar_days c WHERE c.tenant_id=_tenant AND c.calendar_id=m.cal AND c.day=d.day),
             CASE WHEN EXISTS (SELECT 1 FROM public.eam_calendars k WHERE k.tenant_id=_tenant AND k.id=m.cal
               AND extract(isodow FROM d.day)::smallint=ANY(k.working_days)) THEN m.hpd ELSE 0 END) END) AS hours
    FROM d CROSS JOIN m
  ), dn AS (
    SELECT op.hours,coalesce((SELECT sum(extract(epoch FROM least(coalesce(n.breakdown_end,_end),op.b)-greatest(n.breakdown_start,op.a))/3600.0)
        FROM public.eam_notifications n
        WHERE n.tenant_id=_tenant AND n.equipment_id=_equipment AND n.breakdown AND n.status<>'rejected'
          AND n.breakdown_start<op.b AND coalesce(n.breakdown_end,_end)>op.a),0) AS down
    FROM op
  )
  SELECT round(coalesce(sum(dn.hours),0),2),round(coalesce(sum(least(greatest(dn.down,0),dn.hours)),0),2) FROM dn
$$;

-- Fiabilité : disponibilité et MTBF rapportés au temps d'ouverture du modèle choisi ; le reste est inchangé (V234).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_reliability(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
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
      WITH b AS (
        SELECT n.equipment_id,n.breakdown_start,n.breakdown_end,
          extract(epoch FROM least(coalesce(n.breakdown_end,_end),_end)-greatest(n.breakdown_start,_start))/3600.0 AS down_hours
        FROM public.eam_notifications n
        WHERE n.tenant_id=_tenant AND n.breakdown AND n.status<>'rejected' AND n.breakdown_start<_end AND coalesce(n.breakdown_end,_end)>_start
      ), agg AS (
        SELECT equipment_id,count(*) AS failures,count(breakdown_end) AS repaired,sum(greatest(down_hours,0)) AS downtime,
          avg(extract(epoch FROM breakdown_end-breakdown_start)/3600.0) FILTER (WHERE breakdown_end IS NOT NULL) AS mttr
        FROM b GROUP BY equipment_id
      ), t AS (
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
      'unqualified',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status<>'rejected'
        AND n.reported_at::date<@_p AND n.cause_id IS NULL AND n.damage_id IS NULL)));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Planning figé : en attente d'approbation quand la société l'exige ; décision par un détenteur du droit,
--    autre que l'auteur si la deuxième personne est exigée ; refus motivé.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_create_baseline(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid:=gen_random_uuid(); _from date; _to date; _n integer;
  _pending boolean:=(qerp_module_internal.eam_settings_of(_tenant)->>'baseline_approval')::boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['name','period_from','period_to']);
  _from:=qerp_module_internal.eam_date(_data,'period_from',NULL); _to:=qerp_module_internal.eam_date(_data,'period_to',NULL);
  IF _from IS NULL OR _to IS NULL OR _to<_from OR _to-_from>366 THEN
    RAISE EXCEPTION 'Période de un jour à un an requise' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_baselines(id,tenant_id,name,period_from,period_to,created_by,created_by_name,status,decided_at)
  VALUES (_id,_tenant,qerp_module_internal.eam_text(_data,'name',200,true),_from,_to,auth.uid(),qerp_module_internal.eam_actor_name(),
    CASE WHEN _pending THEN 'pending' ELSE 'approved' END,CASE WHEN _pending THEN NULL ELSE now() END);
  INSERT INTO public.eam_baseline_items(tenant_id,baseline_id,work_order_id,number,status,planned_start,planned_end,planned_hours)
  SELECT _tenant,_id,w.id,w.number,w.status,w.planned_start,w.planned_end,
    coalesce((SELECT sum(o.planned_hours) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),0)
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status NOT IN ('cancelled')
     AND w.planned_start BETWEEN _from AND _to;
  GET DIAGNOSTICS _n=ROW_COUNT;
  IF _n=0 THEN RAISE EXCEPTION 'Aucun ordre planifié sur la période : rien à figer' USING ERRCODE='QG050'; END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'baseline',_id,'create',jsonb_build_object('from',_from,'to',_to,'orders',_n,
    'status',CASE WHEN _pending THEN 'pending' ELSE 'approved' END));
  RETURN jsonb_build_object('baseline',jsonb_build_object('id',_id,'orders',_n,'status',CASE WHEN _pending THEN 'pending' ELSE 'approved' END));
END $$;

CREATE FUNCTION qerp_module_internal.eam_decide_baseline(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _b public.eam_baselines%ROWTYPE; _approve boolean; _comment text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.approve_baseline');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','approve','comment']);
  SELECT * INTO _b FROM public.eam_baselines b WHERE b.tenant_id=_tenant AND b.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Référence de planning introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _b.status<>'pending' THEN RAISE EXCEPTION 'Ce planning figé est déjà décidé' USING ERRCODE='QG050'; END IF;
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'baseline_second_person')::boolean AND _b.created_by=auth.uid() THEN
    RAISE EXCEPTION 'L''approbation du planning revient à une autre personne que son auteur' USING ERRCODE='QG050';
  END IF;
  _approve:=qerp_module_internal.eam_bool(_data,'approve',NULL);
  IF _approve IS NULL THEN RAISE EXCEPTION 'Décision requise : approuver ou refuser' USING ERRCODE='22023'; END IF;
  _comment:=qerp_module_internal.eam_text(_data,'comment',1000);
  IF NOT _approve AND btrim(coalesce(_comment,''))='' THEN RAISE EXCEPTION 'Motif du refus requis' USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_baselines SET status=CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,decided_by=auth.uid(),
    decided_by_name=qerp_module_internal.eam_actor_name(),decided_at=now(),decision_comment=_comment
   WHERE id=_b.id RETURNING * INTO _b;
  PERFORM qerp_module_internal.eam_log(_tenant,'baseline',_b.id,CASE WHEN _approve THEN 'approve' ELSE 'reject' END,
    jsonb_build_object('comment',_comment));
  RETURN jsonb_build_object('baseline',to_jsonb(_b)-'tenant_id');
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('set_object_time_model','eam_set_object_time_model',false),
 ('decide_baseline','eam_decide_baseline',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
