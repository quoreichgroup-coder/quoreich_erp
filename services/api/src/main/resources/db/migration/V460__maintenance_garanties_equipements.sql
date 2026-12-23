-- V460 : Maintenance après MVP, lot E3a. Garanties fournisseur des équipements et contrôle de garantie.
-- Décisions du propriétaire (23/12/2026) : E3a seul (la réclamation suivra en E3b) ; la date de fin de garantie des
-- Immobilisations n'est pas recopiée, elle est seulement montrée tant qu'aucune garantie n'est saisie ; le contrôle
-- avertit par défaut et un paramètre société peut exiger un motif à la libération d'un ordre ; garantie au compteur sur un
-- point de mesure existant ; lot fait sur l'équipement seul, avant les composants réparables.
-- Côté reçu seulement (constructeur, fournisseur, prestataire) : la garantie donnée à un client n'est pas traitée.
-- Sans garantie saisie, rien ne change : aucun bandeau, aucune exigence à la libération.

ALTER TABLE public.eam_settings
  ADD COLUMN warranty_check text NOT NULL DEFAULT 'warn' CHECK (warranty_check IN ('off','warn','reason')),
  -- Vide = aucune alerte avant l'échéance : aucun délai n'est imposé à la société.
  ADD COLUMN warranty_alert_days integer CHECK (warranty_alert_days BETWEEN 1 AND 3650);

ALTER TABLE public.eam_work_orders
  ADD COLUMN warranty_reason text CHECK (warranty_reason IS NULL OR (btrim(warranty_reason)<>'' AND length(warranty_reason)<=500));

-- Une garantie reçue pour un équipement. Elle prend fin à la date de fin ou, si un compteur est suivi, dès que le relevé
-- cumulé du point de mesure atteint la valeur de fin : le premier terme atteint l'emporte.
CREATE TABLE public.eam_warranties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('manufacturer','supplier','contractor')),
  supplier_id uuid REFERENCES public.suppliers(id),
  guarantor text CHECK (guarantor IS NULL OR (btrim(guarantor)<>'' AND length(guarantor)<=200)),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  point_id uuid,
  counter_limit numeric CHECK (counter_limit IS NULL OR counter_limit>0),
  coverage text NOT NULL DEFAULT 'both' CHECK (coverage IN ('parts','labour','both')),
  contract_ref text CHECK (contract_ref IS NULL OR (btrim(contract_ref)<>'' AND length(contract_ref)<=100)),
  note text CHECK (note IS NULL OR length(note)<=1000),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK (ends_on>=starts_on),
  CHECK (supplier_id IS NOT NULL OR guarantor IS NOT NULL),
  CHECK ((point_id IS NULL)=(counter_limit IS NULL)),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.eam_measuring_points(tenant_id,id)
);
CREATE INDEX eam_warranties_equipment ON public.eam_warranties(tenant_id,equipment_id,ends_on);
CREATE INDEX eam_warranties_supplier ON public.eam_warranties(supplier_id) WHERE supplier_id IS NOT NULL;
CREATE INDEX eam_warranties_point ON public.eam_warranties(tenant_id,point_id) WHERE point_id IS NOT NULL;

ALTER TABLE public.eam_warranties ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eam_warranties FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.eam_warranties TO authenticated;
CREATE POLICY "Lecture société" ON public.eam_warranties FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_warranties AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_warranties AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_warranties AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_warranties AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_warranties AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.can_access_alert_module('Maintenance')));

ALTER TABLE public.eam_events DROP CONSTRAINT IF EXISTS eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type = ANY (ARRAY['notification','work_order',
  'object','location','reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point',
  'alert','shutdown','baseline','calendar','cost','reliability','crew','rotation','warranty']));

-- État d'une garantie un jour donné, toujours calculé, jamais saisi.
-- inactive (désactivée), upcoming (pas commencée), expired_date, expired_counter (relevé cumulé au terme ou au-delà), active.
-- Le compteur est lu au dernier relevé non annulé : sans relevé, seul le terme en date compte.
CREATE FUNCTION qerp_module_internal.eam_warranty_state(_w public.eam_warranties,_day date) RETURNS text
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _m public.eam_measurements%ROWTYPE;
BEGIN
  IF NOT _w.active THEN RETURN 'inactive'; END IF;
  IF _day<_w.starts_on THEN RETURN 'upcoming'; END IF;
  IF _day>_w.ends_on THEN RETURN 'expired_date'; END IF;
  IF _w.point_id IS NOT NULL THEN
    _m:=qerp_module_internal.eam_last_measurement(_w.tenant_id,_w.point_id);
    IF coalesce(_m.total_value,_m.value)>=_w.counter_limit THEN RETURN 'expired_counter'; END IF;
  END IF;
  RETURN 'active';
END $function$;

-- Nom du garant : le fournisseur de la société, sinon le nom saisi (constructeur sans fiche fournisseur).
CREATE FUNCTION qerp_module_internal.eam_warranty_guarantor(_w public.eam_warranties) RETURNS text
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT coalesce((SELECT s.name FROM public.suppliers s WHERE s.tenant_id=_w.tenant_id AND s.id=_w.supplier_id),_w.guarantor)
$function$;

-- Garanties en cours d'un équipement un jour donné, pour le contrôle et ses messages.
CREATE FUNCTION qerp_module_internal.eam_active_warranties(_tenant uuid,_equipment uuid,_day date) RETURNS SETOF public.eam_warranties
 LANGUAGE sql STABLE SET search_path TO 'pg_catalog','public' AS $function$
  SELECT w.* FROM public.eam_warranties w
   WHERE w.tenant_id=_tenant AND w.equipment_id=_equipment AND qerp_module_internal.eam_warranty_state(w,_day)='active'
   ORDER BY w.ends_on,w.id
$function$;

CREATE FUNCTION qerp_module_internal.eam_save_warranty(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _id uuid; _row public.eam_warranties%ROWTYPE; _equipment uuid; _kind text; _supplier uuid; _guarantor text;
  _from date; _to date; _point uuid; _limit numeric; _coverage text; _ref text; _note text; _active boolean; _p public.eam_measuring_points%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','equipment_id','kind','supplier_id','guarantor','starts_on',
    'ends_on','point_id','counter_limit','coverage','contract_ref','note','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _row FROM public.eam_warranties w WHERE w.tenant_id=_tenant AND w.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Garantie introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'equipment_id' AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _row.equipment_id THEN
      RAISE EXCEPTION 'L''équipement d''une garantie ne change pas : désactivez-la et créez-en une autre' USING ERRCODE='QG050';
    END IF;
    _equipment:=_row.equipment_id;
  ELSE
    _equipment:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_equipment;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  -- Clé présente et vide = valeur effacée ; clé absente = valeur actuelle.
  _kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['manufacturer','supplier','contractor'],_row.kind);
  IF _kind IS NULL THEN RAISE EXCEPTION 'Type de garantie requis' USING ERRCODE='22023'; END IF;
  _supplier:=CASE WHEN _data ? 'supplier_id' THEN qerp_module_internal.eam_uuid(_data,'supplier_id') ELSE _row.supplier_id END;
  _guarantor:=CASE WHEN _data ? 'guarantor' THEN qerp_module_internal.eam_text(_data,'guarantor',200) ELSE _row.guarantor END;
  IF _supplier IS NOT NULL AND _supplier IS DISTINCT FROM _row.supplier_id THEN
    PERFORM 1 FROM public.suppliers s WHERE s.tenant_id=_tenant AND s.id=_supplier;
    IF NOT FOUND THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  IF _kind<>'manufacturer' AND _supplier IS NULL THEN
    RAISE EXCEPTION 'Fournisseur requis pour une garantie de fournisseur ou de prestataire' USING ERRCODE='QG050';
  END IF;
  IF _supplier IS NULL AND _guarantor IS NULL THEN
    RAISE EXCEPTION 'Garantie du constructeur : choisissez un fournisseur ou saisissez le nom du constructeur' USING ERRCODE='QG050';
  END IF;
  _from:=qerp_module_internal.eam_date(_data,'starts_on',_row.starts_on);
  _to:=qerp_module_internal.eam_date(_data,'ends_on',_row.ends_on);
  IF _from IS NULL OR _to IS NULL THEN RAISE EXCEPTION 'Début et fin de garantie requis' USING ERRCODE='22023'; END IF;
  IF _to<_from THEN RAISE EXCEPTION 'La fin de garantie ne précède pas son début' USING ERRCODE='QG050'; END IF;
  _point:=CASE WHEN _data ? 'point_id' THEN qerp_module_internal.eam_uuid(_data,'point_id') ELSE _row.point_id END;
  _limit:=CASE WHEN _data ? 'counter_limit' THEN qerp_module_internal.eam_number(_data,'counter_limit') ELSE _row.counter_limit END;
  IF (_point IS NULL)<>(_limit IS NULL) THEN
    RAISE EXCEPTION 'Garantie au compteur : le compteur et sa valeur de fin vont ensemble' USING ERRCODE='QG050';
  END IF;
  IF _point IS NOT NULL THEN
    IF _limit<=0 THEN RAISE EXCEPTION 'Valeur de fin au compteur : plus de 0' USING ERRCODE='QG050'; END IF;
    SELECT * INTO _p FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.id=_point;
    IF NOT FOUND OR _p.equipment_id<>_equipment THEN
      RAISE EXCEPTION 'Compteur étranger à cet équipement' USING ERRCODE='QG050';
    END IF;
    IF _p.kind<>'counter' THEN RAISE EXCEPTION 'Le point % est une mesure, pas un compteur',_p.code USING ERRCODE='QG050'; END IF;
    IF NOT _p.active AND _point IS DISTINCT FROM _row.point_id THEN
      RAISE EXCEPTION 'Le compteur % est inactif',_p.code USING ERRCODE='QG050';
    END IF;
  END IF;
  _coverage:=qerp_module_internal.eam_choice(_data,'coverage',ARRAY['parts','labour','both'],coalesce(_row.coverage,'both'));
  _ref:=CASE WHEN _data ? 'contract_ref' THEN qerp_module_internal.eam_text(_data,'contract_ref',100) ELSE _row.contract_ref END;
  _note:=CASE WHEN _data ? 'note' THEN qerp_module_internal.eam_text(_data,'note',1000) ELSE _row.note END;
  _active:=qerp_module_internal.eam_bool(_data,'active',coalesce(_row.active,true));
  -- Deux garanties actives du même type ne se chevauchent pas sur un équipement : le contrôle doit désigner un seul garant par type.
  -- Verrou par équipement, tenu jusqu'à la fin de la transaction : deux saisies simultanées ne passent pas toutes les deux le contrôle.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam_warranty:'||_equipment::text,0));
  IF _active AND EXISTS (SELECT 1 FROM public.eam_warranties w WHERE w.tenant_id=_tenant AND w.equipment_id=_equipment AND w.kind=_kind
       AND w.active AND w.id IS DISTINCT FROM _id AND w.starts_on<=_to AND w.ends_on>=_from) THEN
    RAISE EXCEPTION 'Une garantie active du même type couvre déjà cet équipement sur cette période' USING ERRCODE='QG050';
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_warranties(tenant_id,equipment_id,kind,supplier_id,guarantor,starts_on,ends_on,point_id,counter_limit,
      coverage,contract_ref,note,active)
    VALUES (_tenant,_equipment,_kind,_supplier,_guarantor,_from,_to,_point,_limit,_coverage,_ref,_note,_active) RETURNING * INTO _row;
  ELSE
    UPDATE public.eam_warranties SET kind=_kind,supplier_id=_supplier,guarantor=_guarantor,starts_on=_from,ends_on=_to,point_id=_point,
      counter_limit=_limit,coverage=_coverage,contract_ref=_ref,note=_note,active=_active,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'warranty',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('equipment_id',_row.equipment_id,'kind',_row.kind,'supplier_id',_row.supplier_id,'starts_on',_row.starts_on,
      'ends_on',_row.ends_on,'counter_limit',_row.counter_limit,'active',_row.active));
  RETURN jsonb_build_object('warranty',to_jsonb(_row)-'tenant_id'||jsonb_build_object(
    'state',qerp_module_internal.eam_warranty_state(_row,current_date)));
END $function$;

-- Garanties, avec leur état du jour. Ouvert à tout membre de la maintenance : celui qui déclare une anomalie doit voir
-- que l'équipement est sous garantie. Les listes de choix (équipements, fournisseurs, compteurs) ne sont renvoyées
-- qu'à qui peut saisir une garantie.
CREATE FUNCTION qerp_module_internal.eam_read_warranties(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _equipment uuid; _today date:=current_date; _settings jsonb:=qerp_module_internal.eam_settings_of(_tenant);
  _days integer:=(_settings->>'warranty_alert_days')::integer; _edit boolean; _asset date;
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.master_data','maintenance.notify','maintenance.plan',
       'maintenance.release','maintenance.execute','maintenance.close','maintenance.engineering','maintenance.preventive',
       'maintenance.measure','maintenance.reports','maintenance.settings']) THEN
    RAISE EXCEPTION 'Droit de maintenance requis' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','options']);
  _equipment:=qerp_module_internal.eam_uuid(_data,'equipment_id');
  IF _equipment IS NOT NULL THEN
    PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_equipment;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    -- Date connue des Immobilisations : simple information, jamais recopiée.
    SELECT a.warranty_expiry INTO _asset FROM public.inventory_equipment e JOIN public.assets a ON a.tenant_id=e.tenant_id AND a.id=e.asset_id
     WHERE e.tenant_id=_tenant AND e.id=_equipment;
  END IF;
  _edit:=qerp_module_internal.eam_bool(_data,'options',false)
    AND qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.master_data']);
  RETURN jsonb_build_object('today',_today,'check',_settings->>'warranty_check','alert_days',_days,
    'asset_warranty_expiry',_asset,
    'warranties',coalesce((SELECT jsonb_agg(x.item ORDER BY x.rank,x.ends_on,x.code,x.id) FROM (
      SELECT w.ends_on,e.code,w.id,
        CASE s.state WHEN 'active' THEN 0 WHEN 'upcoming' THEN 1 WHEN 'inactive' THEN 3 ELSE 2 END AS rank,
        to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
          'guarantor_name',qerp_module_internal.eam_warranty_guarantor(w),
          'point_code',p.code,'point_label',p.label,'unit',p.unit,
          'reading',coalesce(m.total_value,m.value),'reading_at',m.reading_at,
          'state',s.state,'days_left',CASE WHEN s.state='active' THEN w.ends_on-_today END,
          'expiring',s.state='active' AND _days IS NOT NULL AND w.ends_on-_today<=_days) AS item
      FROM public.eam_warranties w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
      LEFT JOIN public.eam_measuring_points p ON p.tenant_id=w.tenant_id AND p.id=w.point_id
      LEFT JOIN LATERAL qerp_module_internal.eam_last_measurement(w.tenant_id,w.point_id) m ON w.point_id IS NOT NULL
      CROSS JOIN LATERAL (SELECT qerp_module_internal.eam_warranty_state(w,_today) AS state) s
      WHERE w.tenant_id=_tenant AND (_equipment IS NULL OR w.equipment_id=_equipment)) x),'[]'::jsonb))
    ||CASE WHEN _edit THEN jsonb_build_object(
      'equipment',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'code',e.code,'name',e.name) ORDER BY upper(e.code))
         FROM public.inventory_equipment e LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
        WHERE e.tenant_id=_tenant AND o.technical_status IS DISTINCT FROM 'decommissioned'),'[]'::jsonb),
      'suppliers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name) ORDER BY lower(s.name),s.id)
         FROM public.suppliers s WHERE s.tenant_id=_tenant),'[]'::jsonb),
      'counters',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'equipment_id',p.equipment_id,'code',p.code,'label',p.label,
           'unit',p.unit) ORDER BY upper(p.code))
         FROM public.eam_measuring_points p WHERE p.tenant_id=_tenant AND p.kind='counter' AND p.active),'[]'::jsonb))
      ELSE '{}'::jsonb END;
END $function$;

-- Libération : si la société exige un motif, un ordre sur un équipement sous garantie n'est libéré qu'avec ce motif
-- (intervenir soi-même peut faire tomber la garantie). Le motif reste sur l'ordre. Le reste de la fonction est celui de V265.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_release_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _g public.eam_warranties%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.release');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','warranty_reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'release_second_person')::boolean AND _w.plan_id IS NULL
     AND _w.created_by=auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''auteur de l''ordre % ne peut pas le libérer',_w.number USING ERRCODE='QG050';
  END IF;
  PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % sans opération : préparez au moins une opération',_w.number USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'warranty_reason',500);
  IF _w.equipment_id IS NOT NULL THEN
    SELECT * INTO _g FROM qerp_module_internal.eam_active_warranties(_tenant,_w.equipment_id,current_date) LIMIT 1;
  END IF;
  IF _g.id IS NULL THEN
    -- Sans garantie en cours, aucun motif n'est gardé : il n'aurait pas de sens sur l'ordre.
    _reason:=NULL;
  ELSIF _reason IS NULL AND qerp_module_internal.eam_settings_of(_tenant)->>'warranty_check'='reason' THEN
    RAISE EXCEPTION 'Équipement sous garantie (%, jusqu''au %) : saisissez le motif de l''intervention pour libérer l''ordre %',
      qerp_module_internal.eam_warranty_guarantor(_g),to_char(_g.ends_on,'DD/MM/YYYY'),_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET status='released',released_by=auth.uid(),released_at=now(),warranty_reason=_reason,
    version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'release',
    CASE WHEN _g.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('warranty_id',_g.id,'warranty_reason',_reason) END);
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

-- Paramètres : contrôle de garantie (désactivé, avertir, motif exigé) et délai d'alerte avant l'échéance (vide = aucune alerte).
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
                       'warranty_check',s.warranty_check,'warranty_alert_days',s.warranty_alert_days,'version',s.version)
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
                    'warranty_check','warn','warranty_alert_days',NULL,'version',0))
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
  _wcheck text; _wdays numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','checks_required_for_final','default_call_horizon_days',
    'preventive_tolerance_days','post_labour_cost','labour_expense_account_id','labour_absorption_account_id',
    'availability_basis','availability_calendar_id','availability_hours_per_day','baseline_approval','baseline_second_person',
    'parts_consumption_account_id','over_issue_tolerance_pct','auto_scheduling','request_retention_days',
    'availability_includes_failure_free','analytics_required_before_issue','labour_posting_timing','assignee_only_confirms','hr_holidays_off','block_unavailable_assignment','warranty_check','warranty_alert_days','expected_version']);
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
      version=version+1,updated_at=now(),updated_by=auth.uid() WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,checks_required_for_final,default_call_horizon_days,
      preventive_tolerance_days,post_labour_cost,labour_expense_account_id,labour_absorption_account_id,availability_basis,
      availability_calendar_id,availability_hours_per_day,baseline_approval,baseline_second_person,parts_consumption_account_id,
      over_issue_tolerance_pct,auto_scheduling,request_retention_days,availability_includes_failure_free,analytics_required_before_issue,
      labour_posting_timing,assignee_only_confirms,hr_holidays_off,block_unavailable_assignment,warranty_check,warranty_alert_days,updated_by)
    VALUES (_tenant,_release,_checks,_horizon,_tolerance,_post,_exp,_abs,_basis,_cal,_hpd,_approval,_second,_parts,
      _over,_auto,_retention,_free,_analytics,_timing,_assignee,_holidays,_block,_wcheck,_wdays,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',_data-'expected_version');
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('save_warranty','eam_save_warranty',false),
  ('read_warranties','eam_read_warranties',true);

SELECT public.install_tenant_isolation_triggers();

-- Comme V436 à V443 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
