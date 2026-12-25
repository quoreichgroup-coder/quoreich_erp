-- V468 — Maintenance, gestion des travaux, lot WM-3 : le technicien.
--
-- Référence : audit du 25/12/2026 (écarts E4 à E8). Modèle SAP : la confirmation porte le début, la fin et le travail
-- restant ; la clôture technique suit la dernière confirmation finale et vérifie ce qui reste ouvert.
--
--   1. Démarrer une opération : l'heure de début est gardée, l'ordre passe « en cours ».
--   2. Confirmation : heures de début et de fin (la durée s'en déduit), travail restant.
--   3. Contrôles avant la clôture technique, par société, dans le même réglage que la libération (V467) :
--      pièces prévues non sorties, achats encore attendus, dommage et cause d'une panne. Aucun par défaut.
--   4. « Mes travaux » : ce qu'il faut au technicien sur la carte (début, contrôles et pièces en attente, avis, panne).

ALTER TABLE public.eam_work_order_operations
  ADD COLUMN started_at timestamptz,
  ADD COLUMN started_by uuid;
ALTER TABLE public.eam_confirmations
  ADD COLUMN started_at timestamptz,
  ADD COLUMN ended_at timestamptz,
  ADD COLUMN remaining_hours numeric(8,2) CHECK (remaining_hours IS NULL OR remaining_hours>=0),
  ADD CONSTRAINT eam_confirmations_span CHECK (started_at IS NULL OR ended_at IS NULL OR ended_at>=started_at);

ALTER TABLE public.eam_release_checks DROP CONSTRAINT eam_release_checks_check_code_check;
ALTER TABLE public.eam_release_checks ADD CONSTRAINT eam_release_checks_check_code_check
  CHECK (check_code IN ('dates','work_center','scheduled_day','assignee','parts','close_parts','close_purchases','close_failure'));

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Démarrer une opération.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_start_operation(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
     AND _o.assigned_to<>auth.uid() AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    RAISE EXCEPTION 'Ordre % : l''opération % est affectée à % (réglage de la société)',
      _w.number,_o.seq,qerp_module_internal.eam_person_name(_o.assigned_to) USING ERRCODE='42501';
  END IF;
  UPDATE public.eam_work_order_operations SET started_at=now(),started_by=auth.uid() WHERE tenant_id=_tenant AND id=_o.id;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'start_operation',jsonb_build_object('operation_id',_o.id,'seq',_o.seq));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Confirmation : début, fin, travail restant.
-- ───────────────────────────────────────────────────────────────────────────────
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
  _date:=qerp_module_internal.eam_date(_data,'work_date',coalesce(_from::date,_to::date,CURRENT_DATE));
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- D-A : taux du poste figé à la saisie.
  SELECT c.hourly_rate INTO _rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id WHERE o.tenant_id=_tenant AND o.id=_op;
  _conf:=gen_random_uuid();
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name,hourly_rate,technician_id,started_at,ended_at,remaining_hours)
  VALUES (_conf,_tenant,_w.id,_op,_date,_hours,_final,
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_person_name(_tech)),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name(),_rate,_tech,_from,_to,_left);
  PERFORM qerp_module_internal.eam_post_confirmation_labour(_tenant,_w,_conf);
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',_final,'work_date',_date,'operation_id',_op,'technician_id',_tech));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Contrôles avant la clôture technique.
-- ───────────────────────────────────────────────────────────────────────────────
-- Cause et dommage : ceux que la clôture s'apprête à enregistrer, sinon ceux déjà portés par l'ordre et l'avis.
CREATE FUNCTION qerp_module_internal.eam_close_findings(_tenant uuid,_order uuid,_cause uuid,_damage uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _n public.eam_notifications%ROWTYPE; _c record; _out jsonb:='[]'; _msg text; _list text;
BEGIN
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
  IF NOT FOUND THEN RETURN _out; END IF;
  IF _w.notification_id IS NOT NULL THEN
    SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_w.notification_id;
  END IF;
  FOR _c IN SELECT c.check_code,c.mode FROM public.eam_release_checks c WHERE c.tenant_id=_tenant AND c.check_code LIKE 'close\_%'
            ORDER BY array_position(ARRAY['close_parts','close_purchases','close_failure'],c.check_code) LOOP
    _msg:=NULL;
    IF _c.check_code='close_parts' THEN
      SELECT string_agg(a->>'item_code',', ' ORDER BY a->>'item_code') INTO _list
        FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE (a->>'to_issue')::numeric>0;
      IF _list IS NOT NULL THEN _msg:='Pièces prévues non sorties ('||_list||')'; END IF;
    ELSIF _c.check_code='close_purchases' THEN
      SELECT string_agg(a->>'item_code',', ' ORDER BY a->>'item_code') INTO _list
        FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE (a->>'requested')::numeric>0;
      IF _list IS NOT NULL THEN _msg:='Achats encore attendus ('||_list||')'; END IF;
    ELSIF _c.check_code='close_failure' THEN
      IF _n.id IS NOT NULL AND _n.breakdown AND (coalesce(_damage,_n.damage_id) IS NULL OR coalesce(_cause,_w.cause_id,_n.cause_id) IS NULL) THEN
        _msg:='Panne : dommage et cause à renseigner';
      END IF;
    END IF;
    IF _msg IS NOT NULL THEN
      _out:=_out||jsonb_build_object('check',_c.check_code,'mode',_c.mode,'message',_msg);
    END IF;
  END LOOP;
  RETURN _out;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_close_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _notes text; _cause uuid; _condition text; _open integer[];
  _n public.eam_notifications%ROWTYPE; _end timestamptz; _closes boolean; _damage uuid; _findings jsonb; _blocked text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','closing_notes','cause_id','damage_id','equipment_condition','breakdown_end']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data-'breakdown_end',ARRAY['in_progress']);
  -- Clôture technique seulement : toutes les opérations terminées, l'ordre étant verrouillé.
  PERFORM 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.is_final AND c.reversal_of IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % : confirmation finale requise avant la clôture technique',_w.number USING ERRCODE='QG050'; END IF;
  _open:=qerp_module_internal.eam_unfinished_operations(_tenant,_w.id);
  IF cardinality(_open)>0 THEN
    RAISE EXCEPTION 'Ordre % : terminez chaque opération avant la clôture technique ; opérations restantes : %',
      _w.number,array_to_string(_open,', ') USING ERRCODE='QG050';
  END IF;
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'checks_required_for_final')::boolean
     AND qerp_module_internal.eam_missing_checks(_tenant,_w.id,NULL)>0 THEN
    RAISE EXCEPTION 'Ordre % : des contrôles de la checklist sont sans réponse',_w.number USING ERRCODE='QG050';
  END IF;
  _notes:=qerp_module_internal.eam_text(_data,'closing_notes',4000,true);
  _cause:=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE _w.cause_id END;
  _condition:=qerp_module_internal.eam_choice(_data,'equipment_condition',ARRAY['serviceable','degraded','unserviceable'],NULL);
  IF _w.notification_id IS NOT NULL THEN
    SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_w.notification_id FOR UPDATE;
  END IF;
  -- V468 : le dommage se donne à la clôture d'un ordre né d'un avis ; contrôles de clôture choisis par la société.
  IF _data ? 'damage_id' THEN
    _damage:=qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'damage_id'),'damage');
    IF _damage IS NOT NULL AND _n.id IS NULL THEN
      RAISE EXCEPTION 'Ordre % : sans avis, le dommage est sans objet',_w.number USING ERRCODE='QG050';
    END IF;
  END IF;
  _findings:=qerp_module_internal.eam_close_findings(_tenant,_w.id,_cause,_damage);
  SELECT string_agg(f->>'message',' ; ') INTO _blocked FROM jsonb_array_elements(_findings) f WHERE f->>'mode'='block';
  IF _blocked IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % : clôture technique bloquée. %',_w.number,_blocked USING ERRCODE='QG050';
  END IF;
  IF _data->>'breakdown_end' IS NOT NULL THEN
    IF _n.id IS NULL OR NOT _n.breakdown THEN
      RAISE EXCEPTION 'Ordre % : aucune panne déclarée, la fin de panne est sans objet',_w.number USING ERRCODE='QG050';
    END IF;
    IF _n.breakdown_end IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : la fin de la panne est déjà enregistrée',_w.number USING ERRCODE='QG050';
    END IF;
    _end:=qerp_module_internal.eam_moment(_data,'breakdown_end'); -- refuse une date future (QG050)
    IF _end<_n.breakdown_start THEN RAISE EXCEPTION 'Fin de panne antérieure à son début' USING ERRCODE='QG050'; END IF;
    IF EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_n.equipment_id AND o.id<>_n.id
        AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
          && tstzrange(_n.breakdown_start,_end)) THEN
      RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
    END IF;
  END IF;
  UPDATE public.eam_work_orders SET status='technically_closed',closed_by=auth.uid(),closed_at=now(),closing_notes=_notes,cause_id=_cause,
    equipment_condition=_condition,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'close_technical',
    jsonb_build_object('equipment_condition',_condition,'cause_id',_cause)
    ||CASE WHEN jsonb_array_length(_findings)=0 THEN '{}'::jsonb
        ELSE jsonb_build_object('warnings',(SELECT jsonb_agg(f->>'check') FROM jsonb_array_elements(_findings) f)) END);
  IF _damage IS NOT NULL THEN
    UPDATE public.eam_notifications SET damage_id=_damage,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  END IF;
  IF _n.id IS NOT NULL THEN
    SELECT coalesce((SELECT t.closes_with_order FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_n.type_id),false)
      INTO _closes;
    _closes:=_closes AND _n.status='converted' AND NOT (_n.breakdown AND coalesce(_end,_n.breakdown_end) IS NULL);
    IF _end IS NOT NULL OR _closes THEN
      UPDATE public.eam_notifications SET breakdown_end=coalesce(_end,breakdown_end),
        status=CASE WHEN _closes THEN 'closed' ELSE status END,
        closed_at=CASE WHEN _closes THEN now() ELSE closed_at END,closed_by=CASE WHEN _closes THEN auth.uid() ELSE closed_by END,
        version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
      IF _closes THEN
        PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'close',jsonb_build_object('work_order',_w.number));
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_release_checks(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN jsonb_build_object(
    'checks',coalesce((SELECT jsonb_agg(jsonb_build_object('check',c.check_code,'mode',c.mode,'version',c.version) ORDER BY c.check_code)
                         FROM public.eam_release_checks c WHERE c.tenant_id=_tenant),'[]'),
    'findings',CASE WHEN _id IS NULL THEN '[]'::jsonb ELSE qerp_module_internal.eam_release_findings(_tenant,_id) END,
    'close_findings',CASE WHEN _id IS NULL THEN '[]'::jsonb ELSE qerp_module_internal.eam_close_findings(_tenant,_id,NULL,NULL) END);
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
  _code:=qerp_module_internal.eam_choice(_data,'check',ARRAY['dates','work_center','scheduled_day','assignee','parts','close_parts','close_purchases','close_failure'],NULL);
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

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. « Mes travaux ».
-- ───────────────────────────────────────────────────────────────────────────────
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
      'pending_checks',qerp_module_internal.eam_missing_checks(_tenant,w.id,o.id),
      'parts_to_issue',(SELECT count(*) FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.work_order_id=w.id
         AND m.planned_quantity-m.issued_quantity+m.returned_quantity>0),
      'open_operations',cardinality(qerp_module_internal.eam_unfinished_operations(_tenant,w.id)),'scheduled_on',coalesce(o.scheduled_on,w.planned_start::date),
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
  ('start_operation','eam_start_operation',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
