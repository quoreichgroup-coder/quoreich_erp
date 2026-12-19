-- V380 : corrections de l'audit 47 pour la Production (PP-2, PP-7, PP-8).
-- PP-2 : les écritures Production verrouillaient la ligne tenants en FOR UPDATE, ce qui bloquait toute
--        insertion de la société vérifiant une clé vers tenants (FOR KEY SHARE) pendant un calcul.
--        FOR NO KEY UPDATE garde la sérialisation des écritures Production entre elles et avec la
--        désactivation d'un module (deactivate_company_module prend FOR UPDATE), sans bloquer les clés.
-- PP-7 : la séparation des tâches (préparateur ≠ approbateur) devient un paramètre de la société,
--        production_settings.approval_second_person, vrai par défaut (comportement inchangé).
-- PP-8 : publier le plan de la demande ou le programme directeur exige le droit production.plan_publish,
--        accordé à chaque rôle qui avait production.manage (aucun utilisateur ne perd la publication).

-- 1. Droits.
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('production.settings','production','settings','Paramétrer la production'),
 ('production.plan_publish','production','plan_publish','Publier le plan de la demande et le programme directeur');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','production.settings');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT DISTINCT p.role_code,'production.plan_publish' FROM public.erp_system_role_permissions p
WHERE p.permission_code='production.manage';
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r
JOIN public.erp_system_role_permissions p ON p.role_code=r.code
WHERE r.is_system AND p.permission_code IN ('production.settings','production.plan_publish')
ON CONFLICT DO NOTHING;
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT rp.role_id,'production.plan_publish' FROM public.erp_role_permissions rp
JOIN public.erp_roles r ON r.id=rp.role_id
WHERE rp.permission_code='production.manage' AND NOT r.is_system
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- 2. Paramètres de la Production, lus et écrits par production_settings().
CREATE TABLE public.production_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  approval_second_person boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.production_settings_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  before_value jsonb NOT NULL,
  after_value jsonb NOT NULL,
  reason text NOT NULL CHECK (btrim(reason)<>''),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX production_settings_events_tenant ON public.production_settings_events(tenant_id,seq DESC);
ALTER TABLE public.production_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_settings_events ENABLE ROW LEVEL SECURITY;
-- Comme les autres tables Production : aucune lecture directe, tout passe par production_settings().
REVOKE ALL ON public.production_settings,public.production_settings_events FROM PUBLIC,anon,authenticated;
DO $mig$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['production_settings','production_settings_events'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Production''))) WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
  END LOOP;
END $mig$;

-- Valeur effective : sans ligne, la séparation des tâches s'applique.
CREATE FUNCTION qerp_module_internal.pp_second_person(_tenant uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce((SELECT s.approval_second_person FROM public.production_settings s WHERE s.tenant_id=_tenant),true);
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_second_person(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_settings(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); s public.production_settings;
 before_value jsonb; after_value jsonb; reason text; wanted boolean;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production');
 IF _action='read' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE
     AND public.has_permission(actor,'production.settings') IS NOT TRUE THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  SELECT * INTO s FROM public.production_settings x WHERE x.tenant_id=t;
  RETURN jsonb_build_object('tenant_id',t,'approval_second_person',coalesce(s.approval_second_person,true),
   'updated_at',s.updated_at,'updated_by',s.updated_by,
   'can_edit',coalesce(public.has_permission(actor,'production.settings'),false),
   'events',coalesce((SELECT jsonb_agg(jsonb_build_object('seq',e.seq,'actor_id',e.actor_id,'before',e.before_value,'after',e.after_value,
      'reason',e.reason,'occurred_at',e.occurred_at) ORDER BY e.seq DESC)
     FROM (SELECT * FROM public.production_settings_events x WHERE x.tenant_id=t ORDER BY x.seq DESC LIMIT 50) e),'[]'::jsonb));
 ELSIF _action='save' THEN
  IF _data-ARRAY['expected_tenant','approval_second_person','reason']<>'{}'::jsonb THEN
   RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'production.settings') IS NOT TRUE THEN
   RAISE EXCEPTION 'Droit production.settings requis' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data->'approval_second_person') IS DISTINCT FROM 'boolean' THEN
   RAISE EXCEPTION 'approval_second_person doit être vrai ou faux' USING ERRCODE='22023'; END IF;
  reason:=nullif(btrim(_data->>'reason'),'');
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  wanted:=(_data->>'approval_second_person')::boolean;
  INSERT INTO public.production_settings(tenant_id) VALUES (t) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT * INTO s FROM public.production_settings x WHERE x.tenant_id=t FOR UPDATE;
  before_value:=jsonb_build_object('approval_second_person',s.approval_second_person);
  after_value:=jsonb_build_object('approval_second_person',wanted);
  IF before_value<>after_value THEN
   UPDATE public.production_settings x SET approval_second_person=wanted,updated_by=actor,updated_at=now() WHERE x.tenant_id=t;
   INSERT INTO public.production_settings_events(tenant_id,actor_id,before_value,after_value,reason)
   VALUES (t,actor,before_value,after_value,reason);
  END IF;
  RETURN public.production_settings('read',jsonb_build_object('expected_tenant',t));
 END IF;
 RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023';
END $fn$;
REVOKE ALL ON FUNCTION public.production_settings(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_settings(text,jsonb) TO authenticated;

-- 3. Réécriture des fonctions Production en vigueur (corps de plusieurs générations renommées) :
--    chaque remplacement est compté, et la migration échoue si une cible manque ou s'il en reste.
DO $mig$
DECLARE f record; def text; changed text; n_lock integer:=0; msg text; found integer;
BEGIN
 -- PP-2 : verrou de la ligne tenants.
 FOR f IN SELECT p.oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','qerp_module_internal') AND p.proname ~ '^(production_|pp_)' AND p.prokind='f'
     AND p.prosrc ~ 'FROM public\.tenants \w+ WHERE \w+\.id=\w+ FOR UPDATE'
 LOOP
  def:=pg_catalog.pg_get_functiondef(f.oid);
  changed:=regexp_replace(def,'(FROM public\.tenants \w+ WHERE \w+\.id=\w+ FOR) UPDATE','\1 NO KEY UPDATE','g');
  EXECUTE changed; n_lock:=n_lock+1;
 END LOOP;
 IF n_lock=0 THEN RAISE EXCEPTION 'V380 : aucun verrou tenants trouvé dans les fonctions Production'; END IF;
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN ('public','qerp_module_internal') AND p.proname ~ '^(production_|pp_)'
     AND p.prosrc ~ 'FROM public\.tenants \w+ WHERE \w+\.id=\w+ FOR UPDATE') THEN
  RAISE EXCEPTION 'V380 : verrou tenants FOR UPDATE restant dans une fonction Production'; END IF;

 -- PP-7 : la séparation des tâches suit production_settings.approval_second_person.
 FOREACH msg IN ARRAY ARRAY['Un préparateur ne peut pas approuver ou rejeter sa nomenclature',
   'Un contributeur ne peut pas approuver ou rejeter sa gamme','Un contributeur ne peut pas valider sa version'] LOOP
  found:=0;
  FOR f IN SELECT p.oid FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','qerp_module_internal') AND p.proname ~ '^(production_|pp_)' AND p.prokind='f'
      AND strpos(p.prosrc,format('RAISE EXCEPTION %L USING ERRCODE=''42501'';',msg))>0
  LOOP
   def:=pg_catalog.pg_get_functiondef(f.oid);
   changed:=replace(def,format('RAISE EXCEPTION %L USING ERRCODE=''42501'';',msg),
     format('IF qerp_module_internal.pp_second_person(t) THEN RAISE EXCEPTION %L USING ERRCODE=''42501''; END IF;',msg));
   EXECUTE changed; found:=found+1;
  END LOOP;
  IF found=0 THEN RAISE EXCEPTION 'V380 : contrôle « % » introuvable', msg; END IF;
 END LOOP;
END $mig$;

-- 4. PP-8 : la publication passe par un droit distinct, contrôlé avant la chaîne existante.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_publish_right_v380;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_publish_right_v380(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 PERFORM public.require_company_module('Production');
 IF _action IN ('publish_bucket','publish_mps') AND public.has_permission(auth.uid(),'production.plan_publish') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit production.plan_publish requis pour publier' USING ERRCODE='42501';
 END IF;
 RETURN qerp_module_internal.pp_forecast_before_publish_right_v380(_action,_data);
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
