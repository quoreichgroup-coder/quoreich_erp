-- Maintenance : décision D-A du propriétaire (20/12/2026, audit M-09). La main-d'œuvre se comptabilise au mois des
-- travaux : chaque confirmation passe une OD (charge / transfert, section de l'ordre) datée de la date des travaux, au
-- taux du poste figé sur la confirmation ; une contre-passation passe l'écriture inverse, à la même date. Paramètre
-- société labour_posting_timing : 'confirmation' (défaut) ou 'financial_close' (comportement V269). La clôture
-- financière ne comptabilise plus que les temps restés sans écriture (historique, réglage « à la clôture », taux
-- manquant à la saisie) ; un temps n'est jamais comptabilisé deux fois. Une période close refuse la saisie (QG003).

ALTER TABLE public.eam_settings ADD COLUMN labour_posting_timing text NOT NULL DEFAULT 'confirmation'
  CHECK (labour_posting_timing IN ('confirmation','financial_close'));
ALTER TABLE public.eam_confirmations ADD COLUMN hourly_rate numeric(18,4),
  ADD COLUMN labour_entry_id uuid REFERENCES public.journal_entries(id);

-- Taux figé des temps existants : taux actuel du poste (même valeur que le calcul des coûts jusqu'ici).
UPDATE public.eam_confirmations c SET hourly_rate=w.hourly_rate
  FROM public.eam_work_order_operations o JOIN public.eam_work_centers w ON w.tenant_id=o.tenant_id AND w.id=o.work_center_id
 WHERE o.tenant_id=c.tenant_id AND o.id=c.operation_id AND c.hourly_rate IS NULL;
-- Temps déjà comptabilisés à une clôture financière (V269) : rattachés à leur écriture.
UPDATE public.eam_confirmations c SET labour_entry_id=w.labour_entry_id
  FROM public.eam_work_orders w WHERE w.tenant_id=c.tenant_id AND w.id=c.work_order_id AND w.labour_entry_id IS NOT NULL;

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
                       'baseline_approval',s.baseline_approval,'baseline_second_person',s.baseline_second_person,
                       'parts_consumption_account_id',s.parts_consumption_account_id,
                       'over_issue_tolerance_pct',s.over_issue_tolerance_pct,'auto_scheduling',s.auto_scheduling,
                       'request_retention_days',s.request_retention_days,
                       'availability_includes_failure_free',s.availability_includes_failure_free,
                       'analytics_required_before_issue',s.analytics_required_before_issue,
                       'labour_posting_timing',s.labour_posting_timing,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,
                    'labour_posting_timing','confirmation','version',0))
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean; _timing text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','expected_version']);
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
      request_retention_days=_retention,availability_includes_failure_free=_free,analytics_required_before_issue=_analytics,labour_posting_timing=_timing,
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_costs(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH ops AS (
    SELECT o.id,o.planned_hours,o.added_after_release,c.hourly_rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
    WHERE o.tenant_id=_tenant AND o.work_order_id=_order
  ), common_rate AS (
    SELECT CASE WHEN count(*)>0 AND count(*)=count(hourly_rate) AND count(DISTINCT hourly_rate)=1 THEN max(hourly_rate) END AS rate FROM ops
  ), conf AS (
    SELECT c.hours,coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (SELECT rate FROM common_rate) ELSE o.hourly_rate END) AS hourly_rate
    FROM public.eam_confirmations c LEFT JOIN ops o ON o.id=c.operation_id
    WHERE c.tenant_id=_tenant AND c.work_order_id=_order
  ), req AS (
    SELECT x.*,l.quantity AS req_qty,l.estimated_unit_cost,r.status AS req_status,
      (SELECT jsonb_build_object('qty',pl.quantity,'unit_cost',pl.unit_cost,'status',po.status,'po_line_id',pl.id)
         FROM public.po_lines pl JOIN public.purchase_orders po ON po.id=pl.po_id
        WHERE pl.requisition_line_id=x.requisition_line_id AND po.status NOT IN ('cancelled','rejected') LIMIT 1) AS po
    FROM public.eam_order_requisitions x JOIN public.requisition_lines l ON l.id=x.requisition_line_id
    JOIN public.purchase_requisitions r ON r.id=x.requisition_id
    WHERE x.tenant_id=_tenant AND x.work_order_id=_order
  ), svc_actual AS (
    SELECT coalesce(sum(il.net_amount),0) AS amount FROM req
    JOIN public.ap_invoice_lines il ON il.po_line_id=(req.po->>'po_line_id')::uuid
    JOIN public.ap_invoices ai ON ai.id=il.invoice_id
    WHERE req.service_id IS NOT NULL AND ai.approval_status='approved'
  ), committed AS (
    SELECT coalesce(sum(CASE
      WHEN req.po IS NULL AND req.req_status IN ('draft','submitted','pending_approval','approved') THEN req.quantity*coalesce(req.estimated_unit_cost,0)
      WHEN req.po IS NOT NULL AND req.po->>'status' IN ('draft','submitted','pending_approval','approved','ordered','partially_received')
        THEN req.quantity*coalesce((req.po->>'unit_cost')::numeric,0)
      WHEN req.po IS NOT NULL AND req.service_id IS NOT NULL AND req.po->>'status' IN ('received','closed') THEN greatest(req.quantity*coalesce((req.po->>'unit_cost')::numeric,0)
        -(SELECT coalesce(sum(il.net_amount),0) FROM public.ap_invoice_lines il JOIN public.ap_invoices ai ON ai.id=il.invoice_id
           WHERE il.po_line_id=(req.po->>'po_line_id')::uuid AND ai.approval_status='approved'),0)
      ELSE 0 END),0) AS amount FROM req
  )
  SELECT jsonb_build_object(
    'planned',jsonb_build_object(
      'labour',(SELECT coalesce(sum(planned_hours*hourly_rate),0) FROM ops WHERE NOT added_after_release),
      'labour_complete',NOT EXISTS (SELECT 1 FROM ops WHERE hourly_rate IS NULL AND planned_hours>0 AND NOT added_after_release),
      'parts',(SELECT coalesce(sum((m.planned_quantity-m.added_quantity)*coalesce(i.average_cost,0)),0) FROM public.eam_work_order_materials m
        JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id WHERE m.tenant_id=_tenant AND m.work_order_id=_order),
      'services',(SELECT coalesce(sum(s.quantity*s.estimated_unit_cost),0) FROM public.eam_work_order_services s
        WHERE s.tenant_id=_tenant AND s.work_order_id=_order)),
    'committed',(SELECT amount FROM committed),
    'actual',jsonb_build_object(
      'labour',(SELECT coalesce(sum(hours*hourly_rate),0) FROM conf),
      'labour_hours',(SELECT coalesce(sum(hours),0) FROM conf),
      'labour_complete',NOT EXISTS (SELECT 1 FROM conf WHERE hourly_rate IS NULL AND hours<>0),
      'parts',(SELECT coalesce(sum(m.issued_value-m.returned_value),0) FROM public.eam_work_order_materials m
        WHERE m.tenant_id=_tenant AND m.work_order_id=_order),
      'services',(SELECT amount FROM svc_actual)))
$$;

-- Temps sans écriture d'un ordre, avec le taux retenu (figé, sinon poste de l'opération, sinon taux commun de l'ordre).
CREATE FUNCTION qerp_module_internal.eam_unposted_labour(_tenant uuid,_order uuid) RETURNS TABLE(hours numeric,rate numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH ops AS (
    SELECT o.id,c.hourly_rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
    WHERE o.tenant_id=_tenant AND o.work_order_id=_order
  ), common_rate AS (
    SELECT CASE WHEN count(*)>0 AND count(*)=count(hourly_rate) AND count(DISTINCT hourly_rate)=1 THEN max(hourly_rate) END AS rate FROM ops
  )
  SELECT c.hours,coalesce(c.hourly_rate,CASE WHEN c.operation_id IS NULL THEN (SELECT rate FROM common_rate) ELSE o.hourly_rate END)
    FROM public.eam_confirmations c LEFT JOIN ops o ON o.id=c.operation_id
   WHERE c.tenant_id=_tenant AND c.work_order_id=_order AND c.labour_entry_id IS NULL
$$;

-- Écriture d'une confirmation (réglage « à la saisie », comptabilisation active, taux connu).
CREATE FUNCTION qerp_module_internal.eam_post_confirmation_labour(_tenant uuid,_w public.eam_work_orders,_conf uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _s jsonb:=qerp_module_internal.eam_settings_of(_tenant); _c public.eam_confirmations%ROWTYPE; _amount numeric; _entry uuid;
BEGIN
  IF NOT (_s->>'post_labour_cost')::boolean OR _s->>'labour_posting_timing'<>'confirmation' THEN RETURN; END IF;
  SELECT * INTO _c FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.id=_conf;
  IF _c.hourly_rate IS NULL THEN RETURN; END IF; -- reste pour la clôture financière, qui le refusera faute de taux
  _amount:=round(_c.hours*_c.hourly_rate,2);
  IF _amount<=0 THEN RETURN; END IF;
  _entry:=public.post_two_line_entry_as(_tenant,_c.work_date,'maintenance_labour',
    left('Main-d''œuvre maintenance '||_w.number||' '||_c.technician_name,200),
    (_s->>'labour_expense_account_id')::uuid,(_s->>'labour_absorption_account_id')::uuid,_amount,auth.uid(),
    CASE WHEN _w.analytic_value_id IS NULL THEN NULL ELSE ARRAY[_w.analytic_value_id] END);
  UPDATE public.eam_confirmations SET labour_entry_id=_entry WHERE tenant_id=_tenant AND id=_conf;
END $$;

-- Contre-passation : l'écriture d'origine est inversée (mêmes comptes, sens opposé, même date) ; sans écriture
-- d'origine, rien n'est passé et la clôture financière solde les deux temps ensemble.
CREATE FUNCTION qerp_module_internal.eam_reverse_confirmation_labour(_tenant uuid,_w public.eam_work_orders,
  _orig public.eam_confirmations,_new uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _debit uuid; _credit uuid; _amount numeric; _entry uuid; _values uuid[];
BEGIN
  IF _orig.labour_entry_id IS NULL THEN RETURN; END IF;
  SELECT l.account_id,l.debit INTO _debit,_amount FROM public.journal_lines l WHERE l.entry_id=_orig.labour_entry_id AND l.debit>0 LIMIT 1;
  SELECT l.account_id INTO _credit FROM public.journal_lines l WHERE l.entry_id=_orig.labour_entry_id AND l.credit>0 LIMIT 1;
  SELECT array_agg(DISTINCT a.value_id) INTO _values FROM public.journal_line_analytics a JOIN public.journal_lines l ON l.id=a.line_id
   WHERE l.entry_id=_orig.labour_entry_id;
  -- Une écriture regroupée (clôture financière) ne se défait pas temps par temps : rien n'est passé ici.
  IF EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.labour_entry_id=_orig.labour_entry_id AND c.id<>_orig.id) THEN
    RETURN;
  END IF;
  -- Même date que l'écriture d'origine ; si sa période est close depuis, la contre-passation est datée du jour
  -- (comme une extourne) : une erreur de saisie reste corrigeable.
  BEGIN
    _entry:=public.post_two_line_entry_as(_tenant,_orig.work_date,'maintenance_labour',
      left('Contre-passation main-d''œuvre maintenance '||_w.number,200),_credit,_debit,_amount,auth.uid(),_values);
  EXCEPTION WHEN SQLSTATE 'QG003' THEN
    _entry:=public.post_two_line_entry_as(_tenant,CURRENT_DATE,'maintenance_labour',
      left('Contre-passation main-d''œuvre maintenance '||_w.number,200),_credit,_debit,_amount,auth.uid(),_values);
  END;
  UPDATE public.eam_confirmations SET labour_entry_id=_entry WHERE tenant_id=_tenant AND id=_new;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date; _count integer; _rate numeric; _conf uuid;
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
  IF _hours<=0 OR _hours>24 OR round(_hours,2)<>_hours THEN
    RAISE EXCEPTION 'Durée réelle entre 0,01 et 24 heures requise' USING ERRCODE='QG050';
  END IF;
  _date:=qerp_module_internal.eam_date(_data,'work_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- D-A : taux du poste figé à la saisie.
  SELECT c.hourly_rate INTO _rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id WHERE o.tenant_id=_tenant AND o.id=_op;
  _conf:=gen_random_uuid();
  INSERT INTO public.eam_confirmations(id,tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name,hourly_rate)
  VALUES (_conf,_tenant,_w.id,_op,_date,_hours,qerp_module_internal.eam_bool(_data,'final',false),
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_actor_name()),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name(),_rate);
  PERFORM qerp_module_internal.eam_post_confirmation_labour(_tenant,_w,_conf);
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',qerp_module_internal.eam_bool(_data,'final',false),'work_date',_date,'operation_id',_op));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_reverse_confirmation(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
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
    created_by,created_by_name,hourly_rate)
  VALUES (_new,_tenant,_w.id,_c.operation_id,_c.work_date,-_c.hours,false,_c.technician_name,'Contre-passation : '||_reason,_c.id,
    auth.uid(),qerp_module_internal.eam_actor_name(),_c.hourly_rate);
  PERFORM qerp_module_internal.eam_reverse_confirmation_labour(_tenant,_w,_c,_new);
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'reverse_confirmation',jsonb_build_object('confirmation_id',_c.id,'reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_financial_close(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _c jsonb; _s jsonb:=qerp_module_internal.eam_settings_of(_tenant); _entry uuid; _labour numeric; _complete boolean;
  _date date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.financial_close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','posting_date']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['technically_closed']);
  IF _w.financially_closed_at IS NOT NULL THEN RAISE EXCEPTION 'Ordre % déjà clôturé financièrement',_w.number USING ERRCODE='QG050'; END IF;
  _c:=qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,_w.id));
  IF (_c->>'committed')::numeric>0 THEN
    RAISE EXCEPTION 'Ordre % : engagements d''achat encore ouverts (%) : réceptionnez, facturez ou annulez avant la clôture financière',
      _w.number,(_c->>'committed') USING ERRCODE='QG050';
  END IF;
  _date:=qerp_module_internal.eam_date(_data,'posting_date',CURRENT_DATE);
  IF (_s->>'post_labour_cost')::boolean THEN
    -- D-A : seuls les temps non encore comptabilisés (saisis avant V405, réglage « à la clôture », taux manquant
    -- à la saisie) passent ici ; les autres sont déjà au GL au mois des travaux.
    SELECT bool_and(x.rate IS NOT NULL OR x.hours=0),coalesce(round(sum(x.hours*x.rate),2),0) INTO _complete,_labour
      FROM qerp_module_internal.eam_unposted_labour(_tenant,_w.id) x;
    IF NOT coalesce(_complete,true) THEN
      RAISE EXCEPTION 'Ordre % : main-d''œuvre non valorisable : un temps confirmé porte sur une opération sans poste à taux horaire, ou sur l''ordre entier alors que ses opérations n''ont pas un taux unique',
        _w.number USING ERRCODE='QG050';
    END IF;
    IF _labour<>0 THEN
      _entry:=public.post_two_line_entry_as(_tenant,_date,'maintenance_labour',left('Main-d''œuvre maintenance '||_w.number,200),
        CASE WHEN _labour>0 THEN (_s->>'labour_expense_account_id')::uuid ELSE (_s->>'labour_absorption_account_id')::uuid END,
        CASE WHEN _labour>0 THEN (_s->>'labour_absorption_account_id')::uuid ELSE (_s->>'labour_expense_account_id')::uuid END,abs(_labour),auth.uid(),
        CASE WHEN _w.analytic_value_id IS NULL THEN NULL ELSE ARRAY[_w.analytic_value_id] END);
    END IF;
  END IF;
  IF _entry IS NOT NULL THEN
    UPDATE public.eam_confirmations c SET labour_entry_id=_entry WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.labour_entry_id IS NULL;
  END IF;
  UPDATE public.eam_work_orders SET financially_closed_at=now(),financially_closed_by=auth.uid(),financial_costs=_c,labour_entry_id=_entry,
    version=version+1,updated_at=now() WHERE id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'cost',_w.id,'financial_close',_c||jsonb_build_object('entry_id',_entry));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

SELECT public.install_tenant_isolation_triggers();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
