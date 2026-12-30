DO $test$
DECLARE
  a test_support.sales_sources%ROWTYPE; b test_support.sales_sources%ROWTYPE;
  relation text; role_name text; n integer; bundle jsonb; reservation jsonb; option_row jsonb;
  new_opp uuid; new_quote uuid; new_sale uuid; new_line uuid;
BEGIN
  ASSERT current_user='qerp_api' AND session_user='qerp_api';
  ASSERT row_security_active('public.sales_orders') AND row_security_active('public.so_lines');
  SELECT * INTO STRICT a FROM test_support.sales_sources WHERE company=1;
  SELECT * INTO STRICT b FROM test_support.sales_sources WHERE company=2;
  -- This fixture's seed linked the original pair explicitly, outside the conversion workflow.
  PERFORM test_support.sales_act(1,'admin');
  PERFORM public.review_crm_conversion_link(a.opportunity,a.quote,true);
  FOREACH role_name IN ARRAY ARRAY['inventory_manager','procurement_l1','crm_agent','treasury_clerk','sales_manager'] LOOP
    PERFORM test_support.sales_act(1,role_name);
    ASSERT public.get_user_tenant_id(auth.uid())=a.tenant;
    ASSERT public.can_access_alert_module('Sales')=(role_name='sales_manager');
    FOREACH relation IN ARRAY ARRAY['quotations','quote_lines','sales_orders','so_lines','delivery_notes','dn_lines',
                                    'customer_returns','customer_return_lines'] LOOP
      EXECUTE format('SELECT count(*) FROM public.%I',relation) INTO n;
      ASSERT n=CASE WHEN role_name='sales_manager' THEN 1 ELSE 0 END,
        format('Unexpected %s row count for %s: %s',relation,role_name,n);
    END LOOP;
    IF role_name IN ('inventory_manager','procurement_l1') THEN
      SELECT to_jsonb(r) INTO STRICT reservation FROM public.stock_planning_reservations() r;
      ASSERT reservation=jsonb_build_object('tenant_id',a.tenant,'item_id',a.item,'warehouse_id',a.warehouse,'remaining',2.125);
      ASSERT (SELECT reserved=2.125 FROM public.stock_projection_by_warehouse_view WHERE warehouse_id=a.warehouse AND item_id=a.item);
      ASSERT (SELECT reserved=2.125 FROM public.replenishment_rule_scope_view WHERE warehouse_id=a.warehouse AND item_id=a.item);
      ASSERT NOT EXISTS (SELECT FROM public.sales_cycle_view) AND NOT EXISTS (SELECT FROM public.sales_sla_view)
        AND NOT EXISTS (SELECT FROM public.sales_kpis_view) AND NOT EXISTS (SELECT FROM public.sales_pipeline_view);
      ASSERT public.crm_opportunity_quote(a.opportunity) IS NULL AND NOT EXISTS (SELECT FROM public.crm_converted_quotations());
      ASSERT NOT EXISTS (SELECT FROM public.ar_advance_order_options(a.customer));
    END IF;
  END LOOP;

  PERFORM test_support.sales_act(1,'crm_manager');
  ASSERT NOT public.can_access_alert_module('Sales');
  bundle:=public.crm_opportunity_quote(a.opportunity);
  ASSERT bundle#>>'{quote,id}'=a.quote::text AND bundle#>>'{salesOrder,id}'=a.sale::text;
  ASSERT (bundle#>>'{lines,0,unit_price}')::numeric=37;
  ASSERT public.crm_opportunity_quote(b.opportunity) IS NULL;
  ASSERT (SELECT array_agg(quotation_id) FROM public.crm_converted_quotations())=ARRAY[a.quote];
  INSERT INTO public.crm_opportunities(tenant_id,name,stage,customer_id,amount)
    VALUES(a.tenant,'New conversion','proposal',a.customer,22) RETURNING id INTO new_opp;
  new_quote:=public.convert_opportunity_to_quote(new_opp,a.customer,current_date+7);
  ASSERT public.crm_opportunity_quote(new_opp)#>>'{quote,id}'=new_quote::text;
  PERFORM test_support.sales_act(1,'crm_agent');
  bundle:=public.crm_opportunity_quote(a.opportunity);
  ASSERT bundle#>>'{quote,id}'=a.quote::text AND bundle#>>'{quote,total}' IS NULL
    AND bundle#>>'{lines,0,unit_price}' IS NULL AND bundle#>>'{lines,0,total}' IS NULL;
  BEGIN
    UPDATE public.crm_opportunities SET converted_quotation_id=new_quote WHERE id=a.opportunity;
    RAISE EXCEPTION 'Unverified conversion link accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  PERFORM test_support.sales_act(1,'sales_manager');
  ASSERT NOT EXISTS(SELECT FROM public.sales_orders WHERE id=b.sale);
  ASSERT (SELECT count(*)=1 FROM public.sales_kpis_view WHERE tenant_id=a.tenant);
  ASSERT EXISTS(SELECT FROM public.sales_cycle_view WHERE so_id=a.sale);
  ASSERT EXISTS(SELECT FROM public.sales_sla_view WHERE so_id=a.sale);
  ASSERT EXISTS(SELECT FROM public.sales_pipeline_view WHERE tenant_id=a.tenant AND stage='sales_order');
  new_quote:=public.create_sales_quotation(a.customer,current_date,current_date+7,
    jsonb_build_array(jsonb_build_object('item_id',a.item,'description','Accepted price','quantity',2,'unit_price',17.125,
      'price_unit','unité','price_currency','XOF','price_source','manual')));
  SELECT id INTO STRICT new_line FROM public.quote_lines WHERE quotation_id=new_quote;
  new_sale:=public.create_sales_order_from_quote(new_quote,
    jsonb_build_array(jsonb_build_object('quote_line_id',new_line,'quantity',1)),current_date);
  ASSERT EXISTS(SELECT FROM public.so_lines WHERE so_id=new_sale AND quote_line_id=new_line
    AND price_source='manual' AND price_amount='17.125' AND price_currency='XOF');
  PERFORM test_support.sales_act(1,'crm_manager');
  ASSERT NOT EXISTS(SELECT FROM public.crm_converted_quotations() WHERE quotation_id=new_quote);

  PERFORM test_support.sales_act(1,'treasury_clerk');
  SELECT to_jsonb(o) INTO STRICT option_row FROM public.ar_advance_order_options(a.customer) o;
  ASSERT option_row->>'id'=a.sale::text AND option_row ? 'so_number'
    AND (option_row-'id'-'so_number')='{}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM public.ar_advance_order_options(b.customer));

  PERFORM test_support.sales_act(1,'admin');
  PERFORM public.deactivate_company_module('Sales');
  PERFORM test_support.sales_act(1,'sales_manager');
  ASSERT NOT EXISTS(SELECT FROM public.quotations) AND NOT EXISTS(SELECT FROM public.sales_orders);
  PERFORM test_support.sales_act(1,'inventory_manager');
  ASSERT NOT EXISTS(SELECT FROM public.stock_planning_reservations());
  PERFORM test_support.sales_act(1,'crm_manager');
  ASSERT public.crm_opportunity_quote(a.opportunity) IS NULL AND NOT EXISTS(SELECT FROM public.crm_converted_quotations());
  PERFORM test_support.sales_act(1,'treasury_clerk');
  ASSERT NOT EXISTS(SELECT FROM public.ar_advance_order_options(a.customer));
END $test$;
