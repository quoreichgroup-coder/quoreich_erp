-- V234 : Maintenance (EAM) — coûts, clôture financière, fiabilité, indicateurs (FC-09, FC-10, FC-12).
-- Coût prévu / engagé / réel par ordre (main-d'œuvre au taux du poste, pièces au coût des sorties, prestations par
-- les achats), écart, imputation analytique, clôture financière distincte de la clôture technique (comptabilisation
-- de la main-d'œuvre optionnelle, désactivée par défaut). Qualification progressive des pannes (dommage, partie,
-- cause, début et fin de panne déclarés : le module Arrêts n'existe pas, aucune donnée n'est inventée), Pareto,
-- MTBF / MTTR / disponibilité « non disponible » sans données suffisantes, criticité, indicateurs.

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.financial_close','maintenance','financial_close','Clôturer financièrement les ordres de maintenance'),
 ('maintenance.reports','maintenance','reports','Consulter et exporter les coûts, la fiabilité et les indicateurs de maintenance');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
 ('admin','maintenance.financial_close'),('admin','maintenance.reports');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.code FROM public.erp_roles r CROSS JOIN (VALUES ('maintenance.financial_close'),('maintenance.reports')) p(code)
WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Paramètres : comptabilisation de la main-d'œuvre (désactivée par défaut), comptes choisis par la société.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_settings
  ADD COLUMN post_labour_cost boolean NOT NULL DEFAULT false,
  ADD COLUMN labour_expense_account_id uuid,
  ADD COLUMN labour_absorption_account_id uuid,
  ADD FOREIGN KEY (labour_expense_account_id,tenant_id) REFERENCES public.gl_accounts(id,tenant_id),
  ADD FOREIGN KEY (labour_absorption_account_id,tenant_id) REFERENCES public.gl_accounts(id,tenant_id),
  ADD CONSTRAINT eam_settings_labour_accounts CHECK (NOT post_labour_cost OR (labour_expense_account_id IS NOT NULL
    AND labour_absorption_account_id IS NOT NULL AND labour_expense_account_id<>labour_absorption_account_id));

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,
                       'checks_required_for_final',s.checks_required_for_final,
                       'default_call_horizon_days',s.default_call_horizon_days,
                       'preventive_tolerance_days',s.preventive_tolerance_days,
                       'post_labour_cost',s.post_labour_cost,'labour_expense_account_id',s.labour_expense_account_id,
                       'labour_absorption_account_id',s.labour_absorption_account_id,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,'version',0))
$$;

CREATE FUNCTION qerp_module_internal.eam_postable_account(_tenant uuid,_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF _id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.gl_accounts a WHERE a.tenant_id=_tenant AND a.id=_id AND a.is_active AND NOT coalesce(a.is_header,false);
  IF NOT FOUND THEN RAISE EXCEPTION 'Compte inconnu, inactif ou de regroupement' USING ERRCODE='QG050'; END IF;
  RETURN _id;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id','expected_version']);
  _release:=qerp_module_internal.eam_bool(_data,'release_second_person',(_cur->>'release_second_person')::boolean);
  _checks:=qerp_module_internal.eam_bool(_data,'checks_required_for_final',(_cur->>'checks_required_for_final')::boolean);
  _horizon:=coalesce(qerp_module_internal.eam_number(_data,'default_call_horizon_days'),(_cur->>'default_call_horizon_days')::numeric);
  _tolerance:=coalesce(qerp_module_internal.eam_number(_data,'preventive_tolerance_days'),(_cur->>'preventive_tolerance_days')::numeric);
  _post:=qerp_module_internal.eam_bool(_data,'post_labour_cost',(_cur->>'post_labour_cost')::boolean);
  _exp:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_expense_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_expense_account_id') ELSE (_cur->>'labour_expense_account_id')::uuid END);
  _abs:=qerp_module_internal.eam_postable_account(_tenant,CASE WHEN _data ? 'labour_absorption_account_id'
    THEN qerp_module_internal.eam_uuid(_data,'labour_absorption_account_id') ELSE (_cur->>'labour_absorption_account_id')::uuid END);
  IF _horizon NOT BETWEEN 0 AND 365 OR _tolerance NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Horizon et tolérance entre 0 et 365 jours' USING ERRCODE='QG050';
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
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Ordres : section analytique, clôture financière figée. Avis : qualification de panne.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_work_orders
  ADD COLUMN analytic_value_id uuid REFERENCES public.analytic_values(id),
  ADD COLUMN financially_closed_at timestamptz,
  ADD COLUMN financially_closed_by uuid,
  ADD COLUMN financial_costs jsonb,
  ADD COLUMN labour_entry_id uuid REFERENCES public.journal_entries(id),
  ADD CONSTRAINT eam_work_orders_financial_close CHECK (financially_closed_at IS NULL
    OR (status='technically_closed' AND financial_costs IS NOT NULL AND financially_closed_by IS NOT NULL));

ALTER TABLE public.eam_notifications
  ADD COLUMN damage_id uuid,
  ADD COLUMN object_part_id uuid,
  ADD COLUMN breakdown boolean NOT NULL DEFAULT false,
  ADD COLUMN breakdown_start timestamptz,
  ADD COLUMN breakdown_end timestamptz,
  ADD FOREIGN KEY (tenant_id,damage_id) REFERENCES public.eam_references(tenant_id,id),
  ADD FOREIGN KEY (tenant_id,object_part_id) REFERENCES public.eam_references(tenant_id,id),
  ADD CONSTRAINT eam_notifications_breakdown CHECK ((breakdown OR (breakdown_start IS NULL AND breakdown_end IS NULL))
    AND (breakdown_end IS NULL OR (breakdown_start IS NOT NULL AND breakdown_end>=breakdown_start)));

-- Un ordre clôturé financièrement est figé (seul un code de base peut encore lever le drapeau d'annulation : aucun).
CREATE FUNCTION qerp_module_internal.eam_guard_financial_close() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.financially_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % clôturé financièrement : plus aucune modification',OLD.number USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_guard_financial_close BEFORE UPDATE ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_financial_close();

CREATE FUNCTION qerp_module_internal.eam_guard_closed_children() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _order uuid:=CASE WHEN TG_OP='DELETE' THEN OLD.work_order_id ELSE NEW.work_order_id END;
  _tenant uuid:=CASE WHEN TG_OP='DELETE' THEN OLD.tenant_id ELSE NEW.tenant_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order AND w.financially_closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Ordre clôturé financièrement : plus aucune saisie' USING ERRCODE='QG050';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_eam_closed_confirmations BEFORE INSERT OR UPDATE OR DELETE ON public.eam_confirmations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_closed_children();
CREATE TRIGGER trg_eam_closed_issues BEFORE INSERT OR UPDATE OR DELETE ON public.eam_work_order_issues
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_closed_children();
CREATE TRIGGER trg_eam_closed_materials BEFORE INSERT OR UPDATE OR DELETE ON public.eam_work_order_materials
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_closed_children();
CREATE TRIGGER trg_eam_closed_services BEFORE INSERT OR UPDATE OR DELETE ON public.eam_work_order_services
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_closed_children();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Coûts d'un ordre. Une donnée absente (taux du poste) est signalée, jamais remplacée par zéro en silence.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_order_costs(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH ops AS (
    SELECT o.id,o.planned_hours,c.hourly_rate FROM public.eam_work_order_operations o
    LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
    WHERE o.tenant_id=_tenant AND o.work_order_id=_order
  ), conf AS (
    SELECT c.hours,o.hourly_rate FROM public.eam_confirmations c LEFT JOIN ops o ON o.id=c.operation_id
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
    -- Engagé = demandé ou commandé, non encore réalisé : demande ouverte au coût estimé, commande ouverte au coût
    -- commandé ; les pièces reçues passent au réel par leur sortie, les prestations par leur facture approuvée.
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
      'labour',(SELECT coalesce(sum(planned_hours*hourly_rate),0) FROM ops),
      'labour_complete',NOT EXISTS (SELECT 1 FROM ops WHERE hourly_rate IS NULL AND planned_hours>0),
      'parts',(SELECT coalesce(sum(m.planned_quantity*coalesce(i.average_cost,0)),0) FROM public.eam_work_order_materials m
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

CREATE FUNCTION qerp_module_internal.eam_costs_with_totals(_c jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT _c||jsonb_build_object(
    'planned_total',(_c->'planned'->>'labour')::numeric+(_c->'planned'->>'parts')::numeric+(_c->'planned'->>'services')::numeric,
    'actual_total',(_c->'actual'->>'labour')::numeric+(_c->'actual'->>'parts')::numeric+(_c->'actual'->>'services')::numeric,
    'variance',(_c->'actual'->>'labour')::numeric+(_c->'actual'->>'parts')::numeric+(_c->'actual'->>'services')::numeric
      -((_c->'planned'->>'labour')::numeric+(_c->'planned'->>'parts')::numeric+(_c->'planned'->>'services')::numeric))
$$;

-- Section analytique de l'ordre (avant la clôture financière).
CREATE FUNCTION qerp_module_internal.eam_set_order_analytics(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _v uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','analytic_value_id']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress','technically_closed']);
  _v:=qerp_module_internal.eam_uuid(_data,'analytic_value_id');
  IF _v IS NOT NULL THEN
    PERFORM 1 FROM public.analytic_values v WHERE v.tenant_id=_tenant AND v.id=_v AND v.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Section analytique inconnue ou inactive' USING ERRCODE='QG050'; END IF;
  END IF;
  UPDATE public.eam_work_orders SET analytic_value_id=_v,version=version+1,updated_at=now() WHERE id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'set_analytics',jsonb_build_object('analytic_value_id',_v));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Clôture financière : après la clôture technique, sans engagement ouvert ; les coûts sont figés. Si la société l'a
-- choisi, la main-d'œuvre réelle est comptabilisée (OD : charge / compte de transfert), imputée à la section.
CREATE FUNCTION qerp_module_internal.eam_financial_close(_tenant uuid,_data jsonb) RETURNS jsonb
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
      RAISE EXCEPTION 'Ordre % : taux horaire manquant sur un poste de travail confirmé : main-d''œuvre non valorisable',_w.number
        USING ERRCODE='QG050';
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

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Qualification progressive d'une panne (avis non rejeté ; ordre non clôturé financièrement).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_qualify_failure(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _breakdown boolean; _start timestamptz; _end timestamptz;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','damage_id','object_part_id','cause_id','breakdown',
    'breakdown_start','breakdown_end']);
  IF public.has_permission(auth.uid(),'maintenance.execute') IS NOT TRUE AND public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require('maintenance.execute');
  END IF;
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status='rejected' THEN RAISE EXCEPTION 'Avis rejeté : pas de qualification' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.notification_id=_n.id AND w.financially_closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Ordre clôturé financièrement : la qualification est figée' USING ERRCODE='QG050';
  END IF;
  _breakdown:=qerp_module_internal.eam_bool(_data,'breakdown',_n.breakdown);
  _start:=CASE WHEN _data ? 'breakdown_start' THEN qerp_module_internal.eam_moment(_data,'breakdown_start') ELSE _n.breakdown_start END;
  _end:=CASE WHEN _data ? 'breakdown_end' THEN (CASE WHEN _data->>'breakdown_end' IS NULL THEN NULL ELSE qerp_module_internal.eam_moment(_data,'breakdown_end') END)
    ELSE _n.breakdown_end END;
  IF NOT _breakdown THEN _start:=NULL; _end:=NULL; END IF;
  IF _breakdown AND _start IS NULL THEN RAISE EXCEPTION 'Panne : début de l''arrêt de l''équipement requis' USING ERRCODE='QG050'; END IF;
  IF _end IS NOT NULL AND _end<_start THEN RAISE EXCEPTION 'Fin de panne antérieure à son début' USING ERRCODE='QG050'; END IF;
  IF _start>now() OR _end>now() THEN RAISE EXCEPTION 'Début et fin de panne ne peuvent pas être dans le futur' USING ERRCODE='QG050'; END IF;
  -- Deux pannes déclarées du même équipement ne se chevauchent pas : l'indisponibilité ne serait plus comptée une fois.
  IF _breakdown AND EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_n.equipment_id AND o.id<>_n.id
      AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
        && tstzrange(_start,coalesce(_end,'infinity'))) THEN
    RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_notifications SET
    damage_id=CASE WHEN _data ? 'damage_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'damage_id'),'damage') ELSE damage_id END,
    object_part_id=CASE WHEN _data ? 'object_part_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'object_part_id'),'object_part') ELSE object_part_id END,
    cause_id=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE cause_id END,
    breakdown=_breakdown,breakdown_start=_start,breakdown_end=_end,version=version+1,updated_at=now() WHERE id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'qualify_failure',_data-'expected_version'-'id');
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5. Lectures : coûts, fiabilité, indicateurs.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_period(_data jsonb) RETURNS daterange
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE _from date:=coalesce((_data->>'from')::date,date_trunc('year',CURRENT_DATE)::date); _to date:=coalesce((_data->>'to')::date,CURRENT_DATE);
BEGIN
  IF _to<_from OR _to-_from>1830 THEN RAISE EXCEPTION 'Période de un jour à cinq ans' USING ERRCODE='22023'; END IF;
  RETURN daterange(_from,_to,'[]');
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_costs(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'equipment_code',e.code,'equipment_name',e.name,'analytic_value_id',w.analytic_value_id,'analytic_code',v.code,'analytic_name',v.name,
      'financially_closed_at',w.financially_closed_at,'created_at',w.created_at)
      ||coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,w.id)))
      ORDER BY w.created_at DESC),'[]') INTO _rows
    FROM public.eam_work_orders w JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
   WHERE w.tenant_id=_tenant AND w.status<>'cancelled' AND w.created_at::date<@_p;
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'orders',_rows);
END $$;

-- Fiabilité par équipement sur la période. L'indisponibilité vient des pannes déclarées (début et fin) : sans panne
-- terminée, MTTR et MTBF sont « non disponibles » (NULL), sans aucune donnée de panne la disponibilité aussi.
CREATE FUNCTION qerp_module_internal.eam_read_reliability(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _start timestamptz; _end timestamptz; _hours numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _start:=lower(_p)::timestamptz; _end:=least(upper(_p)::timestamptz,now());
  _hours:=greatest(extract(epoch FROM _end-_start)/3600.0,0);
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'period_hours',round(_hours,2),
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
      )
      SELECT jsonb_agg(jsonb_build_object('equipment_id',e.id,'equipment_code',e.code,'equipment_name',e.name,'criticality',o.criticality,
          'failures',coalesce(a.failures,0),'downtime_hours',round(coalesce(a.downtime,0),2),
          'mttr_hours',CASE WHEN a.repaired>0 THEN round(a.mttr,2) END,
          'mtbf_hours',CASE WHEN a.repaired>0 THEN round((_hours-a.downtime)/a.failures,2) END,
          'availability_pct',CASE WHEN a.failures>0 AND _hours>0 THEN round(100*(_hours-a.downtime)/_hours,2) END,
          'orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id AND w.status<>'cancelled'
            AND w.created_at::date<@_p),
          'corrective_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.equipment_id=e.id
            AND w.order_type='corrective' AND w.status<>'cancelled' AND w.created_at::date<@_p),
          -- Criticité simple : rang de criticité déclaré × fréquence des pannes (aucune pondération inventée).
          'risk_score',CASE o.criticality WHEN 'high' THEN 3 WHEN 'medium' THEN 2 WHEN 'low' THEN 1 END*coalesce(a.failures,0))
        ORDER BY coalesce(a.downtime,0) DESC,e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      LEFT JOIN agg a ON a.equipment_id=o.equipment_id
      WHERE o.tenant_id=_tenant),'[]'),
    'pareto',jsonb_build_object(
      'cause',qerp_module_internal.eam_pareto(_tenant,_p,'cause'),
      'damage',qerp_module_internal.eam_pareto(_tenant,_p,'damage'),
      'object_part',qerp_module_internal.eam_pareto(_tenant,_p,'object_part'),
      'symptom',qerp_module_internal.eam_pareto(_tenant,_p,'symptom'),
      'unqualified',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status<>'rejected'
        AND n.reported_at::date<@_p AND n.cause_id IS NULL AND n.damage_id IS NULL)));
END $$;

-- Pareto des avis par motif : nombre et heures de panne, part cumulée.
CREATE FUNCTION qerp_module_internal.eam_pareto(_tenant uuid,_p daterange,_kind text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH x AS (
    SELECT r.code,r.label,count(*) AS events,
      round(coalesce(sum(extract(epoch FROM n.breakdown_end-n.breakdown_start)/3600.0) FILTER (WHERE n.breakdown_end IS NOT NULL),0),2) AS hours
    FROM public.eam_notifications n
    JOIN public.eam_references r ON r.tenant_id=n.tenant_id AND r.id=CASE _kind WHEN 'cause' THEN coalesce(n.cause_id,
        (SELECT w.cause_id FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id LIMIT 1))
      WHEN 'damage' THEN n.damage_id WHEN 'object_part' THEN n.object_part_id ELSE n.symptom_id END
    WHERE n.tenant_id=_tenant AND n.status<>'rejected' AND n.reported_at::date<@_p
    GROUP BY r.code,r.label
  ), c AS (
    SELECT x.*,round(100.0*sum(x.events) OVER (ORDER BY x.events DESC,x.code)/sum(x.events) OVER (),1) AS cumulative_pct FROM x
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('code',c.code,'label',c.label,'events',c.events,'hours',c.hours,
      'cumulative_pct',c.cumulative_pct) ORDER BY c.events DESC,c.code),'[]')
  FROM c
$$;

CREATE FUNCTION qerp_module_internal.eam_read_kpis(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _tol integer; _rel jsonb; _due integer; _on_time integer; _prev numeric; _corr numeric; _cost jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _tol:=(qerp_module_internal.eam_settings_of(_tenant)->>'preventive_tolerance_days')::integer;
  _rel:=qerp_module_internal.eam_read_reliability(_tenant,_data);
  -- Respect du préventif : appels datés échus dans la période (hors sautés), réalisés au plus tard à l'échéance + tolérance.
  SELECT count(*),count(*) FILTER (WHERE x.status='completed' AND x.completed_on<=x.due_date+_tol) INTO _due,_on_time
    FROM public.eam_plan_calls x WHERE x.tenant_id=_tenant AND x.due_date<@_p AND x.due_date+_tol<CURRENT_DATE AND x.status<>'skipped';
  SELECT coalesce(sum(c.hours) FILTER (WHERE w.order_type IN ('preventive','inspection')),0),coalesce(sum(c.hours) FILTER (WHERE w.order_type='corrective'),0)
    INTO _prev,_corr FROM public.eam_confirmations c JOIN public.eam_work_orders w ON w.tenant_id=c.tenant_id AND w.id=c.work_order_id
   WHERE c.tenant_id=_tenant AND c.work_date<@_p;
  SELECT jsonb_build_object('planned',coalesce(sum((x->>'planned_total')::numeric),0),'actual',coalesce(sum((x->>'actual_total')::numeric),0),
      'committed',coalesce(sum((x->>'committed')::numeric),0))
    INTO _cost FROM jsonb_array_elements(qerp_module_internal.eam_read_costs(_tenant,_data)->'orders') x;
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,
    'backlog',(SELECT jsonb_build_object('orders',count(*),'hours',coalesce(sum((SELECT coalesce(sum(o.planned_hours),0)
        FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id)),0),
        'overdue',count(*) FILTER (WHERE coalesce(w.planned_end,w.planned_start)<CURRENT_DATE))
      FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')),
    'open_notifications',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status IN ('new','qualified')),
    'open_alerts',(SELECT count(*) FROM public.eam_alerts a WHERE a.tenant_id=_tenant AND a.status IN ('open','acknowledged')),
    'preventive_compliance_pct',CASE WHEN _due>0 THEN round(100.0*_on_time/_due,1) END,
    'preventive_due',_due,'preventive_on_time',_on_time,
    'preventive_hours',_prev,'corrective_hours',_corr,
    'preventive_share_pct',CASE WHEN _prev+_corr>0 THEN round(100*_prev/(_prev+_corr),1) END,
    'closed_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.closed_at::date<@_p),
    'financially_closed_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.financially_closed_at::date<@_p),
    'failures',(SELECT coalesce(sum((x->>'failures')::integer),0) FROM jsonb_array_elements(_rel->'equipment') x),
    'mttr_hours',(SELECT round(avg((x->>'mttr_hours')::numeric),2) FROM jsonb_array_elements(_rel->'equipment') x WHERE x->>'mttr_hours' IS NOT NULL),
    'mtbf_hours',(SELECT round(avg((x->>'mtbf_hours')::numeric),2) FROM jsonb_array_elements(_rel->'equipment') x WHERE x->>'mtbf_hours' IS NOT NULL),
    'availability_pct',(SELECT round(avg((x->>'availability_pct')::numeric),2) FROM jsonb_array_elements(_rel->'equipment') x WHERE x->>'availability_pct' IS NOT NULL),
    'costs',_cost);
END $$;

-- Détail d'ordre : coûts courants (ou figés) à côté de la planification.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_extra(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'planned_end',w.planned_end,'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,'shutdown_code',s.code,
    'scheduled_operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
      FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'reschedules',coalesce((SELECT jsonb_agg(to_jsonb(r)-'tenant_id'||jsonb_build_object('reason_label',f.label) ORDER BY r.created_at)
      FROM public.eam_order_reschedules r LEFT JOIN public.eam_references f ON f.tenant_id=r.tenant_id AND f.id=r.reason_id
      WHERE r.tenant_id=w.tenant_id AND r.work_order_id=w.id),'[]'),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'||jsonb_build_object('supplier_name',p.name) ORDER BY v.description)
      FROM public.eam_work_order_services v LEFT JOIN public.suppliers p ON p.tenant_id=v.tenant_id AND p.id=v.supplier_id
      WHERE v.tenant_id=w.tenant_id AND v.work_order_id=w.id),'[]'),
    'requisitions',coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'pr_number',r.pr_number,'status',r.status))
      FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
      WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'availability',qerp_module_internal.eam_availability(w.tenant_id,w.id),
    'costs',coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(w.tenant_id,w.id))),
    'analytic_code',v.code,'analytic_name',v.name,
    'labour_entry_piece',(SELECT j.piece_number FROM public.journal_entries j WHERE j.id=w.labour_entry_id))
  FROM public.eam_work_orders w LEFT JOIN public.eam_shutdowns s ON s.tenant_id=w.tenant_id AND s.id=w.shutdown_id
  LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
  WHERE w.tenant_id=_tenant AND w.id=_id
$$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_costs','eam_read_costs',true),
 ('read_reliability','eam_read_reliability',true),
 ('read_kpis','eam_read_kpis',true),
 ('set_order_analytics','eam_set_order_analytics',false),
 ('financial_close','eam_financial_close',false),
 ('qualify_failure','eam_qualify_failure',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
