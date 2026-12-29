-- V556 : Production, rôles et pilotage (audit du 28/12/2026, lot 4 : D7, D25, D26, D27, D28).
--
--   rôles       opérateur, planificateur, responsable de production, pour toutes les sociétés. Aucun ne porte
--               production.settings : le paramétrage reste à l'administrateur ;
--   export      droit production.export, donné aux rôles qui lisaient déjà la Production : personne ne perd l'export ;
--   dashboard   ordres à traiter, en retard, manquants, à clôturer, en-cours, validations en attente, respect des délais ;
--   comptes     les rôles d'en-cours passent du groupe Stocks au groupe Production ;
--   requêtes    réponses rejouables gardées un nombre de jours réglable, puis effacées au fil de l'eau ;
--   temps réel  une ligne par société signale tout changement : les tables Production restent fermées.

-- ─── 1. Droit d'export et rôles standard ───
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('production.export','production','export','Exporter les listes de la Production');
INSERT INTO public.erp_system_roles(code,label,module) VALUES
 ('production_operator','Opérateur de production','production'),
 ('production_planner','Planificateur de production','production'),
 ('production_manager','Responsable de production','production');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT v.r,p.code FROM (VALUES
  ('admin',ARRAY['production.export']),
  ('production_operator',ARRAY['production.read','production.execute','documents.attach']),
  ('production_planner',ARRAY['production.read','production.manage','production.order','production.plan_publish','production.export','documents.attach']),
  ('production_manager',ARRAY['production.read','production.manage','production.approve','production.order','production.execute','production.close',
    'production.plan_publish','production.resources_manage','production.export','documents.attach'])) AS v(r,codes)
 JOIN public.erp_permission_catalog p ON p.code=ANY(v.codes);
-- Sociétés existantes : seulement ces rôles et ce droit (même règle que V402 et V561).
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_roles(tenant_id,name,description,is_system,code)
SELECT t.id,
       CASE WHEN EXISTS (SELECT 1 FROM public.erp_roles x WHERE x.tenant_id=t.id AND x.name=s.label) THEN s.label||' (système)' ELSE s.label END,
       'Rôle système',true,s.code
  FROM public.tenants t CROSS JOIN public.erp_system_roles s
 WHERE s.code IN ('production_operator','production_planner','production_manager')
   AND NOT EXISTS (SELECT 1 FROM public.erp_roles r WHERE r.tenant_id=t.id AND r.code=s.code);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.code IN ('production_operator','production_planner','production_manager') OR (r.is_system AND r.code='admin' AND p.permission_code='production.export')
ON CONFLICT DO NOTHING;
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT DISTINCT p.role_id,'production.export' FROM public.erp_role_permissions p JOIN public.erp_roles r ON r.id=p.role_id
 WHERE r.code IS NULL AND p.permission_code IN ('production.read','production.manage','production.order','production.execute','production.close')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$    'can_close',coalesce(public.has_permission(actor,'production.close'),false),$o$,
$n$    'can_close',coalesce(public.has_permission(actor,'production.close'),false),
    'can_export',coalesce(public.has_permission(actor,'production.export'),false),$n$);

-- ─── 2. Comptes de la Production dans leur propre groupe ───
UPDATE public.posting_roles SET module='PRD' WHERE code IN ('PRODUCTION_WIP','PRODUCTION_WIP_VARIATION');

-- ─── 3. Conservation des réponses rejouables ───
ALTER TABLE public.production_settings ADD COLUMN request_retention_days integer NOT NULL DEFAULT 90
 CHECK (request_retention_days BETWEEN 30 AND 3650);
COMMENT ON COLUMN public.production_settings.request_retention_days IS 'Durée de conservation des réponses rejouables après une coupure réseau (V556)';
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_exec_settings(uuid)',
$o$s.auto_receipt:=false;$o$, $n$s.auto_receipt:=false; s.request_retention_days:=90;$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'auto_receipt',coalesce(s.auto_receipt,false),$o$,
$n$'auto_receipt',coalesce(s.auto_receipt,false),'request_retention_days',coalesce(s.request_retention_days,90),$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'missing_cost_control','auto_receipt']<>'{}'::jsonb THEN$o$, $n$'missing_cost_control','auto_receipt','request_retention_days']<>'{}'::jsonb THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$  IF _data ? 'over_receipt_pct' THEN$o$,
$n$  IF _data ? 'request_retention_days' AND (jsonb_typeof(_data->'request_retention_days') IS DISTINCT FROM 'number'
     OR (_data->>'request_retention_days') !~ '^[0-9]{2,4}$' OR (_data->>'request_retention_days')::integer NOT BETWEEN 30 AND 3650) THEN
   RAISE EXCEPTION 'Conservation des requêtes : 30 à 3650 jours requis' USING ERRCODE='22023'; END IF;
  IF _data ? 'over_receipt_pct' THEN$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$'auto_receipt',s.auto_receipt);$o$, $n$'auto_receipt',s.auto_receipt,'request_retention_days',s.request_retention_days);$n$);
SELECT qerp_module_internal.patch_function('public.production_settings(text,jsonb)',
$o$auto_receipt=(after_value->>'auto_receipt')::boolean,$o$,
$n$auto_receipt=(after_value->>'auto_receipt')::boolean,request_retention_days=(after_value->>'request_retention_days')::integer,$n$);

-- Sans date, une réponse ne s'efface jamais : les lignes déjà présentes comptent à partir de cette migration.
ALTER TABLE public.production_version_requests ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
-- Chaque écriture efface au plus 20 réponses périmées de sa société : ni tâche planifiée, ni longue suppression.
CREATE FUNCTION qerp_module_internal.pp_purge_requests() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 EXECUTE format('DELETE FROM %1$s x USING (SELECT y.actor_id,y.request_id FROM %1$s y WHERE y.tenant_id=$1 AND y.created_at<$2
   ORDER BY y.created_at LIMIT 20 FOR UPDATE SKIP LOCKED) old WHERE x.tenant_id=$1 AND x.actor_id=old.actor_id AND x.request_id=old.request_id',TG_RELID::regclass)
 USING NEW.tenant_id,now()-make_interval(days=>(qerp_module_internal.pp_exec_settings(NEW.tenant_id)).request_retention_days);
 RETURN NULL;
END $fn$;
DO $mig$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['production_bom_requests','production_resource_requests','production_routing_requests','production_version_requests','production_order_requests'] LOOP
  EXECUTE format('CREATE INDEX %I ON public.%I(tenant_id,created_at)',tab||'_age',tab);
  EXECUTE format('CREATE TRIGGER trg_pp_purge_requests AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.pp_purge_requests()',tab);
 END LOOP;
END $mig$;

-- ─── 4. Tableau de bord ───
-- Les montants d'en-cours et les fiches à valider demandent le même droit que leurs écrans (wip_preview, V382).
-- Chaque compteur d'ordres suit exactement le filtre de la liste qu'il ouvre (pp_order_list, V555).
CREATE FUNCTION qerp_module_internal.pp_order_dashboard(_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; run public.production_wip_runs; month_end date:=date_trunc('month',CURRENT_DATE)::date-1; due numeric; now_value numeric; state text;
 sees boolean:=coalesce(public.has_permission(auth.uid(),'production.read'),false) OR coalesce(public.has_permission(auth.uid(),'production.manage'),false)
  OR coalesce(public.has_permission(auth.uid(),'production.close'),false);
BEGIN
 SELECT jsonb_build_object('created',count(*) FILTER (WHERE o.status='created'),'released',count(*) FILTER (WHERE o.status='released'),
   'completed',count(*) FILTER (WHERE o.status='completed'),
   'late',count(*) FILTER (WHERE o.status IN ('created','released') AND o.due_date<CURRENT_DATE),
   'missing',count(*) FILTER (WHERE o.status IN ('created','released') AND qerp_module_internal.pp_order_missing_count(_tenant,o.id,o.issue_warehouse_id)>0))
 INTO result FROM public.production_orders o WHERE o.tenant_id=_tenant AND o.status IN ('created','released','completed');

 IF sees THEN
 SELECT coalesce(sum((r->>'value')::numeric),0) INTO now_value FROM jsonb_array_elements(qerp_module_internal.pp_wip_rows(_tenant,CURRENT_DATE)) r;
 SELECT x.* INTO run FROM public.production_wip_runs x WHERE x.tenant_id=_tenant AND x.wip_date=month_end AND x.cancelled_at IS NULL;
 IF FOUND THEN due:=run.total; state:=CASE WHEN qerp_module_internal.pp_wip_stale(run) THEN 'stale' ELSE 'posted' END;
 ELSE
  SELECT coalesce(sum((r->>'value')::numeric),0) INTO due FROM jsonb_array_elements(qerp_module_internal.pp_wip_rows(_tenant,month_end)) r;
  state:=CASE WHEN due>0 THEN 'to_post' ELSE 'none' END;
 END IF;
 END IF;

 RETURN jsonb_build_object('tenant_id',_tenant,'today',CURRENT_DATE,'orders',result,
  'wip',CASE WHEN sees THEN jsonb_build_object('value',now_value,'month_end',month_end,'month_total',due,'month_state',state) END,
  'reviews',CASE WHEN sees THEN jsonb_build_object(
   'boms',(SELECT count(*) FROM public.production_boms x WHERE x.tenant_id=_tenant AND x.state='submitted'),
   'routings',(SELECT count(*) FROM public.production_routings x WHERE x.tenant_id=_tenant AND x.state='submitted'),
   'versions',(SELECT count(*) FROM public.production_versions x WHERE x.tenant_id=_tenant AND x.state='submitted')) END,
  -- Un ordre est fini à la date de sa dernière confirmation, pas à celle du clic. Sans date de besoin, aucun retard ne se juge.
  'months',(SELECT jsonb_agg(jsonb_build_object('month',to_char(m.start,'YYYY-MM'),'partial',m.start=date_trunc('month',CURRENT_DATE),
     'on_time',coalesce(f.on_time,0),'late',coalesce(f.late,0),'no_due',coalesce(f.no_due,0)) ORDER BY m.start)
    FROM generate_series(date_trunc('month',CURRENT_DATE)-interval '5 months',date_trunc('month',CURRENT_DATE),interval '1 month') m(start)
    LEFT JOIN (SELECT date_trunc('month',d.finished) AS start,count(*) FILTER (WHERE d.finished<=d.due_date) AS on_time,
      count(*) FILTER (WHERE d.finished>d.due_date) AS late,count(*) FILTER (WHERE d.due_date IS NULL) AS no_due
     FROM (SELECT o.due_date,coalesce((SELECT max(c.confirmation_date) FROM public.production_order_confirmations c
         WHERE c.tenant_id=_tenant AND c.order_id=o.id AND c.reversal_of IS NULL AND NOT c.reversed),o.completed_at::date) AS finished
       FROM public.production_orders o WHERE o.tenant_id=_tenant AND o.status IN ('completed','closed')) d
     GROUP BY 1) f ON f.start=m.start));
END $fn$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$ IF _action IN ('context','list','read') THEN$o$, $n$ IF _action IN ('context','list','read','dashboard') THEN$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.pp_order_before_wip_v382(text,jsonb)',
$o$  IF _action='context' THEN$o$,
$n$  IF _action='dashboard' THEN
   IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   RETURN qerp_module_internal.pp_order_dashboard(t);
  ELSIF _action='context' THEN$n$);

-- ─── 5. Temps réel ───
-- Écrit à la validation de la transaction : deux déclarations simultanées ne s'attendent pas pendant leur calcul (même forme que V564).
CREATE TABLE public.production_signals (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
 changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.production_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.production_signals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.production_signals TO authenticated;
CREATE POLICY "Lecture société" ON public.production_signals FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.production_signals AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_insert ON public.production_signals AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_update ON public.production_signals AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Production'))) WITH CHECK ((SELECT public.company_module_active('Production')));
CREATE POLICY company_module_delete ON public.production_signals AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Production')));
CREATE FUNCTION qerp_module_internal.pp_signal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 INSERT INTO public.production_signals AS s(tenant_id) VALUES (NEW.tenant_id)
 ON CONFLICT (tenant_id) DO UPDATE SET changed_at=clock_timestamp() WHERE s.xmin::text<>(pg_current_xact_id()::xid)::text;
 RETURN NULL;
END $fn$;
DO $mig$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['production_orders','production_wip_runs','production_boms','production_routings','production_versions'] LOOP
  EXECUTE format('CREATE CONSTRAINT TRIGGER trg_pp_signal AFTER INSERT OR UPDATE ON public.%I DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.pp_signal()',tab);
 END LOOP;
END $mig$;
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE ON public.production_signals FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();

SELECT public.install_tenant_isolation_triggers();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
