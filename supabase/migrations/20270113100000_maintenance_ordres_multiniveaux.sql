-- V462 : Maintenance après MVP, lot E4. Ordres de travail multiniveaux (ordre supérieur et sous-ordres).
-- Décisions du propriétaire (24/12/2026, D-E4-1 à 10) : nombre de niveaux paramétrable (3 par défaut, 1 = fonction
-- désactivée) ; pas de libération en cascade ; clôture technique de l'ordre supérieur refusée tant qu'un sous-ordre est
-- ouvert ; annulation refusée tant qu'un sous-ordre direct n'est ni annulé ni détaché ; clôture financière après celle de
-- tous les sous-ordres ; équipement du sous-ordre libre, recopié par défaut ; dates hors de celles de l'ordre supérieur =
-- alerte de planification ; rattachement et détachement d'un ordre existant avec motif ; arrêt recopié par défaut ; un
-- ordre préventif peut être ordre supérieur, jamais sous-ordre.
-- Les coûts restent par ordre : aucun cumul n'est stocké. Le coût de l'intervention complète est une lecture à part.

ALTER TABLE public.eam_work_orders
  ADD COLUMN parent_id uuid,
  ADD CONSTRAINT eam_work_orders_parent_fk FOREIGN KEY (tenant_id,parent_id) REFERENCES public.eam_work_orders(tenant_id,id),
  ADD CONSTRAINT eam_work_orders_parent_not_self CHECK (parent_id IS NULL OR parent_id<>id);
CREATE INDEX eam_work_orders_parent_idx ON public.eam_work_orders(tenant_id,parent_id) WHERE parent_id IS NOT NULL;

ALTER TABLE public.eam_settings
  ADD COLUMN order_max_depth integer NOT NULL DEFAULT 3,
  ADD CONSTRAINT eam_settings_order_max_depth CHECK (order_max_depth BETWEEN 1 AND 5);

-- Descendants d'un ordre, tous niveaux. La borne de niveau protège d'une boucle, que la garde interdit par ailleurs.
CREATE FUNCTION qerp_module_internal.eam_order_descendants(_tenant uuid,_id uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH RECURSIVE t(id,lvl) AS (
    SELECT w.id,1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.parent_id=_id
    UNION ALL
    SELECT w.id,t.lvl+1 FROM public.eam_work_orders w JOIN t ON w.parent_id=t.id WHERE w.tenant_id=_tenant AND t.lvl<10)
  SELECT t.id FROM t
$$;

-- Une seule modification d'arborescence à la fois par société. Sans ce verrou, deux rattachements simultanés pouvaient
-- chacun passer la garde (A sous B pendant que D passe sous A, avec B sous C et C sous D) et fermer une boucle, ou
-- s'interbloquer en verrouillant les deux mêmes ordres dans l'ordre inverse. Le verrou est pris avant tout verrou de ligne
-- par les actions, et repris par la garde pour toute autre écriture ; il tombe avec la transaction.
CREATE FUNCTION qerp_module_internal.eam_order_tree_lock(_tenant uuid) RETURNS void
LANGUAGE sql SET search_path=pg_catalog,public AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('eam_order_tree:'||_tenant::text,0))
$$;

-- Nombre de niveaux portés par un ordre : 1 sans sous-ordre.
CREATE FUNCTION qerp_module_internal.eam_order_height(_tenant uuid,_id uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH RECURSIVE t(id,lvl) AS (
    SELECT w.id,1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.parent_id=_id
    UNION ALL
    SELECT w.id,t.lvl+1 FROM public.eam_work_orders w JOIN t ON w.parent_id=t.id WHERE w.tenant_id=_tenant AND t.lvl<10)
  SELECT 1+coalesce(max(t.lvl),0)::integer FROM t
$$;

-- Niveau d'un ordre : 1 pour un ordre sans ordre supérieur.
CREATE FUNCTION qerp_module_internal.eam_order_level(_tenant uuid,_id uuid) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _cur uuid:=_id; _n integer:=0;
BEGIN
  WHILE _cur IS NOT NULL LOOP
    _n:=_n+1;
    IF _n>20 THEN RAISE EXCEPTION 'Hiérarchie d''ordres incohérente' USING ERRCODE='QG050'; END IF;
    SELECT w.parent_id INTO _cur FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_cur;
  END LOOP;
  RETURN _n;
END $$;

-- Garde du lien, quel que soit le chemin d'écriture : société, boucle, profondeur, nature et état des deux ordres.
CREATE FUNCTION qerp_module_internal.eam_guard_order_parent() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_work_orders%ROWTYPE; _max integer; _cur uuid; _n integer:=0; _height integer;
BEGIN
  IF NEW.parent_id IS NULL OR (TG_OP='UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id) THEN RETURN NEW; END IF;
  -- Les lectures qui suivent voient ainsi tout rattachement déjà validé par une autre session.
  PERFORM qerp_module_internal.eam_order_tree_lock(NEW.tenant_id);
  SELECT * INTO _p FROM public.eam_work_orders w WHERE w.tenant_id=NEW.tenant_id AND w.id=NEW.parent_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre supérieur introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _max:=(qerp_module_internal.eam_settings_of(NEW.tenant_id)->>'order_max_depth')::integer;
  IF _max<=1 THEN
    RAISE EXCEPTION 'Sous-ordres désactivés : voir « Niveaux d''ordres admis » dans les paramètres de la Maintenance' USING ERRCODE='QG050';
  END IF;
  IF NEW.order_type='preventive' OR NEW.plan_id IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % : un ordre préventif ne peut pas être un sous-ordre',NEW.number USING ERRCODE='QG050';
  END IF;
  IF NEW.status='cancelled' THEN
    RAISE EXCEPTION 'Ordre % annulé : rattachement impossible',NEW.number USING ERRCODE='QG050';
  END IF;
  IF _p.status NOT IN ('draft','released','in_progress') THEN
    RAISE EXCEPTION 'Ordre % : seul un ordre brouillon, libéré ou en cours reçoit un sous-ordre',_p.number USING ERRCODE='QG050';
  END IF;
  _cur:=NEW.parent_id;
  WHILE _cur IS NOT NULL LOOP
    _n:=_n+1;
    IF _cur=NEW.id OR _n>20 THEN
      RAISE EXCEPTION 'Ordre % : rattachement en boucle refusé (l''ordre % est déjà sous lui)',NEW.number,_p.number USING ERRCODE='QG050';
    END IF;
    SELECT w.parent_id INTO _cur FROM public.eam_work_orders w WHERE w.tenant_id=NEW.tenant_id AND w.id=_cur;
  END LOOP;
  _height:=CASE WHEN TG_OP='INSERT' THEN 1 ELSE qerp_module_internal.eam_order_height(NEW.tenant_id,NEW.id) END;
  IF _n+_height>_max THEN
    RAISE EXCEPTION 'Ordre % : % niveaux d''ordres au plus (paramètre de la Maintenance)',_p.number,_max USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_guard_order_parent BEFORE INSERT OR UPDATE OF parent_id ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_order_parent();

-- Règles de l'arborescence aux changements d'état, quel que soit le chemin : clôture technique, annulation, clôture financière.
CREATE FUNCTION qerp_module_internal.eam_guard_order_tree() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _child text;
BEGIN
  IF NEW.status='technically_closed' AND OLD.status<>'technically_closed' THEN
    SELECT min(w.number) INTO _child FROM public.eam_work_orders w
     WHERE w.tenant_id=NEW.tenant_id AND w.id IN (SELECT qerp_module_internal.eam_order_descendants(NEW.tenant_id,NEW.id))
       AND w.status IN ('draft','released','in_progress');
    IF _child IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : le sous-ordre % est encore ouvert, clôture technique impossible',NEW.number,_child USING ERRCODE='QG050';
    END IF;
  END IF;
  IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
    SELECT min(w.number) INTO _child FROM public.eam_work_orders w
     WHERE w.tenant_id=NEW.tenant_id AND w.parent_id=NEW.id AND w.status<>'cancelled';
    IF _child IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : annulez ou détachez d''abord le sous-ordre %',NEW.number,_child USING ERRCODE='QG050';
    END IF;
  END IF;
  IF NEW.financially_closed_at IS NOT NULL AND OLD.financially_closed_at IS NULL THEN
    SELECT min(w.number) INTO _child FROM public.eam_work_orders w
     WHERE w.tenant_id=NEW.tenant_id AND w.id IN (SELECT qerp_module_internal.eam_order_descendants(NEW.tenant_id,NEW.id))
       AND w.status<>'cancelled' AND w.financially_closed_at IS NULL;
    IF _child IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : clôturez d''abord financièrement le sous-ordre %',NEW.number,_child USING ERRCODE='QG050';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_guard_order_tree BEFORE UPDATE ON public.eam_work_orders
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status OR NEW.financially_closed_at IS DISTINCT FROM OLD.financially_closed_at)
  EXECUTE FUNCTION qerp_module_internal.eam_guard_order_tree();

-- Sous-ordre créé depuis son ordre supérieur. L'ordre supérieur est verrouillé d'abord : sa clôture et la création d'un
-- sous-ordre ne se croisent pas.
CREATE FUNCTION qerp_module_internal.eam_create_sub_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_work_orders%ROWTYPE; _s public.eam_shutdowns%ROWTYPE; _eq uuid; _loc uuid; _id uuid:=gen_random_uuid();
  _number text; _title text; _start date; _end date; _shut uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['parent_id','equipment_id','title','description','priority','planned_start',
    'planned_end','order_type']);
  PERFORM qerp_module_internal.eam_order_tree_lock(_tenant);
  SELECT * INTO _p FROM public.eam_work_orders w
   WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'parent_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre supérieur introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _title:=qerp_module_internal.eam_text(_data,'title',200,true);
  _eq:=coalesce(qerp_module_internal.eam_uuid(_data,'equipment_id'),_p.equipment_id);
  IF _eq=_p.equipment_id THEN
    _loc:=_p.functional_location_id;
  ELSE
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    SELECT o.functional_location_id INTO _loc FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq;
  END IF;
  _start:=CASE WHEN _data ? 'planned_start' THEN qerp_module_internal.eam_date(_data,'planned_start',NULL) ELSE _p.planned_start END;
  _end:=CASE WHEN _data ? 'planned_end' THEN qerp_module_internal.eam_date(_data,'planned_end',NULL)
             WHEN _data ? 'planned_start' THEN NULL ELSE _p.planned_end END;
  IF _start IS NULL THEN _end:=NULL; END IF;
  IF _end IS NOT NULL AND _end<_start THEN
    RAISE EXCEPTION 'La fin prévue précède le début prévu' USING ERRCODE='QG050';
  END IF;
  -- L'arrêt de l'ordre supérieur est repris quand les dates du sous-ordre tiennent dans sa fenêtre.
  IF _p.shutdown_id IS NOT NULL AND _start IS NOT NULL THEN
    SELECT * INTO _s FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant AND s.id=_p.shutdown_id;
    IF FOUND AND _s.status IN ('planned','in_progress') AND _start>=_s.start_date AND coalesce(_end,_start)<=_s.end_date THEN
      _shut:=_s.id;
    END IF;
  END IF;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
  INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,parent_id,equipment_id,functional_location_id,title,description,
    priority,planned_start,planned_end,requires_shutdown,shutdown_id,analytic_value_id,created_by,created_by_name)
  VALUES (_id,_tenant,_number,qerp_module_internal.eam_choice(_data,'order_type',ARRAY['corrective','inspection'],'corrective'),
    _p.id,_eq,_loc,_title,qerp_module_internal.eam_text(_data,'description',4000),
    qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_p.priority),
    _start,_end,_p.requires_shutdown AND _shut IS NOT NULL,_shut,
    CASE WHEN _eq=_p.equipment_id THEN _p.analytic_value_id END,auth.uid(),qerp_module_internal.eam_actor_name());
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_id,'create',
    jsonb_build_object('number',_number,'parent_number',_p.number));
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_p.id,'sub_order',jsonb_build_object('number',_number));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_id));
END $$;

-- Rattacher un ordre existant à un ordre supérieur, ou le détacher (parent_id vide). Motif obligatoire, journalisé.
CREATE FUNCTION qerp_module_internal.eam_set_order_parent(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _p public.eam_work_orders%ROWTYPE; _pid uuid; _reason text; _old text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','parent_id','reason']);
  _pid:=qerp_module_internal.eam_uuid(_data,'parent_id');
  PERFORM qerp_module_internal.eam_order_tree_lock(_tenant);
  IF _pid IS NOT NULL THEN
    SELECT * INTO _p FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_pid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre supérieur introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress','technically_closed']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF _w.financially_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % clôturé financièrement : son rattachement ne change plus',_w.number USING ERRCODE='QG050';
  END IF;
  IF _pid IS NOT DISTINCT FROM _w.parent_id THEN
    RAISE EXCEPTION 'Ordre % : rattachement inchangé',_w.number USING ERRCODE='QG050';
  END IF;
  SELECT x.number INTO _old FROM public.eam_work_orders x WHERE x.tenant_id=_tenant AND x.id=_w.parent_id;
  UPDATE public.eam_work_orders SET parent_id=_pid,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'set_parent',
    jsonb_build_object('reason',_reason,'parent_number',_p.number,'previous_parent_number',_old));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Arborescence d'un ordre : ordre supérieur, sous-ordres directs, et coût de l'intervention complète (l'ordre et tous ses
-- descendants non annulés, chacun compté une fois). Les montants suivent le droit des rapports, comme les coûts par ordre.
CREATE FUNCTION qerp_module_internal.eam_read_order_tree(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _reports boolean:=public.has_permission(auth.uid(),'maintenance.reports') IS TRUE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('id',_w.id,'level',qerp_module_internal.eam_order_level(_tenant,_w.id),
    'max_depth',(qerp_module_internal.eam_settings_of(_tenant)->>'order_max_depth')::integer,
    'parent',(SELECT jsonb_build_object('id',p.id,'number',p.number,'title',p.title,'status',p.status)
                FROM public.eam_work_orders p WHERE p.tenant_id=_tenant AND p.id=_w.parent_id),
    'children',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'number',c.number,'title',c.title,'status',c.status,
        'order_type',c.order_type,'equipment_code',e.code,'planned_start',c.planned_start,'planned_end',c.planned_end,
        'financially_closed_at',c.financially_closed_at,'version',c.version,
        'children',(SELECT count(*) FROM public.eam_work_orders g WHERE g.tenant_id=_tenant AND g.parent_id=c.id),
        'actual_total',CASE WHEN _reports THEN (coalesce(c.financial_costs,
            qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,c.id)))->>'actual_total')::numeric END)
        ORDER BY c.number)
      FROM public.eam_work_orders c JOIN public.inventory_equipment e ON e.tenant_id=c.tenant_id AND e.id=c.equipment_id
     WHERE c.tenant_id=_tenant AND c.parent_id=_w.id),'[]'),
    'descendants',(SELECT count(*) FROM qerp_module_internal.eam_order_descendants(_tenant,_w.id)),
    'open_descendants',(SELECT count(*) FROM public.eam_work_orders d WHERE d.tenant_id=_tenant
        AND d.id IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,_w.id)) AND d.status IN ('draft','released','in_progress')),
    'tree_costs',CASE WHEN _reports THEN (SELECT jsonb_build_object('orders',count(*),
          'planned_total',coalesce(sum((q.c->>'planned_total')::numeric),0),
          'actual_total',coalesce(sum((q.c->>'actual_total')::numeric),0))
        FROM (SELECT coalesce(x.financial_costs,
                qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,x.id))) AS c
                FROM public.eam_work_orders x
               WHERE x.tenant_id=_tenant AND x.status<>'cancelled'
                 AND (x.id=_w.id OR x.id IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,_w.id)))) q) END);
END $$;

-- Paramètre « niveaux d'ordres admis » : lecture et enregistrement. Le reste est celui de V461.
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
                       'labour_posting_timing',s.labour_posting_timing,'assignee_only_confirms',s.assignee_only_confirms,
                       'hr_holidays_off',s.hr_holidays_off,'block_unavailable_assignment',s.block_unavailable_assignment,
                       'warranty_check',s.warranty_check,'warranty_alert_days',s.warranty_alert_days,
                       'warranty_claim_days',s.warranty_claim_days,'warranty_claim_second_person',s.warranty_claim_second_person,
                       'order_max_depth',s.order_max_depth,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'checks_required_for_final',true,
                    'default_call_horizon_days',14,'preventive_tolerance_days',0,'post_labour_cost',false,
                    'labour_expense_account_id',NULL,'labour_absorption_account_id',NULL,
                    'availability_basis','continuous','availability_calendar_id',NULL,'availability_hours_per_day',24,
                    'baseline_approval',false,'baseline_second_person',true,'parts_consumption_account_id',NULL,
                    'over_issue_tolerance_pct',NULL,'auto_scheduling',true,'request_retention_days',90,
                    'availability_includes_failure_free',false,'analytics_required_before_issue',false,
                    'labour_posting_timing','confirmation','assignee_only_confirms',false,
                    'hr_holidays_off',true,'block_unavailable_assignment',false,
                    'warranty_check','warn','warranty_alert_days',NULL,
                    'warranty_claim_days',NULL,'warranty_claim_second_person',false,
                    'order_max_depth',3,'version',0))
$function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE s public.eam_settings%ROWTYPE; _cur jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _release boolean; _checks boolean; _horizon integer; _tolerance integer; _post boolean; _exp uuid; _abs uuid;
  _basis text; _cal uuid; _hpd numeric; _approval boolean; _second boolean; _parts uuid;
  _over numeric; _auto boolean; _retention integer; _free boolean; _analytics boolean; _timing text; _assignee boolean; _holidays boolean; _block boolean;
  _wcheck text; _wdays numeric; _cdays numeric; _csecond boolean; _depth numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','assignee_only_confirms','hr_holidays_off','block_unavailable_assignment','warranty_check','warranty_alert_days','warranty_claim_days','warranty_claim_second_person','order_max_depth','expected_version']);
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
  _holidays:=qerp_module_internal.eam_bool(_data,'hr_holidays_off',(_cur->>'hr_holidays_off')::boolean);
  _block:=qerp_module_internal.eam_bool(_data,'block_unavailable_assignment',(_cur->>'block_unavailable_assignment')::boolean);
  _wcheck:=qerp_module_internal.eam_choice(_data,'warranty_check',ARRAY['off','warn','reason'],_cur->>'warranty_check');
  -- Clé présente et vide = aucune alerte ; clé absente = valeur actuelle.
  _wdays:=CASE WHEN _data ? 'warranty_alert_days' THEN qerp_module_internal.eam_number(_data,'warranty_alert_days')
    ELSE (_cur->>'warranty_alert_days')::numeric END;
  IF _wdays IS NOT NULL AND (_wdays<>trunc(_wdays) OR _wdays NOT BETWEEN 1 AND 3650) THEN
    RAISE EXCEPTION 'Alerte de fin de garantie : entre 1 et 3650 jours entiers (vide = aucune alerte)' USING ERRCODE='QG050';
  END IF;
  -- Clé présente et vide = aucun délai de réclamation suivi ; clé absente = valeur actuelle.
  _cdays:=CASE WHEN _data ? 'warranty_claim_days' THEN qerp_module_internal.eam_number(_data,'warranty_claim_days')
    ELSE (_cur->>'warranty_claim_days')::numeric END;
  IF _cdays IS NOT NULL AND (_cdays<>trunc(_cdays) OR _cdays NOT BETWEEN 1 AND 3650) THEN
    RAISE EXCEPTION 'Délai de réclamation de garantie : entre 1 et 3650 jours entiers (vide = aucun délai)' USING ERRCODE='QG050';
  END IF;
  _csecond:=qerp_module_internal.eam_bool(_data,'warranty_claim_second_person',(_cur->>'warranty_claim_second_person')::boolean);
  _depth:=coalesce(qerp_module_internal.eam_number(_data,'order_max_depth'),(_cur->>'order_max_depth')::numeric);
  IF _depth<>trunc(_depth) OR _depth NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Niveaux d''ordres admis : entre 1 et 5 (1 = sous-ordres désactivés)' USING ERRCODE='QG050';
  END IF;
  -- Réduire le nombre de niveaux ne défait aucune arborescence : il faut d'abord détacher les ordres trop profonds.
  IF EXISTS (SELECT 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.parent_id IS NOT NULL
              AND w.status IN ('draft','released','in_progress')
              AND qerp_module_internal.eam_order_level(_tenant,w.id)>_depth) THEN
    RAISE EXCEPTION 'Niveaux d''ordres admis : des sous-ordres ouverts dépassent % niveau(x), détachez-les d''abord',_depth USING ERRCODE='QG050';
  END IF;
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
      hr_holidays_off=_holidays,block_unavailable_assignment=_block,warranty_check=_wcheck,warranty_alert_days=_wdays,
      warranty_claim_days=_cdays,warranty_claim_second_person=_csecond,order_max_depth=_depth,
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,assignee_only_confirms,hr_holidays_off,block_unavailable_assignment,warranty_check,warranty_alert_days,warranty_claim_days,warranty_claim_second_person,order_max_depth,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,_assignee,_holidays,_block,_wcheck,_wdays,_cdays,_csecond,_depth,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $function$;

-- Liste des ordres : numéro de l'ordre supérieur et nombre de sous-ordres directs. Le reste est celui de V403.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_orders(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _status text[]; _search text; _from date; _to date; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['draft','released','in_progress','technically_closed','cancelled']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT w.id,w.created_at FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
     WHERE w.tenant_id=_tenant AND (_status IS NULL OR w.status=ANY(_status))
       AND (_from IS NULL OR w.created_at::date>=_from) AND (_to IS NULL OR w.created_at::date<=_to)
       AND (_search IS NULL OR w.number ILIKE '%'||_search||'%' OR w.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%')),
  page AS (SELECT f.id FROM f ORDER BY f.created_at DESC,f.id LIMIT _limit),
  c AS (SELECT c.work_order_id,sum(c.hours) AS h FROM public.eam_confirmations c JOIN page p ON p.id=c.work_order_id
         WHERE c.tenant_id=_tenant GROUP BY 1),
  o AS (SELECT o.work_order_id,sum(o.planned_hours) AS h FROM public.eam_work_order_operations o JOIN page p ON p.id=o.work_order_id
         WHERE o.tenant_id=_tenant GROUP BY 1),
  m AS (SELECT m.work_order_id,sum(m.issued_value-m.returned_value) AS v FROM public.eam_work_order_materials m JOIN page p ON p.id=m.work_order_id
         WHERE m.tenant_id=_tenant GROUP BY 1)
  SELECT (SELECT count(*) FROM f),
    coalesce((SELECT jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
        'notification_number',n.number,
        'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
        'children',(SELECT count(*) FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.parent_id=w.id),
        'actual_hours',coalesce(c.h,0),'planned_hours',coalesce(o.h,0),'parts_value',coalesce(m.v,0))
      ORDER BY w.created_at DESC,w.id)
    FROM page p JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=p.id
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
    LEFT JOIN c ON c.work_order_id=w.id LEFT JOIN o ON o.work_order_id=w.id LEFT JOIN m ON m.work_order_id=w.id),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('orders',_rows,'total',_total,'limit',_limit);
END $$;

-- Planification : ordre supérieur rendu avec l'ordre ; un ordre et ses sous-ordres ne sont plus en conflit d'équipement ;
-- nouveau conflit « outside_parent » quand les dates d'un sous-ordre sortent de celles de son ordre supérieur.
-- Le reste est celui de V268.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _from date; _to date; _orders jsonb; _load jsonb; _conflicts jsonb:='[]';
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to','baseline_id']);
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE-7);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+41);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  -- Ordres ouverts : carnet (sans date) et planifiés dans la fenêtre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'priority',w.priority,'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
      'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
      'version',w.version,'parent_id',w.parent_id,
      'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'seq',o.seq,'description',o.description,'planned_hours',o.planned_hours,
          'work_center_id',o.work_center_id,'work_center_code',c.code,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
        FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
        WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
      'baseline_start',b.planned_start,'baseline_end',b.planned_end) ORDER BY w.planned_start NULLS FIRST,w.priority DESC,w.number),'[]')
    INTO _orders
    FROM public.eam_work_orders w
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_baseline_items b ON b.tenant_id=w.tenant_id AND b.work_order_id=w.id
      AND b.baseline_id=qerp_module_internal.eam_uuid(_data,'baseline_id')
   WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
     AND (w.planned_start IS NULL OR (w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from));
  -- Capacité et charge par poste et par jour.
  SELECT coalesce(jsonb_agg(jsonb_build_object('work_center_id',c.id,'code',c.code,'name',c.name,'days',
      (SELECT jsonb_agg(jsonb_build_object('day',d::date,'capacity',qerp_module_internal.eam_capacity(c,d::date),
          'load',coalesce((SELECT sum(o.planned_hours) FROM public.eam_work_order_operations o JOIN public.eam_work_orders w
            ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id WHERE o.tenant_id=c.tenant_id AND o.work_center_id=c.id
            AND o.scheduled_on=d::date AND w.status IN ('draft','released','in_progress')),0)) ORDER BY d)
        FROM generate_series(_from,_to,interval '1 day') d)) ORDER BY c.code),'[]')
    INTO _load FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.active;
  -- Conflits.
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','overload','work_center_code',x->>'code','day',d->>'day',
      'capacity',(d->>'capacity')::numeric,'load',(d->>'load')::numeric))
    FROM jsonb_array_elements(_load) x, jsonb_array_elements(x->'days') d WHERE (d->>'load')::numeric>(d->>'capacity')::numeric),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_window','order_number',w.number,'operation',o.seq,'day',o.scheduled_on))
    FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _from AND _to AND w.status IN ('draft','released','in_progress')
      AND (w.planned_start IS NULL OR o.scheduled_on<w.planned_start OR o.scheduled_on>coalesce(w.planned_end,w.planned_start))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','equipment_overlap','equipment_code',e.code,
      'order_number',a.number,'other_number',b.number))
    FROM public.eam_work_orders a JOIN public.eam_work_orders b ON b.tenant_id=a.tenant_id AND b.equipment_id=a.equipment_id AND b.number>a.number
    JOIN public.inventory_equipment e ON e.tenant_id=a.tenant_id AND e.id=a.equipment_id
    WHERE a.tenant_id=_tenant AND a.status IN ('draft','released','in_progress') AND b.status IN ('draft','released','in_progress')
      AND a.planned_start IS NOT NULL AND b.planned_start IS NOT NULL
      AND a.planned_start<=coalesce(b.planned_end,b.planned_start) AND b.planned_start<=coalesce(a.planned_end,a.planned_start)
      AND a.planned_start<=_to AND coalesce(a.planned_end,a.planned_start)>=_from
      -- Un ordre supérieur et ses sous-ordres se recouvrent par construction : ce n'est pas un conflit.
      AND b.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,a.id))
      AND a.id NOT IN (SELECT qerp_module_internal.eam_order_descendants(_tenant,b.id))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_parent','order_number',w.number,
      'other_number',p.number))
    FROM public.eam_work_orders w JOIN public.eam_work_orders p ON p.tenant_id=w.tenant_id AND p.id=w.parent_id
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND p.status IN ('draft','released','in_progress')
      AND w.planned_start IS NOT NULL AND p.planned_start IS NOT NULL
      AND (w.planned_start<p.planned_start OR coalesce(w.planned_end,w.planned_start)>coalesce(p.planned_end,p.planned_start))
      AND w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','shutdown_missing','order_number',w.number))
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.requires_shutdown AND w.shutdown_id IS NULL
      AND w.status IN ('draft','released','in_progress')),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','material_shortage','order_number',w.number,
      'item_code',x->>'item_code','shortage',(x->>'shortage')::numeric,'residual',(x->>'residual')::numeric))
    FROM public.eam_work_orders w, jsonb_array_elements(qerp_module_internal.eam_availability(w.tenant_id,w.id)) x
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND w.planned_start BETWEEN _from AND _to
      AND (x->>'shortage')::numeric>0),'[]');
  RETURN jsonb_build_object('from',_from,'to',_to,'orders',_orders,'work_centers',_load,'conflicts',_conflicts,
    'shutdowns',coalesce((SELECT jsonb_agg(to_jsonb(s)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=s.tenant_id AND w.shutdown_id=s.id AND w.status<>'cancelled'))
        ORDER BY s.start_date) FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant),'[]'),
    'calendars',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('exceptions',
        coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.day) FROM public.eam_calendar_days d WHERE d.calendar_id=c.id),'[]'))
        ORDER BY c.code) FROM public.eam_calendars c WHERE c.tenant_id=_tenant),'[]'),
    'baselines',coalesce((SELECT jsonb_agg(to_jsonb(b)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_baseline_items i WHERE i.baseline_id=b.id)) ORDER BY b.created_at DESC)
        FROM public.eam_baselines b WHERE b.tenant_id=_tenant),'[]'));
END $$;

-- Coûts par ordre : numéro de l'ordre supérieur rendu pour l'export. Aucun cumul. Le reste est celui de V461.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_costs(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _p daterange; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'equipment_code',e.code,'equipment_name',e.name,'analytic_value_id',w.analytic_value_id,'analytic_code',v.code,'analytic_name',v.name,
      'financially_closed_at',w.financially_closed_at,'created_at',w.created_at,'parent_id',w.parent_id,
      'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id))
      ||coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(_tenant,w.id)))
      ||jsonb_build_object('warranty_granted',r.granted,'warranty_recovered',r.recovered)
      ORDER BY w.created_at DESC),'[]') INTO _rows
    FROM public.eam_work_orders w JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(l.granted_amount),0) AS granted,
        coalesce(sum(l.granted_amount) FILTER (WHERE c.status='settled'),0) AS recovered
      FROM public.eam_warranty_claims c JOIN public.eam_warranty_claim_lines l ON l.tenant_id=c.tenant_id AND l.claim_id=c.id
     WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id AND c.status IN ('accepted','partial','settled')) r
   WHERE w.tenant_id=_tenant AND w.status<>'cancelled' AND w.created_at::date<@_p;
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'orders',_rows);
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_order_tree','eam_read_order_tree',true),
  ('create_sub_order','eam_create_sub_order',false),
  ('set_order_parent','eam_set_order_parent',false);

SELECT public.install_tenant_isolation_triggers();

-- Comme V436 à V461 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
