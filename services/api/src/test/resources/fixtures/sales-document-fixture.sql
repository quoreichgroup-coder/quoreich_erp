CREATE SCHEMA IF NOT EXISTS test_support;
CREATE TABLE test_support.sales_actors(company integer,role_name text,actor uuid,PRIMARY KEY(company,role_name));
CREATE TABLE test_support.sales_sources(company integer PRIMARY KEY,tenant uuid,customer uuid,quote uuid,sale uuid,item uuid,warehouse uuid,opportunity uuid);
GRANT USAGE ON SCHEMA test_support TO authenticated;
GRANT SELECT ON test_support.sales_sources,test_support.sales_actors TO authenticated;
CREATE FUNCTION test_support.sales_act(_company integer,_role text) RETURNS void
LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',a.actor,'role','authenticated')::text,true)
  FROM test_support.sales_actors a WHERE a.company=_company AND a.role_name=_role
$$;
-- Two independent active companies with distinct role assignments and product data.
DO $fixture$
DECLARE
  t uuid; actor uuid; customer uuid; quote uuid; sale uuid; so_line uuid; delivery uuid; dl uuid; ret uuid;
  item uuid; warehouse uuid; opp uuid; suffix integer; role_name text;
BEGIN
  FOR suffix IN 1..2 LOOP
    t:=format('70000000-0000-0000-0000-%s',lpad(suffix::text,12,'0'))::uuid;
    INSERT INTO public.tenants(id,name) VALUES(t,'Company '||suffix);
    UPDATE public.company_setup SET status='complete',step=4 WHERE tenant_id=t;
    INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at)
      SELECT t,c.key,'active',now() FROM jsonb_each(public.company_module_catalog()) c
      ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active',activated_at=now();
    FOREACH role_name IN ARRAY ARRAY['sales_manager','inventory_manager','procurement_l1','crm_manager','crm_agent','treasury_clerk','admin'] LOOP
      actor:=gen_random_uuid();
      INSERT INTO auth.users(id) VALUES(actor);
      INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,role_name);
      INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
        SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code=role_name;
      INSERT INTO test_support.sales_actors VALUES(suffix,role_name,actor);
    END LOOP;
    INSERT INTO public.customers(tenant_id,name) VALUES(t,'Test customer') RETURNING id INTO customer;
    INSERT INTO public.items(tenant_id,code,name) VALUES(t,'ITEM','Test item') RETURNING id INTO item;
    INSERT INTO public.warehouses(tenant_id,code,name) VALUES(t,'DEP','Test depot') RETURNING id INTO warehouse;
    INSERT INTO public.item_replenishment_rules(tenant_id,item_id,warehouse_id,method,reorder_point,order_qty)
      VALUES(t,item,warehouse,'reorder_point',1,4);
    INSERT INTO public.quotations(tenant_id,customer_id,created_by) VALUES(t,customer,actor) RETURNING id INTO quote;
    INSERT INTO public.quote_lines(quotation_id,description,quantity,unit_price) VALUES(quote,'Commercial line',1,37);
    INSERT INTO public.sales_orders(tenant_id,customer_id,quotation_id,created_by,status)
      VALUES(t,customer,quote,actor,'confirmed') RETURNING id INTO sale;
    INSERT INTO public.so_lines(so_id,item_id,warehouse_id,description,quantity,unit_price)
      VALUES(sale,item,warehouse,'Commercial line',2.125,37) RETURNING id INTO so_line;
    INSERT INTO public.delivery_notes(tenant_id,so_id,customer_id,created_by,dn_number)
      VALUES(t,sale,customer,actor,'') RETURNING id INTO delivery;
    INSERT INTO public.dn_lines(dn_id,so_line_id,description,quantity,unit_price)
      VALUES(delivery,so_line,'Commercial line',1,37) RETURNING id INTO dl;
    INSERT INTO public.customer_returns(tenant_id,return_number,dn_id,customer_id,return_date,reason,created_by)
      VALUES(t,'RET-TEST',delivery,customer,current_date,'Test',actor) RETURNING id INTO ret;
    INSERT INTO public.customer_return_lines(tenant_id,return_id,dn_line_id,description,quantity,unit_price)
      VALUES(t,ret,dl,'Commercial line',1,37);
    INSERT INTO public.crm_opportunities(tenant_id,name,stage,customer_id,converted_quotation_id)
      VALUES(t,'Source opportunity','won',customer,quote) RETURNING id INTO opp;
    INSERT INTO test_support.sales_sources VALUES(suffix,t,customer,quote,sale,item,warehouse,opp);
  END LOOP;
END $fixture$;
