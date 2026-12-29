-- V554 : Production, composant sans coût moyen (audit du 28/12/2026, D5).
-- Un coût moyen absent comptait pour 0 sans rien dire : le coût prévu, puis le produit entré, étaient sous-évalués.
-- Décision du propriétaire : avertir par défaut. Réglage par société : ne pas contrôler, avertir ou bloquer le lancement.

ALTER TABLE public.production_settings
 ADD COLUMN missing_cost_control text NOT NULL DEFAULT 'warning' CHECK (missing_cost_control IN ('off','warning','block'));
COMMENT ON COLUMN public.production_settings.missing_cost_control IS 'Composant sans coût moyen au lancement d''un ordre (V554)';

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_exec_settings(uuid)',
$o$s.close_control:='warning';$o$,
$n$s.close_control:='warning'; s.missing_cost_control:='warning';$n$);

SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'close_control',coalesce(s.close_control,'warning'),$o$,
$n$'close_control',coalesce(s.close_control,'warning'),'missing_cost_control',coalesce(s.missing_cost_control,'warning'),$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'check_confirmed_quantity','close_control']<>'{}'::jsonb THEN$o$,
$n$'check_confirmed_quantity','close_control','missing_cost_control']<>'{}'::jsonb THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$  IF _data ? 'over_receipt_pct' THEN$o$,
$n$  IF _data ? 'missing_cost_control' AND coalesce(_data->>'missing_cost_control','') NOT IN ('off','warning','block') THEN
   RAISE EXCEPTION 'Composant sans coût moyen : off, warning ou block requis' USING ERRCODE='22023'; END IF;
  IF _data ? 'over_receipt_pct' THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'close_control',s.close_control);$o$,
$n$'close_control',s.close_control,'missing_cost_control',s.missing_cost_control);$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$close_control=after_value->>'close_control',$o$,
$n$close_control=after_value->>'close_control',
    missing_cost_control=after_value->>'missing_cost_control',$n$);

-- Lancement : refus si la société le demande, sinon trace dans l'événement de lancement.
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  SELECT coalesce(sum(c2.planned_quantity*coalesce(i.average_cost,0)),0) INTO comp_cost$o$,
$n$  IF s.missing_cost_control='block' THEN
   SELECT string_agg(DISTINCT i.code,', ') INTO missing
   FROM public.production_order_components c2 JOIN public.items i ON i.tenant_id=t AND i.id=c2.item_id
   WHERE c2.tenant_id=t AND c2.order_id=o.id AND c2.planned_quantity>0 AND coalesce(i.average_cost,0)<=0;
   IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Coût moyen absent pour % : entrez ces composants en stock avec leur prix avant de lancer l''ordre',missing
     USING ERRCODE='22023'; END IF;
  END IF;
  SELECT coalesce(sum(c2.planned_quantity*coalesce(i.average_cost,0)),0) INTO comp_cost$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$'release',jsonb_build_object('shortages',shortages,$o$,
$n$'release',jsonb_build_object('shortages',shortages,
   'missing_costs',CASE WHEN s.missing_cost_control='off' THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(c2.id ORDER BY c2.position)
     FROM public.production_order_components c2 JOIN public.items i ON i.tenant_id=t AND i.id=c2.item_id
     WHERE c2.tenant_id=t AND c2.order_id=o.id AND c2.planned_quantity>0 AND coalesce(i.average_cost,0)<=0),'[]'::jsonb) END,$n$);

-- Lecture d'un ordre. planned : le coût prévu compte ce composant pour 0. issued : il a été sorti à un coût de 0.
CREATE FUNCTION qerp_module_internal.pp_order_missing_costs(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
 SELECT coalesce(jsonb_agg(jsonb_build_object('item_code',x.code,'item_name',x.name,'kind',x.kind) ORDER BY x.position),'[]'::jsonb) FROM (
  SELECT c.position,i.code,i.name,CASE
    WHEN c.issued_quantity>c.returned_quantity AND c.issued_value=0 AND o.status<>'created' THEN 'issued'
    WHEN o.status='created' AND c.planned_quantity>0 AND coalesce(i.average_cost,0)<=0 THEN 'planned'
    WHEN o.status='released' AND EXISTS (SELECT 1 FROM public.production_order_events e WHERE e.tenant_id=_tenant AND e.order_id=o.id
      AND e.action='release' AND e.data->'missing_costs' ? c.id::text) THEN 'planned' END AS kind
  FROM public.production_orders o JOIN public.production_order_components c ON c.tenant_id=_tenant AND c.order_id=o.id
  JOIN public.items i ON i.tenant_id=_tenant AND i.id=c.item_id
  WHERE o.tenant_id=_tenant AND o.id=_order AND o.status<>'cancelled'
   AND (qerp_module_internal.pp_exec_settings(_tenant)).missing_cost_control<>'off') x
 WHERE x.kind IS NOT NULL
$fn$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_document(uuid,uuid,boolean)',
$o$WHEN NOT _detail THEN '{}'::jsonb ELSE jsonb_build_object($o$,
$n$WHEN NOT _detail THEN '{}'::jsonb ELSE jsonb_build_object(
  'missing_costs',qerp_module_internal.pp_order_missing_costs(_tenant,o.id),$n$);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
