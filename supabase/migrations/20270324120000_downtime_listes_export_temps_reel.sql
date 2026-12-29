-- V564 : Arrêts, standards communs des modules : recherche et bornes des listes, droit d'export, rafraîchissement des écrans.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Droit d'export. Qui lisait les arrêts pouvait les exporter : tous ces rôles, ceux de la société compris, le gardent.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.export','downtime','export','Exporter les arrêts');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT role_code,'downtime.export' FROM public.erp_system_role_permissions WHERE permission_code='downtime.read';
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT role_id,'downtime.export' FROM public.erp_role_permissions WHERE permission_code='downtime.read'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Listes : 500 lignes par défaut, 2 000 au plus, le total toujours rendu. Le registre se cherche et se limite à ce qui reste à traiter.
-- ───────────────────────────────────────────────────────────────────────────────
SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce(_data->>''limit'',''25'') !~ ''^[0-9]{1,3}$''','coalesce(_data->>''limit'',''500'') !~ ''^[0-9]{1,4}$'''),
  ('least(greatest(coalesce((_data->>''limit'')::integer,25),1),100)','least(greatest(coalesce((_data->>''limit'')::integer,500),1),2000)'),
  ('AND (nullif(_data->>''point_id'','''') IS NULL OR x.point_id=(_data->>''point_id'')::uuid)',
   'AND (nullif(_data->>''point_id'','''') IS NULL OR x.point_id=(_data->>''point_id'')::uuid)
          AND (nullif(btrim(_data->>''search''),'''') IS NULL OR EXISTS (SELECT 1 FROM public.downtime_points p LEFT JOIN public.inventory_equipment q ON q.tenant_id=t AND q.id=x.equipment_id
            LEFT JOIN public.eam_notifications n ON n.tenant_id=t AND n.id=x.notification_id
            WHERE p.tenant_id=t AND p.id=x.point_id AND strpos(lower(concat_ws('' '',x.number,l.code,p.code,p.name,q.code,n.number,x.observation)),lower(btrim(_data->>''search'')))>0))
          -- À traiter : encore ouvert, ou sans motif.
          AND ((_data->>''todo'')::boolean IS NOT TRUE OR x.status=''OPEN'' OR x.status<>''CANCELLED'' AND EXISTS (SELECT 1 FROM public.downtime_stop_segments g
            WHERE g.tenant_id=t AND g.stop_id=x.id AND g.reason_id IS NULL))')) v(old,new);
SELECT qerp_module_internal.patch_function('public.downtime_shift(text,jsonb)'::regprocedure,
  'least(greatest(coalesce((_data->>''limit'')::integer,25),1),200)','least(greatest(coalesce((_data->>''limit'')::integer,500),1),2000)');

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Temps réel. Les tables des arrêts restent fermées : une ligne par société dit seulement que quelque chose a changé.
--    Écrite à la validation de la transaction : deux déclarations simultanées ne s'attendent pas pendant leur calcul.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.downtime_signals (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.downtime_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.downtime_signals FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.downtime_signals TO authenticated;
CREATE POLICY "Lecture société" ON public.downtime_signals FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.downtime_signals AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_insert ON public.downtime_signals AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_update ON public.downtime_signals AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Downtime'))) WITH CHECK ((SELECT public.company_module_active('Downtime')));
CREATE POLICY company_module_delete ON public.downtime_signals AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Downtime')));

CREATE FUNCTION qerp_module_internal.dt_signal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  INSERT INTO public.downtime_signals AS s(tenant_id) VALUES (NEW.tenant_id)
  ON CONFLICT (tenant_id) DO UPDATE SET changed_at=clock_timestamp() WHERE s.xmin::text<>(pg_current_xact_id()::xid)::text;
  RETURN NULL;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.dt_signal() FROM PUBLIC,anon,authenticated,service_role;

CREATE CONSTRAINT TRIGGER trg_dt_signal AFTER INSERT OR UPDATE ON public.downtime_stops DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.dt_signal();
CREATE CONSTRAINT TRIGGER trg_dt_signal AFTER INSERT OR UPDATE ON public.downtime_point_checks DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.dt_signal();
CREATE CONSTRAINT TRIGGER trg_dt_signal AFTER INSERT OR UPDATE ON public.downtime_shift_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.dt_signal();
CREATE TRIGGER trg_zz_realtime_notify AFTER INSERT OR UPDATE ON public.downtime_signals FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_change();

SELECT public.install_tenant_isolation_triggers();
