-- V552 : Production, contrôles des faits d'atelier et des en-cours (audit du 28/12/2026, D4, D6, D10, D13, D15).
--
--   D4  une confirmation de temps contrôle la période de stock, comme un mouvement de quantité ;
--   D15 pas de date future (réglable) ; la clôture d'un ordre ne précède pas son dernier fait ;
--   D13 quantités confirmées cohérentes avec l'ordre et l'opération précédente (réglable) ;
--   D6  en-cours comptabilisé au dernier jour d'un mois, annulable avec motif, signalé « à refaire » si un fait a changé ;
--   D10 étape Production dans la clôture du grand livre, au niveau choisi par la société.

-- ─── 1. Paramètres ───
ALTER TABLE public.production_settings
 ADD COLUMN allow_future_dates boolean NOT NULL DEFAULT false,
 ADD COLUMN check_confirmed_quantity boolean NOT NULL DEFAULT true,
 ADD COLUMN close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off','info','warning','block'));
COMMENT ON COLUMN public.production_settings.close_control IS 'Ordres à clôturer et en-cours du mois dans la clôture du grand livre (V552)';

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_exec_settings(uuid)',
$o$s.release_requires_availability:=false;$o$,
$n$s.release_requires_availability:=false;
  s.allow_future_dates:=false; s.check_confirmed_quantity:=true; s.close_control:='warning';$n$);

SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$   'release_requires_availability',coalesce(s.release_requires_availability,false),
$o$,
$n$   'release_requires_availability',coalesce(s.release_requires_availability,false),
   'allow_future_dates',coalesce(s.allow_future_dates,false),'check_confirmed_quantity',coalesce(s.check_confirmed_quantity,true),
   'close_control',coalesce(s.close_control,'warning'),
$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$     'release_requires_availability']<>'{}'::jsonb THEN$o$,
$n$     'release_requires_availability','allow_future_dates','check_confirmed_quantity','close_control']<>'{}'::jsonb THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'release_requires_availability'] LOOP$o$,
$n$'release_requires_availability',
    'allow_future_dates','check_confirmed_quantity'] LOOP$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$  IF _data ? 'over_receipt_pct' THEN$o$,
$n$  IF _data ? 'close_control' AND coalesce(_data->>'close_control','') NOT IN ('off','info','warning','block') THEN
   RAISE EXCEPTION 'Contrôle de clôture : off, info, warning ou block requis' USING ERRCODE='22023'; END IF;
  IF _data ? 'over_receipt_pct' THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$   'release_requires_availability',s.release_requires_availability);$o$,
$n$   'release_requires_availability',s.release_requires_availability,'allow_future_dates',s.allow_future_dates,
   'check_confirmed_quantity',s.check_confirmed_quantity,'close_control',s.close_control);$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$    release_requires_availability=(after_value->>'release_requires_availability')::boolean,$o$,
$n$    release_requires_availability=(after_value->>'release_requires_availability')::boolean,
    allow_future_dates=(after_value->>'allow_future_dates')::boolean,
    check_confirmed_quantity=(after_value->>'check_confirmed_quantity')::boolean,close_control=after_value->>'close_control',$n$);

-- ─── 2. Date d'un fait d'atelier ───
-- « Aujourd'hui » est celui du site. La période contrôlée est celle des Stocks : la Production n'a pas de module fiscal propre.
CREATE FUNCTION qerp_module_internal.pp_fact_date(_tenant uuid,_site uuid,_value text,_label text) RETURNS date
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE d date:=qerp_module_internal.pp_iso_date(_value,_label); today date;
BEGIN
 today:=(now() AT TIME ZONE coalesce((SELECT s.timezone FROM public.core_sites s WHERE s.tenant_id=_tenant AND s.id=_site),'UTC'))::date;
 IF d>today AND NOT (qerp_module_internal.pp_exec_settings(_tenant)).allow_future_dates THEN
  RAISE EXCEPTION '% : le % est dans le futur. Réglage : Production → Paramètres',_label,to_char(d,'DD/MM/YYYY') USING ERRCODE='22023'; END IF;
 PERFORM public.assert_fiscal_period_open(_tenant,d,'INVENTORY');
 RETURN d;
END $fn$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
 $o$qerp_module_internal.pp_iso_date(_data->>'date','Date du mouvement')$o$,
 $n$qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date du mouvement')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
 $o$qerp_module_internal.pp_iso_date(_data->>'date','Date de confirmation')$o$,
 $n$qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date de confirmation')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
 $o$qerp_module_internal.pp_iso_date(_data->>'date','Date de contre-passation')$o$,
 $n$qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date de contre-passation')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
 $o$qerp_module_internal.pp_iso_date(_data->>'date','Date d''entrée')$o$,
 $n$qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date d''entrée')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
 $o$  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de clôture');
$o$,
 $n$  day:=qerp_module_internal.pp_fact_date(t,o.site_id,_data->>'date','Date de clôture');
  IF day<greatest((SELECT max(x.movement_date) FROM public.production_order_movements x WHERE x.tenant_id=t AND x.order_id=o.id),
    (SELECT max(x.confirmation_date) FROM public.production_order_confirmations x WHERE x.tenant_id=t AND x.order_id=o.id)) THEN
   RAISE EXCEPTION 'Date de clôture antérieure au dernier mouvement ou à la dernière confirmation de l''ordre %',o.number USING ERRCODE='22023'; END IF;
$n$);

-- ─── 3. Quantités confirmées ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  activity:=round(minutes/60*coalesce(op.hourly_rate,0),2);
$o$,
$n$  IF s.check_confirmed_quantity AND yield_q+scrap_q>0 THEN
   -- À la dernière opération, la quantité bonne suit l'ordre et la tolérance d'entrée en stock.
   IF NOT EXISTS (SELECT 1 FROM public.production_order_operations x WHERE x.tenant_id=t AND x.order_id=o.id AND x.position>op.position)
      AND op.yield_quantity+yield_q>o.quantity*(1+s.over_receipt_pct/100) THEN
    RAISE EXCEPTION 'Quantité bonne supérieure au reste de l''ordre (%). Réglage : Production → Paramètres',
     trim_scale(greatest(o.quantity*(1+s.over_receipt_pct/100)-op.yield_quantity,0)) USING ERRCODE='22023'; END IF;
   -- Une opération ne traite pas plus que les pièces bonnes de l'opération précédente.
   SELECT x.yield_quantity-op.yield_quantity-op.scrap_quantity INTO limit_qty FROM public.production_order_operations x
   WHERE x.tenant_id=t AND x.order_id=o.id AND x.position<op.position ORDER BY x.position DESC LIMIT 1;
   IF FOUND AND yield_q+scrap_q>limit_qty THEN
    RAISE EXCEPTION 'Quantité supérieure aux pièces bonnes de l''opération précédente (reste %) : confirmez-la d''abord. Réglage : Production → Paramètres',
     trim_scale(greatest(limit_qty,0)) USING ERRCODE='22023'; END IF;
  END IF;
  activity:=round(minutes/60*coalesce(op.hourly_rate,0),2);
$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  IF cf.reversed OR cf.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'Confirmation déjà contre-passée' USING ERRCODE='55000'; END IF;
$o$,
$n$  IF cf.reversed OR cf.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'Confirmation déjà contre-passée' USING ERRCODE='55000'; END IF;
  IF s.check_confirmed_quantity AND cf.yield_quantity>0 AND EXISTS (
    SELECT 1 FROM public.production_order_operations a
    JOIN LATERAL (SELECT x.yield_quantity+x.scrap_quantity AS done FROM public.production_order_operations x
      WHERE x.tenant_id=t AND x.order_id=o.id AND x.position>a.position ORDER BY x.position LIMIT 1) n ON true
    WHERE a.tenant_id=t AND a.id=cf.operation_id AND n.done>a.yield_quantity-cf.yield_quantity) THEN
   RAISE EXCEPTION 'L''opération suivante a déjà traité ces pièces : contre-passez-la d''abord' USING ERRCODE='55000'; END IF;
$n$);

-- ─── 4. En-cours : annulation, reprise, fin de mois ───
ALTER TABLE public.production_wip_runs
 ADD COLUMN cancelled_at timestamptz, ADD COLUMN cancelled_by uuid, ADD COLUMN cancel_reason text,
 ADD CONSTRAINT production_wip_runs_cancel CHECK ((cancelled_at IS NULL)=(cancelled_by IS NULL)
  AND (cancelled_at IS NULL)=(cancel_reason IS NULL) AND (cancel_reason IS NULL OR btrim(cancel_reason)<>''));
ALTER TABLE public.production_wip_runs DROP CONSTRAINT production_wip_runs_tenant_id_wip_date_key;
CREATE UNIQUE INDEX production_wip_runs_active ON public.production_wip_runs(tenant_id,wip_date) WHERE cancelled_at IS NULL;

-- Vrai si un fait daté jusqu'à cette date a changé depuis la comptabilisation.
CREATE FUNCTION qerp_module_internal.pp_wip_stale(_run public.production_wip_runs) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 WITH before AS (SELECT r->>'order_id' AS id,(r->>'value')::numeric AS value FROM jsonb_array_elements(_run.lines) r),
  after AS (SELECT r->>'order_id' AS id,(r->>'value')::numeric AS value FROM jsonb_array_elements(qerp_module_internal.pp_wip_rows(_run.tenant_id,_run.wip_date)) r)
 SELECT _run.cancelled_at IS NULL AND EXISTS (SELECT 1 FROM before b FULL JOIN after a USING (id) WHERE a.value IS DISTINCT FROM b.value)
$fn$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
 $o$NOT IN ('wip_preview','wip_runs','wip_post')$o$, $n$NOT IN ('wip_preview','wip_runs','wip_post','wip_cancel')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
$o$'created_at',x.created_at,'actor_name',p.full_name)
     ORDER BY x.wip_date DESC)$o$,
$n$'created_at',x.created_at,'actor_name',p.full_name,
     'cancelled_at',x.cancelled_at,'cancel_reason',x.cancel_reason,'cancelled_by_name',pc.full_name,'stale',qerp_module_internal.pp_wip_stale(x))
     ORDER BY x.wip_date DESC,x.created_at DESC)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
$o$    LEFT JOIN public.profiles p ON p.id=x.created_by AND p.tenant_id=t
$o$,
$n$    LEFT JOIN public.profiles p ON p.id=x.created_by AND p.tenant_id=t
    LEFT JOIN public.profiles pc ON pc.id=x.cancelled_by AND pc.tenant_id=t
$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
$o$   'posted',EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day));$o$,
$n$   'posted',EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day AND x.cancelled_at IS NULL),
   'month_over',day<=CURRENT_DATE OR (qerp_module_internal.pp_exec_settings(t)).allow_future_dates);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
$o$ IF _data-ARRAY['expected_tenant','request_id','date']<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN$o$,
$n$ IF _data-(CASE _action WHEN 'wip_cancel' THEN ARRAY['expected_tenant','request_id','id','reason'] ELSE ARRAY['expected_tenant','request_id','date'] END)<>'{}'::jsonb
    OR _data->>'request_id' IS NULL THEN$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_conversion_v383(text,jsonb)',
$o$ day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de fin de période');
 IF EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day) THEN$o$,
$n$ IF _action='wip_cancel' THEN
  IF nullif(btrim(_data->>'reason'),'') IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  SELECT x.* INTO run FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'En-cours introuvable' USING ERRCODE='42501'; END IF;
  IF run.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'En-cours déjà annulé' USING ERRCODE='55000'; END IF;
  -- Chaque écriture est contre-passée à sa propre date : les deux mois retrouvent leur solde.
  IF run.entry_id IS NOT NULL THEN
   entry:=qerp_module_internal.reverse_journal_entry(run.entry_id,run.wip_date,btrim(_data->>'reason'));
   rev:=qerp_module_internal.reverse_journal_entry(run.reversal_entry_id,run.wip_date+1,btrim(_data->>'reason'));
  END IF;
  UPDATE public.production_wip_runs x SET cancelled_at=clock_timestamp(),cancelled_by=actor,cancel_reason=btrim(_data->>'reason') WHERE x.id=run.id;
  result:=jsonb_build_object('tenant_id',t,'id',run.id,'date',run.wip_date,'cancelled',true,'entry_id',entry,'reversal_entry_id',rev);
  INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
  RETURN result;
 END IF;
 day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de fin de période');
 IF day<>(date_trunc('month',day::timestamp)+interval '1 month -1 day')::date THEN
  RAISE EXCEPTION 'L''en-cours se comptabilise au dernier jour d''un mois' USING ERRCODE='22023'; END IF;
 IF day>CURRENT_DATE AND NOT (qerp_module_internal.pp_exec_settings(t)).allow_future_dates THEN
  RAISE EXCEPTION 'Mois non terminé : l''en-cours du % se comptabilise à partir de cette date',to_char(day,'DD/MM/YYYY') USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=day AND x.cancelled_at IS NULL) THEN$n$);

-- ─── 5. Étape Production de la clôture du grand livre ───
CREATE FUNCTION public.production_close_issues(_period text) RETURNS TABLE(kind text,label text,issues bigint,control text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
/* company_module_guard : module inactif = aucune ligne. Numéros et montants : droit de contrôle comptable ou droit Production. */
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); last date; mode text;
 sees boolean:=coalesce(public.has_permission(auth.uid(),'accounting.controls'),false) OR coalesce(public.has_permission(auth.uid(),'production.read'),false)
  OR coalesce(public.has_permission(auth.uid(),'production.close'),false); n bigint; names text; run public.production_wip_runs; total numeric;
BEGIN
 IF t IS NULL OR _period !~ '^\d{4}-(0[1-9]|1[0-2])$' OR NOT public.company_module_active('Production') THEN RETURN; END IF;
 mode:=(qerp_module_internal.pp_exec_settings(t)).close_control;
 IF mode='off' THEN RETURN; END IF;
 last:=((_period||'-01')::date+interval '1 month -1 day')::date;
 SELECT count(*),string_agg(x.number,', ' ORDER BY x.number) INTO n,names FROM public.production_orders x
 WHERE x.tenant_id=t AND x.status='completed' AND coalesce(greatest(
   (SELECT max(m.movement_date) FROM public.production_order_movements m WHERE m.tenant_id=t AND m.order_id=x.id),
   (SELECT max(c.confirmation_date) FROM public.production_order_confirmations c WHERE c.tenant_id=t AND c.order_id=x.id)),x.completed_at::date)<=last;
 IF n>0 THEN RETURN QUERY SELECT 'ORDER_TO_CLOSE'::text,'ordres terminés à clôturer : '||CASE WHEN sees THEN left(names,200) ELSE n::text END,n,mode; END IF;
 SELECT x.* INTO run FROM public.production_wip_runs x WHERE x.tenant_id=t AND x.wip_date=last AND x.cancelled_at IS NULL;
 IF NOT FOUND THEN
  SELECT count(*),sum((r->>'value')::numeric) INTO n,total FROM jsonb_array_elements(qerp_module_internal.pp_wip_rows(t,last)) r;
  IF n>0 THEN RETURN QUERY SELECT 'WIP_TO_POST'::text,'en-cours à comptabiliser pour '||n||' ordre(s)'||CASE WHEN sees THEN ', '||trim_scale(total) ELSE '' END,n,mode; END IF;
 ELSIF qerp_module_internal.pp_wip_stale(run) THEN
  RETURN QUERY SELECT 'WIP_STALE'::text,'en-cours à annuler et refaire, des faits ont changé',1::bigint,mode;
 END IF;
END $fn$;
REVOKE ALL ON FUNCTION public.production_close_issues(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_close_issues(text) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_close_checklist(text)',
$o$      FROM public.treasury_close_issues(_period) x;
  END IF;$o$,
$n$      FROM public.treasury_close_issues(_period) x;
  END IF;

  -- 14. Production (V552) : ordres terminés clôturés et en-cours du mois à jour ; étape absente si « off » ou module inactif.
  -- « Informer » rend « pass » avec le nombre et le détail : rien à justifier, et l'écran de clôture n'a pas d'état « info ».
  IF public.production_close_mode() <> 'off' THEN
    RETURN QUERY SELECT 14, 'PRODUCTION'::text, 'Ordres de fabrication et en-cours à jour'::text,
        CASE WHEN count(*) = 0 OR min(x.control) = 'info' THEN 'pass' WHEN min(x.control) = 'block' THEN 'fail' ELSE 'warning' END,
        count(*) > 0 AND COALESCE(min(x.control), '') = 'block', COALESCE(sum(x.issues), 0)::bigint,
        CASE WHEN count(*) = 0 THEN 'Ordres terminés clôturés et en-cours comptabilisé à la fin de la période.'
             ELSE left(string_agg(x.label, ' ; ' ORDER BY x.kind), 400) || '. Production → Ordres.' END
      FROM public.production_close_issues(_period) x;
  END IF;$n$);
CREATE FUNCTION public.production_close_mode() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
 /* company_module_guard : module inactif = « off » */
 SELECT CASE WHEN public.get_user_tenant_id(auth.uid()) IS NULL OR NOT public.company_module_active('Production') THEN 'off'
  ELSE (qerp_module_internal.pp_exec_settings(public.get_user_tenant_id(auth.uid()))).close_control END
$fn$;
REVOKE ALL ON FUNCTION public.production_close_mode() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_close_mode() TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
