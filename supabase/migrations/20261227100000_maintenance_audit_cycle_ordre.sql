-- V400 : Maintenance, audit approfondi du 20/12/2026 (QERP-audits/AUDIT_MAINTENANCE_PROFOND_2026-12-20.md), tranche A.
-- M-01 : un ordre libéré ou en cours reçoit des pièces et opérations découvertes pendant l'intervention (motif exigé,
--        tracé) ; un ordre correctif peut être créé directement sur un équipement, sans avis (SAP IW31).
--        Le prévu de l'ordre reste celui de la libération : les ajouts sont marqués et comptés en réel non prévu.
-- M-02 : un temps saisi sans opération va à l'opération unique de l'ordre ; avec plusieurs opérations, l'opération
--        est exigée. Les temps historiques sans opération sont valorisés au taux commun des opérations, s'il est unique.
-- M-17 : un ordre généré par un plan préventif n'a pas d'auteur au sens de la séparation des tâches.
-- M-18 : tolérance de sortie au-delà du prévu, paramètre société (vide = sans limite, comportement antérieur).
-- Paramètres ajoutés pour les tranches suivantes (défaut = comportement antérieur, sauf l'ordonnanceur, exigé par le
-- mandat FC-05-P0-05) : auto_scheduling, request_retention_days, availability_includes_failure_free,
-- analytics_required_before_issue.

ALTER TABLE public.eam_work_order_operations ADD COLUMN added_after_release boolean NOT NULL DEFAULT false;
ALTER TABLE public.eam_work_order_materials ADD COLUMN added_quantity numeric(18,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT eam_work_order_materials_added_quantity CHECK (added_quantity>=0 AND added_quantity<=planned_quantity);

ALTER TABLE public.eam_settings
  ADD COLUMN over_issue_tolerance_pct numeric(6,2) CHECK (over_issue_tolerance_pct IS NULL OR over_issue_tolerance_pct BETWEEN 0 AND 1000),
  ADD COLUMN auto_scheduling boolean NOT NULL DEFAULT true,
  ADD COLUMN request_retention_days integer NOT NULL DEFAULT 90 CHECK (request_retention_days BETWEEN 7 AND 3650),
  ADD COLUMN availability_includes_failure_free boolean NOT NULL DEFAULT false,
  ADD COLUMN analytics_required_before_issue boolean NOT NULL DEFAULT false;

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
                       'analytics_required_before_issue',s.analytics_required_before_issue,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,'version',0))
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','expected_version']);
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
      request_retention_days=_retention,availability_includes_failure_free=_free,analytics_required_before_issue=_analytics,
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

-- M-01 : ajout de lignes à un ordre libéré ou en cours. Les opérations s'ajoutent à la suite ; une pièce déjà prévue
-- dans le même dépôt voit sa quantité augmentée. added_quantity garde la part ajoutée : le prévu d'origine reste lisible.
CREATE FUNCTION qerp_module_internal.eam_add_order_lines(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
  _wc uuid; _reason text; _ops jsonb:=coalesce(_data->'operations','[]'); _mats jsonb:=coalesce(_data->'materials','[]');
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason','operations','materials']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000);
  IF _reason IS NULL THEN
    RAISE EXCEPTION 'Ordre % : motif de l''ajout requis (pièce ou opération découverte pendant l''intervention)',_w.number
      USING ERRCODE='QG050';
  END IF;
  IF jsonb_typeof(_ops)<>'array' OR jsonb_typeof(_mats)<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(_ops)+jsonb_array_length(_mats)=0 THEN
    RAISE EXCEPTION 'Au moins une opération ou une pièce à ajouter' USING ERRCODE='QG050';
  END IF;
  IF jsonb_array_length(_ops)>100 OR jsonb_array_length(_mats)>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par ajout' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(max(o.seq),0) INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  FOR _line IN SELECT x FROM jsonb_array_elements(_ops) x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['description','planned_hours','instructions','work_center_id']);
    _seq:=_seq+1;
    IF _seq>999 THEN RAISE EXCEPTION 'Trop d''opérations sur l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
    _wc:=qerp_module_internal.eam_uuid(_line,'work_center_id');
    IF _wc IS NOT NULL THEN
      PERFORM 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_wc AND c.active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
    END IF;
    INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,
      added_after_release)
    VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
      coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),qerp_module_internal.eam_text(_line,'instructions',4000),_wc,true);
  END LOOP;
  FOR _line IN SELECT x FROM jsonb_array_elements(_mats) x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Pièce invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','warehouse_id','planned_quantity']);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF _item.status IS DISTINCT FROM 'active' OR coalesce(_item.item_type,'stock')<>'stock' THEN
      RAISE EXCEPTION 'Article % : seule une pièce stockée et active peut être prévue',_item.code USING ERRCODE='QG050';
    END IF;
    _wh:=qerp_module_internal.eam_uuid(_line,'warehouse_id',true);
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
    _qty:=qerp_module_internal.eam_number(_line,'planned_quantity',true);
    IF _qty<=0 OR round(_qty,2)<>_qty THEN
      RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise (article %)',_item.code USING ERRCODE='QG050';
    END IF;
    INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity,added_quantity)
    VALUES (_tenant,_w.id,_item.id,_wh,_qty,_qty)
    ON CONFLICT (tenant_id,work_order_id,item_id,warehouse_id) DO UPDATE
      SET planned_quantity=eam_work_order_materials.planned_quantity+EXCLUDED.planned_quantity,
          added_quantity=eam_work_order_materials.added_quantity+EXCLUDED.added_quantity;
  END LOOP;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'add_lines',
    jsonb_build_object('reason',_reason,'operations',_ops,'materials',_mats));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- M-01 : ordre créé directement sur un équipement décrit en maintenance, sans avis (brouillon, à préparer et libérer).
CREATE FUNCTION qerp_module_internal.eam_create_direct_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _o public.eam_technical_objects%ROWTYPE; _id uuid:=gen_random_uuid(); _number text; _title text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','title','description','priority','planned_start','order_type']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  _title:=qerp_module_internal.eam_text(_data,'title',200,true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT * INTO _o FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
  INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,equipment_id,functional_location_id,title,description,priority,
    planned_start,created_by,created_by_name)
  VALUES (_id,_tenant,_number,qerp_module_internal.eam_choice(_data,'order_type',ARRAY['corrective','inspection'],'corrective'),
    _eq,_o.functional_location_id,_title,qerp_module_internal.eam_text(_data,'description',4000),
    qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],'medium'),
    qerp_module_internal.eam_date(_data,'planned_start',NULL),auth.uid(),qerp_module_internal.eam_actor_name());
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_id,'create',jsonb_build_object('number',_number,'direct',true));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_id));
END $$;

-- M-02 : sans opération, le temps va à l'opération unique ; avec plusieurs, l'opération est exigée.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date; _count integer;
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
  INSERT INTO public.eam_confirmations(tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name)
  VALUES (_tenant,_w.id,_op,_date,_hours,qerp_module_internal.eam_bool(_data,'final',false),
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_actor_name()),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',qerp_module_internal.eam_bool(_data,'final',false),'work_date',_date,'operation_id',_op));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- M-01 / M-02 : prévu = ordre à sa libération (ajouts exclus) ; temps historiques sans opération valorisés au taux commun
-- des opérations de l'ordre lorsqu'il est unique et connu.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_costs(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH ops AS (
    SELECT o.id,o.planned_hours,o.added_after_release,c.hourly_rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
    WHERE o.tenant_id=_tenant AND o.work_order_id=_order
  ), common_rate AS (
    SELECT CASE WHEN count(*)>0 AND count(*)=count(hourly_rate) AND count(DISTINCT hourly_rate)=1 THEN max(hourly_rate) END AS rate FROM ops
  ), conf AS (
    SELECT c.hours,CASE WHEN c.operation_id IS NULL THEN (SELECT rate FROM common_rate) ELSE o.hourly_rate END AS hourly_rate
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

-- M-17 : la séparation des tâches vise l'auteur d'un ordre saisi ; un ordre généré par un plan n'en a pas.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_release_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.release');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'release_second_person')::boolean AND _w.plan_id IS NULL
     AND _w.created_by=auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''auteur de l''ordre % ne peut pas le libérer',_w.number USING ERRCODE='QG050';
  END IF;
  PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % sans opération : préparez au moins une opération',_w.number USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_work_orders SET status='released',released_by=auth.uid(),released_at=now(),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'release','{}');
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- M-18 : sortie bornée par la tolérance de la société (vide = sans limite). M-07 : section exigée avant la première
-- sortie si la société l'a choisi (défaut : non).
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_move_parts(_tenant uuid,_data jsonb,_return boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _m public.eam_work_order_materials%ROWTYPE; _qty numeric; _cost numeric;
  _date date; _movement uuid; _seen uuid[]:='{}'; _item public.items%ROWTYPE; _s jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _over numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','movement_date','lines']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,CASE WHEN _return THEN ARRAY['in_progress'] ELSE ARRAY['released','in_progress'] END);
  IF NOT _return AND (_s->>'analytics_required_before_issue')::boolean AND _w.analytic_value_id IS NULL THEN
    RAISE EXCEPTION 'Ordre % : choisissez la section analytique avant de sortir des pièces',_w.number USING ERRCODE='QG050';
  END IF;
  _over:=(_s->>'over_issue_tolerance_pct')::numeric;
  _date:=qerp_module_internal.eam_date(_data,'movement_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date du mouvement ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Une à cent lignes de pièces requises' USING ERRCODE='22023';
  END IF;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Ligne de pièce invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['material_id','quantity']);
    SELECT * INTO _m FROM public.eam_work_order_materials m
     WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.id=qerp_module_internal.eam_uuid(_line,'material_id',true) FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Pièce non prévue sur l''ordre % : ajoutez-la d''abord à l''ordre',_w.number USING ERRCODE='QG050';
    END IF;
    IF _m.id=ANY(_seen) THEN RAISE EXCEPTION 'Même pièce citée deux fois' USING ERRCODE='QG050'; END IF;
    _seen:=_seen||_m.id;
    _qty:=qerp_module_internal.eam_number(_line,'quantity',true);
    IF _qty<=0 OR round(_qty,2)<>_qty THEN RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise' USING ERRCODE='QG050'; END IF;
    PERFORM public.lock_inventory_scope(_tenant,ARRAY[_m.warehouse_id],ARRAY[_m.item_id]);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_m.item_id;
    IF _return THEN
      IF _qty>_m.issued_quantity-_m.returned_quantity THEN
        RAISE EXCEPTION 'Article % : retour supérieur à la quantité sortie non retournée (%)',_item.code,
          _m.issued_quantity-_m.returned_quantity USING ERRCODE='QG050';
      END IF;
      _cost:=CASE WHEN _m.issued_quantity>0 THEN round(_m.issued_value/_m.issued_quantity,4) ELSE 0 END;
    ELSE
      IF _over IS NOT NULL AND _m.issued_quantity-_m.returned_quantity+_qty>round(_m.planned_quantity*(1+_over/100),2) THEN
        RAISE EXCEPTION 'Article % : sortie au-delà du prévu (% , tolérance % %%) : ajoutez la quantité à l''ordre avec son motif',
          _item.code,_m.planned_quantity,_over USING ERRCODE='QG050';
      END IF;
      _cost:=coalesce(_item.average_cost,0);
    END IF;
    _movement:=gen_random_uuid();
    INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
      reference_type,reference_id,created_by,status,reason)
    VALUES (_movement,_tenant,_m.item_id,CASE WHEN _return THEN 'maintenance_return' ELSE 'maintenance_issue' END,
      CASE WHEN _return THEN _qty ELSE -_qty END,_cost,_m.warehouse_id,_date,'eam_work_order',_w.id,auth.uid(),'posted',
      'Maintenance '||_w.number);
    INSERT INTO public.eam_work_order_issues(tenant_id,work_order_id,material_id,kind,quantity,unit_cost,movement_date,stock_movement_id,created_by)
    VALUES (_tenant,_w.id,_m.id,CASE WHEN _return THEN 'return' ELSE 'issue' END,_qty,_cost,_date,_movement,auth.uid());
    IF _return THEN
      UPDATE public.eam_work_order_materials SET returned_quantity=returned_quantity+_qty,
        returned_value=least(issued_value,returned_value+round(_qty*_cost,4)) WHERE id=_m.id;
    ELSE
      UPDATE public.eam_work_order_materials SET issued_quantity=issued_quantity+_qty,issued_value=issued_value+round(_qty*_cost,4)
       WHERE id=_m.id;
    END IF;
  END LOOP;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,CASE WHEN _return THEN 'return_parts' ELSE 'issue_parts' END,
    jsonb_build_object('lines',_data->'lines','movement_date',_date));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- M-02 : message de refus exact à la clôture financière.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_financial_close(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _c jsonb; _s jsonb:=qerp_module_internal.eam_settings_of(_tenant); _entry uuid; _labour numeric;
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
    IF NOT (_c->'actual'->>'labour_complete')::boolean THEN
      RAISE EXCEPTION 'Ordre % : main-d''œuvre non valorisable : un temps confirmé porte sur une opération sans poste à taux horaire, ou sur l''ordre entier alors que ses opérations n''ont pas un taux unique',
        _w.number USING ERRCODE='QG050';
    END IF;
    _labour:=round((_c->'actual'->>'labour')::numeric,2);
    IF _labour>0 THEN
      _entry:=public.post_two_line_entry_as(_tenant,_date,'maintenance_labour',left('Main-d''œuvre maintenance '||_w.number,200),
        (_s->>'labour_expense_account_id')::uuid,(_s->>'labour_absorption_account_id')::uuid,_labour,auth.uid(),
        CASE WHEN _w.analytic_value_id IS NULL THEN NULL ELSE ARRAY[_w.analytic_value_id] END);
    END IF;
  END IF;
  UPDATE public.eam_work_orders SET financially_closed_at=now(),financially_closed_by=auth.uid(),financial_costs=_c,labour_entry_id=_entry,
    version=version+1,updated_at=now() WHERE id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'cost',_w.id,'financial_close',_c||jsonb_build_object('entry_id',_entry));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('add_order_lines','eam_add_order_lines',false),
 ('create_direct_order','eam_create_direct_order',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
