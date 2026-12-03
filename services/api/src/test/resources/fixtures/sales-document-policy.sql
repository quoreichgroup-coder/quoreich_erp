-- Evaluate the installed SELECT policy expressions against a synthetic tenant_id, without reading a Sales row.
DO $test$
DECLARE permits text; restricts text; visible boolean;
BEGIN
  PERFORM test_support.sales_act(1,'inventory_manager');
  ASSERT current_user='qerp_api' AND row_security_active('public.sales_orders');
  ASSERT public.company_module_active('Sales') AND NOT public.can_access_alert_module('Sales');
  SELECT string_agg('('||qual||')',' OR ') FILTER (WHERE permissive='PERMISSIVE'),
         string_agg('('||qual||')',' AND ') FILTER (WHERE permissive='RESTRICTIVE')
    INTO permits,restricts FROM pg_policies
    WHERE schemaname='public' AND tablename='sales_orders' AND cmd IN ('ALL','SELECT')
      AND ('public'=ANY(roles) OR 'authenticated'=ANY(roles));
  EXECUTE format('SELECT (%s) AND (%s) FROM (VALUES ($1)) AS candidate(tenant_id)',
    coalesce(permits,'false'),coalesce(restricts,'true')) INTO visible
    USING (SELECT s.tenant FROM test_support.sales_sources s WHERE s.company=1);
  ASSERT visible IS FALSE,'The installed Sales read policies accept the Inventory-only fixture';
END $test$;
