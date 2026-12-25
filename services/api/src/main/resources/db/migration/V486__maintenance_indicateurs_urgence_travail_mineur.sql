-- V486 — Maintenance, lot G : conduire le travail (carnet en semaines, respect du planning, part du travail planifié),
-- lancer une urgence en un geste, consigner un travail mineur sans ordre.
--
-- Urgence : avis, ordre et libération se suivent dans la même transaction, avec les mêmes règles que les gestes séparés.
-- Si la libération est refusée (séparation des tâches, contrôle bloquant, droit absent), rien n'est contourné :
-- l'ordre reste en brouillon et la réponse donne le motif.
-- Travail mineur : un avis de catégorie « compte rendu d'activité », clos aussitôt, avec ses heures. Ni pièce ni coût.

ALTER TABLE public.eam_work_orders ADD COLUMN emergency boolean NOT NULL DEFAULT false;
ALTER TABLE public.eam_notifications ADD COLUMN activity_hours numeric
  CONSTRAINT eam_notifications_activity_hours_check CHECK (activity_hours IS NULL OR (activity_hours>0 AND activity_hours<=24));

CREATE FUNCTION qerp_module_internal.eam_emergency_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _n jsonb; _order uuid; _version integer; _type public.eam_notification_types%ROWTYPE; _type_id uuid; _why text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.notify');
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','title','description','observed_at','symptom_id','type_id',
    'breakdown','breakdown_start','assigned_to','work_center_id','planned_hours']);
  -- Sans type choisi, une urgence est une panne.
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  _type_id:=qerp_module_internal.eam_uuid(_data,'type_id');
  IF _type_id IS NULL THEN
    SELECT t.id INTO _type_id FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.active AND t.category='malfunction'
     ORDER BY t.is_default DESC,t.sort_order,t.code LIMIT 1;
  END IF;
  _type:=qerp_module_internal.eam_notification_type(_tenant,_type_id);
  IF _type.category='activity' THEN
    RAISE EXCEPTION 'Type % : un compte rendu d''activité ne lance pas d''ordre',_type.code USING ERRCODE='QG050';
  END IF;
  _n:=qerp_module_internal.eam_notify(_tenant,(_data-ARRAY['assigned_to','work_center_id','planned_hours'])
    ||jsonb_build_object('type_id',_type.id,'priority','urgent'))->'notification';
  _order:=(qerp_module_internal.eam_create_order(_tenant,jsonb_build_object('notification_id',_n->>'id',
    'expected_version',(_n->>'version')::integer,'planned_start',CURRENT_DATE))->'order'->>'id')::uuid;
  UPDATE public.eam_work_orders SET emergency=true WHERE tenant_id=_tenant AND id=_order RETURNING version INTO _version;
  -- Une opération suffit à démarrer ; les autres s'ajoutent en cours de travail.
  PERFORM qerp_module_internal.eam_save_order(_tenant,jsonb_build_object('id',_order,'expected_version',_version,'operations',
    jsonb_build_array(jsonb_build_object('description',_n->>'title','planned_hours',_data->'planned_hours',
      'work_center_id',_data->'work_center_id','scheduled_on',CURRENT_DATE,'assigned_to',_data->'assigned_to'))));
  SELECT w.version INTO _version FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
  BEGIN
    PERFORM qerp_module_internal.eam_release_order(_tenant,jsonb_build_object('id',_order,'expected_version',_version));
  EXCEPTION WHEN SQLSTATE 'QG050' OR insufficient_privilege THEN
    GET STACKED DIAGNOSTICS _why=MESSAGE_TEXT;
  END;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_order,'emergency',jsonb_build_object('released',_why IS NULL,'reason',_why));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_order),'released',_why IS NULL,'release_refusal',_why);
END $function$;

CREATE FUNCTION qerp_module_internal.eam_record_minor_work(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _type uuid; _day date; _hours numeric; _done text; _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','title','work_done','work_date','hours']);
  _done:=qerp_module_internal.eam_text(_data,'work_done',1000,true);
  _day:=qerp_module_internal.eam_date(_data,'work_date',CURRENT_DATE);
  IF _day>CURRENT_DATE THEN RAISE EXCEPTION 'La date du travail ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  _hours:=qerp_module_internal.eam_number(_data,'hours',true);
  IF _hours<=0 OR _hours>24 THEN RAISE EXCEPTION 'Heures du travail : plus de 0, 24 au plus' USING ERRCODE='QG050'; END IF;
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  SELECT t.id INTO _type FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.active AND t.category='activity'
   ORDER BY t.is_default DESC,t.sort_order,t.code LIMIT 1;
  IF _type IS NULL THEN
    RAISE EXCEPTION 'Aucun type « compte rendu d''activité » actif : activez-en un dans les paramètres de Maintenance' USING ERRCODE='QG050';
  END IF;
  _id:=(qerp_module_internal.eam_notify(_tenant,jsonb_build_object('equipment_id',_data->'equipment_id','title',_data->'title',
    'type_id',_type,'priority','low','observed_at',CASE WHEN _day=CURRENT_DATE THEN now() ELSE _day+time '12:00' END))
    ->'notification'->>'id')::uuid;
  -- Le travail est déjà fait : aucune date souhaitée, avis clos avec ce qui a été fait.
  UPDATE public.eam_notifications SET status='closed',closed_at=now(),closed_by=auth.uid(),closing_note=_done,activity_hours=_hours,
    desired_start=NULL,desired_end=NULL,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'close',jsonb_build_object('closing_note',_done,'activity_hours',_hours));
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_id));
END $function$;

-- Indicateurs de travail. Un ratio sans donnée vaut NULL, jamais 0.
CREATE FUNCTION qerp_module_internal.eam_read_work_kpis(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _p daterange; _centers jsonb; _hours numeric; _capacity numeric; _no_center numeric; _no_hours integer;
  _scheduled integer; _done integer; _moved integer; _planned numeric; _total numeric; _emergency numeric; _minor numeric; _minor_n integer; _confirmed numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);

  -- Carnet : heures restantes des opérations non terminées des ordres ouverts, sur la capacité hebdomadaire moyenne
  -- des quatre semaines à venir (calendriers et équipes compris, comme la charge des postes).
  WITH op AS (
    SELECT o.work_center_id,coalesce(o.planned_hours,0) AS planned,
        greatest(coalesce(last.remaining_hours,coalesce(o.planned_hours,0)-coalesce(d.hours,0)),0) AS remaining
      FROM public.eam_work_orders w JOIN public.eam_work_order_operations o ON o.tenant_id=w.tenant_id AND o.work_order_id=w.id
      LEFT JOIN LATERAL (SELECT sum(c.hours) AS hours FROM public.eam_confirmations c
         WHERE c.tenant_id=o.tenant_id AND c.operation_id=o.id) d ON true
      LEFT JOIN LATERAL (SELECT c.remaining_hours FROM public.eam_confirmations c
         WHERE c.tenant_id=o.tenant_id AND c.operation_id=o.id AND c.reversal_of IS NULL
           AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)
         ORDER BY c.created_at DESC,c.id DESC LIMIT 1) last ON true
     WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
       AND o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,w.id))),
  wc AS (
    SELECT c.id,c.code,c.name,(SELECT coalesce(sum(qerp_module_internal.eam_capacity(c,CURRENT_DATE+g)),0)/4 FROM generate_series(0,27) g) AS weekly,
        coalesce((SELECT sum(op.remaining) FROM op WHERE op.work_center_id=c.id),0) AS remaining
      FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND (c.active OR EXISTS (SELECT 1 FROM op WHERE op.work_center_id=c.id)))
  SELECT coalesce((SELECT jsonb_agg(jsonb_build_object('id',wc.id,'code',wc.code,'name',wc.name,'hours',round(wc.remaining,2),
        'weekly_capacity',round(wc.weekly,2),'weeks',CASE WHEN wc.weekly>0 THEN round(wc.remaining/wc.weekly,1) END)
        ORDER BY CASE WHEN wc.weekly>0 THEN wc.remaining/wc.weekly WHEN wc.remaining>0 THEN 1e9 ELSE 0 END DESC,wc.code) FROM wc),'[]'),
      (SELECT coalesce(sum(op.remaining),0) FROM op),(SELECT coalesce(sum(wc.weekly),0) FROM wc),
      (SELECT coalesce(sum(op.remaining),0) FROM op WHERE op.work_center_id IS NULL),
      (SELECT count(*) FROM op WHERE op.planned=0)
    INTO _centers,_hours,_capacity,_no_center,_no_hours;

  -- Respect du planning : opérations prévues dans la période, dont la semaine est finie, terminées au plus tard
  -- le dimanche de cette semaine. Une urgence n'a pas été planifiée : elle ne compte pas.
  SELECT count(*),count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.eam_confirmations c
       WHERE c.tenant_id=o.tenant_id AND c.work_order_id=o.work_order_id AND (c.operation_id=o.id OR c.operation_id IS NULL)
         AND c.is_final AND c.reversal_of IS NULL AND c.work_date<date_trunc('week',o.scheduled_on)::date+7
         AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id)))
    INTO _scheduled,_done
    FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
   WHERE o.tenant_id=_tenant AND o.scheduled_on<@_p AND w.status<>'cancelled' AND NOT w.emergency
     AND date_trunc('week',o.scheduled_on)::date+7<=CURRENT_DATE;
  -- Un report change le jour prévu : le nombre d'ordres reportés se lit donc à côté du taux.
  SELECT count(DISTINCT r.work_order_id) INTO _moved FROM public.eam_order_reschedules r
   WHERE r.tenant_id=_tenant AND r.old_start<@_p AND r.new_start>r.old_start;

  -- Part du travail planifié : heures passées sur une opération prévue avec une durée avant la libération, hors urgence.
  SELECT coalesce(sum(c.hours) FILTER (WHERE NOT w.emergency AND CASE WHEN c.operation_id IS NOT NULL
            THEN o.planned_hours>0 AND NOT o.added_after_release
            ELSE EXISTS (SELECT 1 FROM public.eam_work_order_operations x WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id
              AND x.planned_hours>0 AND NOT x.added_after_release) END),0),
      coalesce(sum(c.hours),0),coalesce(sum(c.hours) FILTER (WHERE w.emergency),0)
    INTO _planned,_confirmed,_emergency
    FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
    LEFT JOIN public.eam_work_order_operations o ON o.tenant_id=c.tenant_id AND o.id=c.operation_id
   WHERE c.tenant_id=_tenant AND c.work_date<@_p;
  SELECT coalesce(sum(n.activity_hours),0),count(*) INTO _minor,_minor_n FROM public.eam_notifications n
   WHERE n.tenant_id=_tenant AND n.activity_hours IS NOT NULL AND n.observed_at::date<@_p;
  _total:=_confirmed+_minor;

  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,
    'backlog_hours',round(_hours,2),'weekly_capacity',round(_capacity,2),
    'backlog_weeks',CASE WHEN _capacity>0 THEN round(_hours/_capacity,1) END,
    'backlog_without_center',round(_no_center,2),'operations_without_hours',_no_hours,'work_centers',_centers,
    'schedule_compliance_pct',CASE WHEN _scheduled>0 THEN round(100.0*_done/_scheduled,1) END,
    'scheduled_operations',_scheduled,'scheduled_done',_done,'postponed_orders',_moved,
    'planned_work_pct',CASE WHEN _total>0 THEN round(100*_planned/_total,1) END,
    'planned_hours',_planned,'total_hours',_total,'emergency_hours',_emergency,'minor_hours',_minor,'minor_works',_minor_n);
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('emergency_order','eam_emergency_order',false),('record_minor_work','eam_record_minor_work',false),('read_work_kpis','eam_read_work_kpis',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
