-- Revue de la PR #49 (19/12/2026), deux correctifs Production.
--
-- 1. Gammes : une révision approuvée sans date de fin bloquait pour toujours la révision suivante. L'approbation
--    refuse tout chevauchement avec une autre révision approuvée (V285), et la fin de validité est figée à la
--    soumission : rien ne pouvait clore la révision source. Comme pour les nomenclatures (V277), l'approbation d'une
--    révision clôt désormais sa révision source à la date de début de la nouvelle, mais seulement quand la source
--    n'a pas de date de fin. Une source datée garde le refus de V285 : il suffit de choisir une période qui suit.
--    Refusé : remplacement qui ne commence pas après la source, version de production active qui dépend de la
--    source au-delà de la date de remplacement. L'historique de la source reçoit l'événement « supersede ».
-- 2. Prévisions : sans le module Ventes, « sales_candidates » levait le refus du module et le panneau affichait une
--    erreur permanente, alors que l'usage sans ventes est prévu (V305–V308). La liste est désormais vide.
--    « simulate_sales » garde le refus : il n'a pas de sens sans commandes.

ALTER FUNCTION public.production_routing(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_routing(text,jsonb) RENAME TO pp_routing_before_supersede_v389;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_routing_before_supersede_v389(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_routing(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 r public.production_routings; source public.production_routings; blocking public.production_versions;
 before_doc jsonb; after_doc jsonb; replacement jsonb;
BEGIN
 IF _action IS DISTINCT FROM 'approve' THEN RETURN qerp_module_internal.pp_routing_before_supersede_v389(_action,_data); END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
 OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.approve') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit insuffisant pour cette décision' USING ERRCODE='42501'; END IF;
 -- Même verrou que les autres écritures Production (V380) : clôture de la source, approbation et audit ensemble.
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 -- Rejeu exact d'une requête déjà traitée, et toute demande invalide : le contrat d'origine répond.
 IF EXISTS(SELECT FROM public.production_routing_requests x WHERE x.tenant_id=t AND x.actor_id=actor
   AND x.request_id=(_data->>'request_id')::uuid) THEN
  RETURN qerp_module_internal.pp_routing_before_supersede_v389(_action,_data);
 END IF;
 SELECT x.* INTO r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
 IF NOT FOUND OR r.state<>'submitted' OR r.row_version IS DISTINCT FROM (_data->>'row_version')::integer OR r.source_id IS NULL THEN
  RETURN qerp_module_internal.pp_routing_before_supersede_v389(_action,_data);
 END IF;
 SELECT x.* INTO source FROM public.production_routings x WHERE x.tenant_id=t AND x.id=r.source_id AND x.code=r.code
  AND x.state='approved' AND x.valid_until IS NULL;
 IF FOUND AND daterange(source.valid_from,source.valid_until,'[)') && daterange(r.valid_from,r.valid_until,'[)') THEN
  IF source.valid_from IS NULL OR r.valid_from IS NULL OR r.valid_from<=source.valid_from THEN
   RAISE EXCEPTION 'Le remplacement doit commencer après le début de la révision source' USING ERRCODE='22023'; END IF;
  SELECT v.* INTO blocking FROM public.production_versions v
   WHERE v.tenant_id=t AND v.routing_id=source.id AND v.active AND v.state IN ('submitted','approved')
     AND (v.valid_until IS NULL OR v.valid_until>r.valid_from)
   ORDER BY v.code LIMIT 1;
  IF FOUND THEN
   RAISE EXCEPTION 'La version de production % dépend de la révision source après la date de remplacement', blocking.code
     USING ERRCODE='22023'; END IF;
  before_doc:=qerp_module_internal.pp_routing_document(t,source.id);
  replacement:=jsonb_build_object('id',r.id,'code',r.code,'revision',r.revision,'valid_from',r.valid_from);
  UPDATE public.production_routings x SET valid_until=r.valid_from,row_version=x.row_version+1,updated_at=clock_timestamp()
   WHERE x.tenant_id=t AND x.id=source.id;
  after_doc:=qerp_module_internal.pp_routing_document(t,source.id)||jsonb_build_object('replacement',replacement);
  INSERT INTO public.production_routing_events(tenant_id,routing_id,actor_id,action,snapshot)
   VALUES(t,source.id,actor,'supersede',jsonb_build_object('before',before_doc,'after',after_doc,'replacement',replacement));
 END IF;
 -- Le contrat d'origine vérifie toujours la séparation des tâches, les références et tout autre chevauchement ;
 -- s'il refuse, la clôture de la source est annulée avec lui.
 RETURN qerp_module_internal.pp_routing_before_supersede_v389(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_routing(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_routing(text,jsonb) TO authenticated;

ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_sales_optional_v389;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_sales_optional_v389(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
 IF _action='sales_candidates' AND public.company_module_active('Sales') IS NOT TRUE THEN
  IF t IS NULL OR auth.uid() IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
  OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
   RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
  PERFORM public.require_company_module('Production');
  IF public.has_permission(auth.uid(),'production.read') IS NOT TRUE AND public.has_permission(auth.uid(),'production.manage') IS NOT TRUE THEN
   RAISE EXCEPTION 'Accès Production requis' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'rows','[]'::jsonb,'sales_module_active',false);
 END IF;
 RETURN qerp_module_internal.pp_forecast_before_sales_optional_v389(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
