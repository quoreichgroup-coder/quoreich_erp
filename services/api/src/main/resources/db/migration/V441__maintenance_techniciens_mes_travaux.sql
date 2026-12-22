-- Maintenance après MVP, lot E2 (22/12/2026) : opérations affectées à un technicien, « Mes travaux », heures par technicien.
-- Modèle SAP « Perform Maintenance Jobs » : le technicien voit les opérations qui lui sont affectées et y saisit son temps.
-- Règles :
--  * une opération s'affecte à un utilisateur de la société qui a le droit d'exécuter (droit de planifier requis) ;
--    l'affectation reste modifiable tant que l'ordre n'est ni clôturé ni annulé ;
--  * chaque temps saisi garde la personne qui a travaillé (l'appelant par défaut, ou un autre membre choisi) ; le nom libre
--    reste pour l'historique ; une contre-passation reprend la même personne ;
--  * réglage société « seul l'affecté saisit son temps », désactivé par défaut ;
--  * les temps saisis avant cette version ne sont pas rattachés après coup : ils restent sous leur nom libre ;
--  * « Mes travaux » ne montre ni taux ni coût ; le rapport d'heures demande le droit des rapports.
-- Aucune donnée existante n'est modifiée : trois colonnes nulles, une colonne de réglage à faux.

ALTER TABLE public.eam_work_order_operations ADD COLUMN assigned_to uuid, ADD COLUMN assigned_at timestamptz, ADD COLUMN assigned_by uuid;
ALTER TABLE public.eam_confirmations ADD COLUMN technician_id uuid;
ALTER TABLE public.eam_settings ADD COLUMN assignee_only_confirms boolean NOT NULL DEFAULT false;
CREATE INDEX eam_work_order_operations_assigned_idx ON public.eam_work_order_operations(tenant_id,assigned_to) WHERE assigned_to IS NOT NULL;
CREATE INDEX eam_confirmations_technician_idx ON public.eam_confirmations(tenant_id,technician_id,work_date);

-- Membre de la société qui détient au moins un des droits (has_permission lit les rôles dans la société du profil).
CREATE FUNCTION qerp_module_internal.eam_member_with(_tenant uuid,_user uuid,_codes text[]) RETURNS boolean
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $$
  SELECT _user IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=_user AND p.tenant_id=_tenant)
     AND EXISTS (SELECT 1 FROM unnest(_codes) c WHERE public.has_permission(_user,c) IS TRUE)
$$;

CREATE FUNCTION qerp_module_internal.eam_person_name(_user uuid) RETURNS text
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $$
  SELECT coalesce((SELECT nullif(btrim(p.full_name),'') FROM public.profiles p WHERE p.id=_user),_user::text)
$$;

-- Corps actuels repris tels quels, seules les lignes E2 changent.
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
                       'labour_posting_timing',s.labour_posting_timing,'assignee_only_confirms',s.assignee_only_confirms,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,
                    'labour_posting_timing','confirmation','assignee_only_confirms',false,'version',0))
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean; _timing text; _assignee boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','assignee_only_confirms','expected_version']);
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
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,assignee_only_confirms,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,_assignee,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date; _count integer; _rate numeric; _conf uuid;
  _final boolean; _seq integer; _tech uuid; _assigned uuid; _only boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id','work_date','hours','technician_name','technician_id','final','notes']);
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
  _hours:=qerp_module_internal.eam_number(_data,'hours',true);
  _final:=qerp_module_internal.eam_bool(_data,'final',false);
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
  -- E2 : la personne qui a travaillé (l'appelant par défaut) doit pouvoir exécuter dans la société.
  _tech:=coalesce(qerp_module_internal.eam_uuid(_data,'technician_id'),auth.uid());
  IF NOT qerp_module_internal.eam_member_with(_tenant,_tech,ARRAY['maintenance.execute']) THEN
    RAISE EXCEPTION 'Technicien inconnu dans la société ou sans le droit d''exécuter la maintenance' USING ERRCODE='QG050';
  END IF;
  -- Réglage « seul l'affecté saisit son temps » : sur une opération affectée, le temps va à l'affecté ; un autre ne le saisit
  -- pour lui qu'avec le droit de planifier. Une opération non affectée reste ouverte à tous.
  SELECT o.assigned_to INTO _assigned FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op;
  _only:=(qerp_module_internal.eam_settings_of(_tenant)->>'assignee_only_confirms')::boolean;
  IF _only AND _assigned IS NOT NULL AND _tech<>_assigned THEN
    RAISE EXCEPTION 'Ordre % : l''opération % est affectée à %, seul son temps s''y saisit (réglage de la société)',
      _w.number,_seq,qerp_module_internal.eam_person_name(_assigned) USING ERRCODE='QG050';
  END IF;
  IF _only AND _assigned IS NOT NULL AND auth.uid()<>_assigned AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    RAISE EXCEPTION 'Ordre % : saisir le temps de % demande le droit de planifier la maintenance (réglage de la société)',
      _w.number,qerp_module_internal.eam_person_name(_assigned) USING ERRCODE='42501';
  END IF;
  _date:=qerp_module_internal.eam_date(_data,'work_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- D-A : taux du poste figé à la saisie.
  SELECT c.hourly_rate INTO _rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id WHERE o.tenant_id=_tenant AND o.id=_op;
  _conf:=gen_random_uuid();
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name,hourly_rate,technician_id)
  VALUES (_conf,_tenant,_w.id,_op,_date,_hours,_final,
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_person_name(_tech)),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name(),_rate,_tech);
  PERFORM qerp_module_internal.eam_post_confirmation_labour(_tenant,_w,_conf);
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',_final,'work_date',_date,'operation_id',_op,'technician_id',_tech));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_reverse_confirmation(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _c public.eam_confirmations%ROWTYPE; _reason text; _new uuid:=gen_random_uuid();
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','confirmation_id','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  SELECT * INTO _c FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id
     AND c.id=qerp_module_internal.eam_uuid(_data,'confirmation_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Confirmation étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  IF _c.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=_c.id) THEN
    RAISE EXCEPTION 'Confirmation déjà contre-passée ou elle-même une contre-passation' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,reversal_of,
    created_by,created_by_name,hourly_rate,technician_id)
  VALUES (_new,_tenant,_w.id,_c.operation_id,_c.work_date,-_c.hours,false,_c.technician_name,'Contre-passation : '||_reason,_c.id,
    auth.uid(),qerp_module_internal.eam_actor_name(),_c.hourly_rate,_c.technician_id);
  PERFORM qerp_module_internal.eam_reverse_confirmation_labour(_tenant,_w,_c,_new);
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'reverse_confirmation',jsonb_build_object('confirmation_id',_c.id,'reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE FUNCTION qerp_module_internal.eam_assign_operation(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _op public.eam_work_order_operations%ROWTYPE; _user uuid;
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
  IF _user IS DISTINCT FROM _op.assigned_to THEN
    UPDATE public.eam_work_order_operations SET assigned_to=_user,
      assigned_at=CASE WHEN _user IS NULL THEN NULL ELSE now() END,assigned_by=CASE WHEN _user IS NULL THEN NULL ELSE auth.uid() END
     WHERE tenant_id=_tenant AND id=_op.id;
    UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
    PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'assign_operation',
      jsonb_build_object('operation_id',_op.id,'seq',_op.seq,'from',_op.assigned_to,'to',_user));
  END IF;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

-- Personnes à qui affecter une opération ou pour qui saisir un temps : membres qui ont le droit d'exécuter.
CREATE FUNCTION qerp_module_internal.eam_read_technicians(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan','maintenance.execute','maintenance.reports']) THEN
    RAISE EXCEPTION 'Droit requis : planifier, exécuter ou consulter les rapports de maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('technicians',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,
      'name',coalesce(nullif(btrim(p.full_name),''),p.id::text)) ORDER BY lower(coalesce(nullif(btrim(p.full_name),''),p.id::text)),p.id)
    FROM public.profiles p WHERE p.tenant_id=_tenant AND public.has_permission(p.id,'maintenance.execute') IS TRUE),'[]'::jsonb));
END $function$;

-- « Mes travaux » : opérations non terminées affectées à l'appelant, ordres libérés ou en cours. Ni taux ni coût.
CREATE FUNCTION qerp_module_internal.eam_read_my_work(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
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
      'my_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c
         WHERE c.tenant_id=_tenant AND c.operation_id=o.id AND c.technician_id=auth.uid()),
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.operation_id=o.id)) AS item
    FROM public.eam_work_order_operations o
    JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    LEFT JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
   WHERE o.tenant_id=_tenant AND o.assigned_to=auth.uid() AND w.status IN ('released','in_progress')
     AND o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,w.id))) x),'[]'::jsonb));
END $function$;

-- Heures par technicien et par mois, au jour des travaux (mêmes temps que les heures préventives et correctives des
-- indicateurs). Les temps saisis avant E2 restent sous leur nom libre, signalés « non rattachés ».
CREATE FUNCTION qerp_module_internal.eam_read_technician_hours(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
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
      SELECT c.technician_id,CASE WHEN c.technician_id IS NULL THEN coalesce(nullif(btrim(c.technician_name),''),'?') END AS free_name,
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
          'attributed',t.technician_id IS NOT NULL,'hours',t.hours,'total',t.total)
          ORDER BY t.total DESC,coalesce(qerp_module_internal.eam_person_name(t.technician_id),t.free_name)) FROM t),'[]'::jsonb)));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('assign_operation','eam_assign_operation',false),
  ('read_technicians','eam_read_technicians',true),
  ('read_my_work','eam_read_my_work',true),
  ('read_technician_hours','eam_read_technician_hours',true);

-- Comme V436, V437 et V440 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
