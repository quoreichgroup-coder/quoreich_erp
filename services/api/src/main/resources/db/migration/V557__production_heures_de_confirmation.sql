-- V557 : Production, heures de confirmation (audit du 28/12/2026, lot 5 : liens avec les Arrêts, D30).
--
--   heures      début et fin facultatifs, saisis à l'heure du site ; `minutes` reste seule à valoriser l'activité ;
--   réglage     confirmation_times_required, arrêté par défaut ;
--   préparation figée sur l'opération de l'ordre : planned_minutes la contient, la marche est la différence ;
--   lecture     deux fonctions internes pour les Arrêts. Production ne calcule aucun taux ;
--   index       confirmations par ordre.

-- ─── 1. Données ───
ALTER TABLE public.production_order_confirmations
 ADD COLUMN started_at timestamptz, ADD COLUMN ended_at timestamptz,
 ADD CONSTRAINT production_order_confirmations_times CHECK ((started_at IS NULL)=(ended_at IS NULL) AND ended_at>started_at);
CREATE INDEX production_order_confirmations_order ON public.production_order_confirmations(tenant_id,order_id);
CREATE INDEX production_order_confirmations_period ON public.production_order_confirmations(tenant_id,ended_at) WHERE ended_at IS NOT NULL;

ALTER TABLE public.production_settings ADD COLUMN confirmation_times_required boolean NOT NULL DEFAULT false;

ALTER TABLE public.production_order_operations ADD COLUMN setup_minutes numeric CHECK (setup_minutes>=0);
COMMENT ON COLUMN public.production_order_operations.setup_minutes IS
 'Préparation prévue, comprise dans planned_minutes ; la marche est planned_minutes - setup_minutes. NULL : gamme d''origine introuvable (V557).';
-- Ordres existants : la gamme d'une version approuvée ne change plus.
UPDATE public.production_order_operations x SET setup_minutes=ro.setup_minutes
FROM public.production_orders o JOIN public.production_versions v ON v.tenant_id=o.tenant_id AND v.id=o.version_id
 JOIN public.production_routing_operations ro ON ro.tenant_id=v.tenant_id AND ro.routing_id=v.routing_id
WHERE x.tenant_id=o.tenant_id AND x.order_id=o.id AND ro.position=x.position;

-- ─── 2. Heure du site → instant ───
CREATE FUNCTION qerp_module_internal.pp_site_instant(_timezone text,_value jsonb,_label text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
BEGIN
 IF _value IS NULL OR jsonb_typeof(_value)='null' THEN RETURN NULL; END IF;
 IF jsonb_typeof(_value)<>'string' OR (_value#>>'{}') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$' THEN
  RAISE EXCEPTION '% : date et heure requises',_label USING ERRCODE='22023'; END IF;
 RETURN (_value#>>'{}')::timestamp AT TIME ZONE _timezone;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
 RAISE EXCEPTION '% : date et heure requises',_label USING ERRCODE='22023';
END $fn$;

-- ─── 3. Confirmer avec des heures ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$'minutes','final','issue_remaining','receive'];$o$,
$n$'minutes','final','issue_remaining','receive','started_at','ended_at'];$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$ s public.production_settings; prior public.production_order_requests;$o$,
$n$ s public.production_settings; prior public.production_order_requests; site_zone text; from_time timestamptz; to_time timestamptz;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$    'settings',jsonb_build_object($o$,$n$    'settings',jsonb_build_object('confirmation_times_required',s.confirmation_times_required,$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  IF yield_q=0 AND scrap_q=0 AND minutes=0 AND NOT is_final THEN RAISE EXCEPTION 'Confirmation vide' USING ERRCODE='22023'; END IF;$o$,
$n$  IF yield_q=0 AND scrap_q=0 AND minutes=0 AND NOT is_final THEN RAISE EXCEPTION 'Confirmation vide' USING ERRCODE='22023'; END IF;
  -- Heures (V557) : facultatives, à l'heure du site. Elles situent le travail ; les minutes seules le valorisent.
  SELECT z.timezone INTO STRICT site_zone FROM public.core_sites z WHERE z.tenant_id=t AND z.id=o.site_id;
  from_time:=qerp_module_internal.pp_site_instant(site_zone,_data->'started_at','Début du travail');
  to_time:=qerp_module_internal.pp_site_instant(site_zone,_data->'ended_at','Fin du travail');
  IF (from_time IS NULL)<>(to_time IS NULL) THEN
   RAISE EXCEPTION 'Heures de début et de fin : les deux, ou aucune' USING ERRCODE='22023'; END IF;
  IF from_time IS NULL AND s.confirmation_times_required AND yield_q+scrap_q+minutes>0 THEN
   RAISE EXCEPTION 'Heures de début et de fin requises. Réglage : Production → Paramètres' USING ERRCODE='22023'; END IF;
  IF to_time<=from_time THEN RAISE EXCEPTION 'La fin du travail doit suivre le début' USING ERRCODE='22023'; END IF;
  IF to_time>now() AND NOT s.allow_future_dates THEN
   RAISE EXCEPTION 'Fin du travail dans le futur. Réglage : Production → Paramètres' USING ERRCODE='22023'; END IF;
  IF day<(from_time AT TIME ZONE site_zone)::date THEN
   RAISE EXCEPTION 'La date de confirmation précède le début du travail' USING ERRCODE='22023'; END IF;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$   minutes,activity_value,final,created_by)
  VALUES (t,o.id,op.id,day,yield_q,scrap_q,minutes,activity,is_final,actor) RETURNING * INTO cf;$o$,
$n$   minutes,activity_value,final,created_by,started_at,ended_at)
  VALUES (t,o.id,op.id,day,yield_q,scrap_q,minutes,activity,is_final,actor,from_time,to_time) RETURNING * INTO cf;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  INSERT INTO public.production_order_operations(tenant_id,order_id,position,name,work_center_id,planned_minutes)
  SELECT t,o.id,ro.position,ro.name,wb.work_center_id,round(ro.setup_minutes+ro.run_minutes*qty/r.base_quantity,4)$o$,
$n$  INSERT INTO public.production_order_operations(tenant_id,order_id,position,name,work_center_id,planned_minutes,setup_minutes)
  SELECT t,o.id,ro.position,ro.name,wb.work_center_id,round(ro.setup_minutes+ro.run_minutes*qty/r.base_quantity,4),ro.setup_minutes$n$);

-- « Déclarer la production » : heures par opération, { "<opération>": { "started_at", "ended_at" } }.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_finish(jsonb)',
$o$'minutes','issue_remaining','receive']<>'{}'::jsonb
    OR$o$,
$n$'minutes','issue_remaining','receive','times']<>'{}'::jsonb
    OR (_data ? 'times' AND (jsonb_typeof(_data->'times') IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(CASE jsonb_typeof(_data->'times') WHEN 'object' THEN _data->'times' ELSE '{}' END) h
      WHERE CASE jsonb_typeof(h.value) WHEN 'object' THEN h.value-ARRAY['started_at','ended_at']<>'{}'::jsonb ELSE true END
       OR NOT EXISTS (SELECT 1 FROM public.production_order_operations x WHERE x.tenant_id=t AND x.order_id::text=_data->>'id' AND x.id::text=h.key))))
    OR$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_finish(jsonb)',
$o$ ELSE '{}'::jsonb END)||steps;$o$,
$n$ ELSE '{}'::jsonb END||coalesce(_data->'times'->op.id::text,'{}'::jsonb))||steps;$n$);

-- Fiche de l'ordre : heures rendues à l'heure du site.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_document(uuid,uuid,boolean)',
$o$jsonb_agg(to_jsonb(f)||jsonb_build_object('actor_name',pr.full_name) ORDER BY$o$,
$n$jsonb_agg(to_jsonb(f)||jsonb_build_object('actor_name',pr.full_name,
     'started_local',to_char(f.started_at AT TIME ZONE s.timezone,'YYYY-MM-DD"T"HH24:MI'),
     'ended_local',to_char(f.ended_at AT TIME ZONE s.timezone,'YYYY-MM-DD"T"HH24:MI')) ORDER BY$n$);

-- ─── 4. Réglage ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_exec_settings(uuid)',
$o$s.request_retention_days:=90;$o$,$n$s.request_retention_days:=90; s.confirmation_times_required:=false;$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'request_retention_days',coalesce(s.request_retention_days,90),$o$,
$n$'request_retention_days',coalesce(s.request_retention_days,90),'confirmation_times_required',coalesce(s.confirmation_times_required,false),$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'auto_receipt','request_retention_days']<>'{}'::jsonb$o$,$n$'auto_receipt','request_retention_days','confirmation_times_required']<>'{}'::jsonb$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'allow_future_dates','check_confirmed_quantity','auto_receipt'] LOOP$o$,
$n$'allow_future_dates','check_confirmed_quantity','auto_receipt','confirmation_times_required'] LOOP$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'request_retention_days',s.request_retention_days);$o$,
$n$'request_retention_days',s.request_retention_days,'confirmation_times_required',s.confirmation_times_required);$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$request_retention_days=(after_value->>'request_retention_days')::integer,$o$,
$n$request_retention_days=(after_value->>'request_retention_days')::integer,
    confirmation_times_required=(after_value->>'confirmation_times_required')::boolean,$n$);

-- ─── 5. Lecture interne pour les Arrêts ───
CREATE FUNCTION qerp_module_internal.pp_confirmation_facts(_tenant uuid,_work_center_id uuid,_from timestamptz,_to timestamptz)
RETURNS TABLE(confirmation_id uuid,order_id uuid,order_number text,operation_id uuid,item_id uuid,unit_id uuid,site_id uuid,
 started_at timestamptz,ended_at timestamptz,minutes numeric,yield_quantity numeric,scrap_quantity numeric,
 order_quantity numeric,setup_minutes numeric,run_minutes numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT f.id,o.id,o.number,p.id,o.item_id,o.unit_id,o.site_id,f.started_at,f.ended_at,f.minutes,f.yield_quantity,f.scrap_quantity,
  o.quantity,p.setup_minutes,p.planned_minutes-p.setup_minutes
 FROM public.production_order_confirmations f
 JOIN public.production_order_operations p ON p.tenant_id=_tenant AND p.id=f.operation_id
 JOIN public.production_orders o ON o.tenant_id=_tenant AND o.id=f.order_id
 WHERE f.tenant_id=_tenant AND p.work_center_id=_work_center_id AND NOT f.reversed AND f.reversal_of IS NULL
  AND f.ended_at>_from AND f.started_at<_to
$fn$;
COMMENT ON FUNCTION qerp_module_internal.pp_confirmation_facts(uuid,uuid,timestamptz,timestamptz) IS
 'Confirmations valides d''un poste qui chevauchent [_from, _to[, avec leurs heures brutes, non coupées. setup_minutes et run_minutes : temps prévus pour order_quantity ; NULL si la gamme d''origine est introuvable (V557).';

CREATE FUNCTION qerp_module_internal.pp_confirmations_without_times(_tenant uuid,_work_center_id uuid,_from timestamptz,_to timestamptz) RETURNS bigint
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT count(*) FROM public.production_order_confirmations f
 JOIN public.production_order_operations p ON p.tenant_id=_tenant AND p.id=f.operation_id
 JOIN public.production_orders o ON o.tenant_id=_tenant AND o.id=f.order_id
 JOIN public.core_sites z ON z.tenant_id=_tenant AND z.id=o.site_id
 WHERE f.tenant_id=_tenant AND p.work_center_id=_work_center_id AND NOT f.reversed AND f.reversal_of IS NULL AND f.started_at IS NULL
  AND f.yield_quantity+f.scrap_quantity+f.minutes>0
  AND f.confirmation_date BETWEEN (_from AT TIME ZONE z.timezone)::date AND ((_to-interval '1 microsecond') AT TIME ZONE z.timezone)::date
$fn$;
COMMENT ON FUNCTION qerp_module_internal.pp_confirmations_without_times(uuid,uuid,timestamptz,timestamptz) IS
 'Confirmations valides d''un poste sans heures, comptées par confirmation_date dans les jours locaux du site que touche [_from, _to[. Plus de zéro : Performance et Qualité de la période sont incomplètes (V557).';

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
