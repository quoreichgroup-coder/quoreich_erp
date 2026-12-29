-- V565 : Arrêts, lot C « rapport officiel », première partie : droit, réglages, durées à vérifier, causes gardées avec le quart approuvé.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Publier un rapport officiel est un droit à part : approuver un quart ne le donne pas.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.publish','downtime','publish','Publier ou retirer un rapport officiel des arrêts');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','downtime.publish'),('downtime_manager','downtime.publish');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.is_system AND p.permission_code='downtime.publish'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Règles de la société. long_stop_hours vide : aucune durée n'est à vérifier. Un écran qui ne les envoie pas les laisse inchangées.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_settings
  ADD COLUMN long_stop_hours integer DEFAULT 24 CHECK (long_stop_hours BETWEEN 1 AND 8760),
  ADD COLUMN publication_second_person boolean NOT NULL DEFAULT false;

SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce(s.approval_requires_ack,false) AS approval_requires_ack,',
   'coalesce(s.approval_requires_ack,false) AS approval_requires_ack,CASE WHEN s.tenant_id IS NULL THEN 24 ELSE s.long_stop_hours END AS long_stop_hours,coalesce(s.publication_second_person,false) AS publication_second_person,'),
  ('approval_requires_ack,updated_by)','approval_requires_ack,long_stop_hours,publication_second_person,updated_by)'),
  ('setting.approval_requires_ack,false),actor)',
   'setting.approval_requires_ack,false),CASE WHEN _data ? ''long_stop_hours'' THEN nullif(_data->>''long_stop_hours'','''')::integer WHEN setting.tenant_id IS NULL THEN 24 ELSE setting.long_stop_hours END,coalesce((_data->>''publication_second_person'')::boolean,setting.publication_second_person,false),actor)'),
  ('approval_requires_ack=excluded.approval_requires_ack,',
   'approval_requires_ack=excluded.approval_requires_ack,long_stop_hours=excluded.long_stop_hours,publication_second_person=excluded.publication_second_person,')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Durée à vérifier : acceptée avec un motif, pour ces heures-là. Une correction des heures la rend de nouveau à vérifier.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.downtime_stop_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  stop_id uuid NOT NULL,
  started_at timestamptz NOT NULL, ended_at timestamptz NOT NULL CHECK (ended_at>started_at),
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  actor_id uuid NOT NULL, reviewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,stop_id,started_at,ended_at),
  FOREIGN KEY (tenant_id,stop_id) REFERENCES public.downtime_stops(tenant_id,id) ON DELETE CASCADE
);

-- Seuil en vigueur ; NULL : contrôle éteint. Sans réglage enregistré, la valeur par défaut.
CREATE FUNCTION qerp_module_internal.dt_long_stop(_tenant uuid) RETURNS interval
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT make_interval(hours=>CASE WHEN s.tenant_id IS NULL THEN 24 ELSE s.long_stop_hours END) FROM (SELECT 1) k LEFT JOIN public.downtime_settings s ON s.tenant_id=_tenant
$fn$;

-- Arrêts clos plus longs que le seuil et que personne n'a acceptés. Un arrêt ouvert n'a pas encore de durée à accepter.
-- Pas de SET : PostgreSQL doit pouvoir intégrer la fonction, sinon chaque ligne du registre relirait tous les arrêts.
CREATE FUNCTION qerp_module_internal.dt_to_review(_tenant uuid) RETURNS TABLE(id uuid)
LANGUAGE sql STABLE AS $fn$
  SELECT x.id FROM public.downtime_stops x WHERE x.tenant_id=_tenant AND x.status='CLOSED' AND x.ended_at-x.started_at>(SELECT qerp_module_internal.dt_long_stop(_tenant))
    AND NOT EXISTS (SELECT 1 FROM public.downtime_stop_reviews r WHERE r.tenant_id=_tenant AND r.stop_id=x.id AND r.started_at=x.started_at AND r.ended_at=x.ended_at)
$fn$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_stop_json(uuid,uuid)'::regprocedure,
  '''observation'',x.observation,',
  '''observation'',x.observation,''to_review'',x.id IN (SELECT v.id FROM qerp_module_internal.dt_to_review(_tenant) v WHERE v.id=_id),
    ''review'',(SELECT jsonb_build_object(''reason'',v.reason,''actor'',f.full_name,''at'',qerp_module_internal.dt_local(v.reviewed_at,z.timezone)) FROM public.downtime_stop_reviews v
      LEFT JOIN public.profiles f ON f.id=v.actor_id WHERE v.tenant_id=x.tenant_id AND v.stop_id=x.id AND v.started_at=x.started_at AND v.ended_at=x.ended_at),');

SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''correct'',''confirm_running'',','''correct'',''accept_duration'',''confirm_running'','),
  -- Registre : « à traiter » compte aussi les durées à vérifier, et un filtre les isole.
  ('OR x.status=''OPEN'' OR x.status<>''CANCELLED'' AND','OR x.status=''OPEN'' OR x.id IN (SELECT v.id FROM qerp_module_internal.dt_to_review(t) v) OR x.status<>''CANCELLED'' AND'),
  ('AND ((_data->>''to_qualify'')::boolean IS NOT TRUE','AND ((_data->>''to_review'')::boolean IS NOT TRUE OR x.id IN (SELECT v.id FROM qerp_module_internal.dt_to_review(t) v))
          AND ((_data->>''to_qualify'')::boolean IS NOT TRUE'),
  ('''open'',(SELECT count(*) FROM public.downtime_stops WHERE tenant_id=t AND status=''OPEN''),',
   '''open'',(SELECT count(*) FROM public.downtime_stops WHERE tenant_id=t AND status=''OPEN''),
      ''to_review'',(SELECT count(*) FROM qerp_module_internal.dt_to_review(t)),
      -- Une ligne suivie sans aucun quart depuis une semaine : aucun temps requis, donc aucune disponibilité, sans que rien ne le dise.
      ''lines_without_shift'',(SELECT coalesce(jsonb_agg(jsonb_build_object(''id'',l.id,''code'',l.code,''name'',l.name) ORDER BY l.code),''[]'') FROM public.downtime_lines l
        WHERE l.tenant_id=t AND EXISTS (SELECT 1 FROM public.downtime_points p WHERE p.tenant_id=t AND p.line_id=l.id AND p.active)
          AND NOT EXISTS (SELECT 1 FROM qerp_module_internal.dt_shift_windows(t,l.id,now()-interval ''7 days'',now()))),'),
  ('IF _action=''correct'' THEN
      IF public.has_permission(actor,''downtime.correct'')',
   'IF _action=''accept_duration'' THEN
      IF public.has_permission(actor,''downtime.approve'') IS NOT TRUE THEN RAISE EXCEPTION ''Droit d''''approbation des quarts requis pour accepter une durée'' USING ERRCODE=''42501''; END IF;
    ELSIF _action=''correct'' THEN
      IF public.has_permission(actor,''downtime.correct'')'),
  ('ELSIF _action=''cancel'' THEN
      _text',
   'ELSIF _action=''accept_duration'' THEN
      _note := nullif(btrim(_data->>''reason''),'''');
      IF _note IS NULL OR length(_note)>500 THEN RAISE EXCEPTION ''Motif de l''''acceptation requis (500 caractères au plus)'' USING ERRCODE=''22023''; END IF;
      IF stop.status=''OPEN'' THEN RAISE EXCEPTION ''L''''arrêt % est encore ouvert : sa durée n''''est pas connue'',stop.number USING ERRCODE=''22023''; END IF;
      IF NOT EXISTS (SELECT 1 FROM qerp_module_internal.dt_to_review(t) v WHERE v.id=stop.id) THEN RAISE EXCEPTION ''La durée de l''''arrêt % n''''est pas à vérifier'',stop.number USING ERRCODE=''22023''; END IF;
      IF stop.created_by=actor AND coalesce((SELECT s.approval_second_person FROM public.downtime_settings s WHERE s.tenant_id=t),true) THEN
        RAISE EXCEPTION ''Une autre personne que celle qui a déclaré l''''arrêt doit accepter sa durée (Paramètres des arrêts)'' USING ERRCODE=''22023'';
      END IF;
      INSERT INTO public.downtime_stop_reviews(tenant_id,stop_id,started_at,ended_at,reason,actor_id) VALUES (t,stop.id,stop.started_at,stop.ended_at,_note,actor);

    ELSIF _action=''cancel'' THEN
      _text')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. La photographie d'un quart garde aussi ses causes, avec leurs arrêts : un arrêt à cheval sur deux quarts comptera une fois.
--    Le rapport vivant ne rend pas ces listes, sauf demande.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_report(text,jsonb)'::regprocedure,
  'count(DISTINCT l.stop_id) AS stops
        FROM losses',
  'count(DISTINCT l.stop_id) AS stops,CASE WHEN _data->>''with_stops''=''true'' THEN jsonb_agg(DISTINCT l.stop_id) END AS stop_ids
        FROM losses');
SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_shift_sheet(uuid,uuid,date,uuid)'::regprocedure,v.old,v.new) FROM (VALUES
  ('report := public.downtime_report(''summary'',ask);','report := public.downtime_report(''summary'',ask||''{"with_stops":true}'');'),
  ('''facts'',facts,','''facts'',facts,''causes'',report->''pareto'',')) v(old,new);
SELECT qerp_module_internal.patch_function('public.downtime_shift(text,jsonb)'::regprocedure,'sheet-''facts''-''from_at''-''until_at''','sheet-''facts''-''from_at''-''until_at''-''causes''');

ALTER TABLE public.downtime_stop_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.downtime_stop_reviews FROM PUBLIC,anon,authenticated,service_role;
CREATE POLICY company_module_read ON public.downtime_stop_reviews AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_insert ON public.downtime_stop_reviews AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_update ON public.downtime_stop_reviews AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Downtime'))) WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_delete ON public.downtime_stop_reviews AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Downtime')));
REVOKE ALL ON FUNCTION qerp_module_internal.dt_long_stop(uuid),qerp_module_internal.dt_to_review(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
