-- Maintenance : clôture par opération (mandat EAM-REMEDIATION-001, constat R04, exigences FC-04-P0-06/07).
-- Jusqu'ici une seule confirmation finale suffisait pour clôturer un ordre de plusieurs opérations, et un préventif
-- pouvait être soldé avant la fin des travaux. Désormais chaque opération de l'ordre doit porter une confirmation
-- finale encore valable (non contre-passée). Une opération ajoutée après libération compte comme les autres.
-- Les ordres déjà clôturés ne changent pas : le contrôle ne s'applique qu'au moment de clôturer.

-- Terminer une opération sans temps supplémentaire (tout est déjà saisi, ou travaux devenus inutiles) : 0 heure est
-- admis sur une confirmation finale, avec une note. Sans cela il faudrait inventer du temps pour pouvoir clôturer.
ALTER TABLE public.eam_confirmations DROP CONSTRAINT eam_confirmations_hours_check;
ALTER TABLE public.eam_confirmations DROP CONSTRAINT eam_confirmations_check;
ALTER TABLE public.eam_confirmations ADD CONSTRAINT eam_confirmations_hours_check CHECK (abs(hours)<=24);
ALTER TABLE public.eam_confirmations ADD CONSTRAINT eam_confirmations_check CHECK (
  (reversal_of IS NULL AND (hours>0 OR (hours=0 AND is_final AND btrim(coalesce(notes,''))<>'')))
  OR (reversal_of IS NOT NULL AND hours<=0 AND NOT is_final));

-- Numéros des opérations sans confirmation finale valable. Une finale historique sans opération (avant V400) vise
-- l'ordre entier.
CREATE FUNCTION qerp_module_internal.eam_unfinished_operations(_tenant uuid,_order uuid) RETURNS integer[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(array_agg(o.seq ORDER BY o.seq),'{}') FROM public.eam_work_order_operations o
   WHERE o.tenant_id=_tenant AND o.work_order_id=_order
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_order
       AND c.is_final AND c.reversal_of IS NULL AND (c.operation_id=o.id OR c.operation_id IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id))
$$;

-- Contrôles sans réponse : ceux de l'opération donnée, ou de tout l'ordre.
CREATE FUNCTION qerp_module_internal.eam_missing_checks(_tenant uuid,_order uuid,_operation uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT count(*)::integer FROM public.eam_work_order_checks k
    JOIN public.eam_work_order_operations o ON o.tenant_id=k.tenant_id AND o.id=k.operation_id
   WHERE k.tenant_id=_tenant AND o.work_order_id=_order AND k.result IS NULL AND (_operation IS NULL OR o.id=_operation)
$$;

-- La finale d'une opération n'exige plus que ses propres contrôles ; la clôture vérifie ceux de tout l'ordre.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_final_requires_checks() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _missing integer;
BEGIN
  IF NEW.is_final AND NEW.reversal_of IS NULL AND (qerp_module_internal.eam_settings_of(NEW.tenant_id)->>'checks_required_for_final')::boolean THEN
    _missing:=qerp_module_internal.eam_missing_checks(NEW.tenant_id,NEW.work_order_id,NEW.operation_id);
    IF _missing>0 THEN RAISE EXCEPTION 'Confirmation finale : % contrôle(s) de la checklist sans réponse',_missing USING ERRCODE='QG050'; END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date; _count integer; _rate numeric; _conf uuid;
  _final boolean; _seq integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id','work_date','hours','technician_name','final','notes']);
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
  _date:=qerp_module_internal.eam_date(_data,'work_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- D-A : taux du poste figé à la saisie.
  SELECT c.hourly_rate INTO _rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id WHERE o.tenant_id=_tenant AND o.id=_op;
  _conf:=gen_random_uuid();
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name,hourly_rate)
  VALUES (_conf,_tenant,_w.id,_op,_date,_hours,_final,
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_actor_name()),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name(),_rate);
  PERFORM qerp_module_internal.eam_post_confirmation_labour(_tenant,_w,_conf);
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',_final,'work_date',_date,'operation_id',_op));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_close_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _notes text; _cause uuid; _condition text; _open integer[];
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','closing_notes','cause_id','equipment_condition']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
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
  UPDATE public.eam_work_orders SET status='technically_closed',closed_by=auth.uid(),closed_at=now(),closing_notes=_notes,cause_id=_cause,
    equipment_condition=_condition,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'close_technical',
    jsonb_build_object('equipment_condition',_condition,'cause_id',_cause));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
