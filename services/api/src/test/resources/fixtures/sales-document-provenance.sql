DO $test$
DECLARE c test_support.sales_sources%ROWTYPE; genuine_opportunity uuid; genuine_quote uuid; actual_order uuid; bundle jsonb;
  candidate uuid;
BEGIN
  ASSERT current_user='qerp_api' AND session_user='qerp_api' AND row_security_active('public.sales_orders');
  SELECT * INTO STRICT c FROM test_support.sales_sources WHERE company=2;
  PERFORM test_support.sales_act(2,'crm_manager');
  ASSERT NOT public.can_access_alert_module('Sales');
  SELECT o.id,o.converted_quotation_id INTO STRICT genuine_opportunity,genuine_quote
    FROM public.crm_opportunities o WHERE o.name='Historic conversion' AND NOT o.conversion_link_verified;
  ASSERT NOT EXISTS(SELECT FROM public.crm_converted_quotations());
  ASSERT public.crm_opportunity_quote(c.opportunity) IS NULL AND public.crm_opportunity_quote(genuine_opportunity) IS NULL;
  UPDATE public.crm_opportunities SET notes='Ordinary edit' WHERE id=c.opportunity;
  BEGIN
    UPDATE public.crm_opportunities SET conversion_link_verified=true WHERE id=c.opportunity;
    RAISE EXCEPTION 'Direct attestation was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.convert_opportunity_to_quote(c.opportunity,c.customer,current_date+7);
    RAISE EXCEPTION 'Pending pointer was accepted by idempotent conversion';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.review_crm_conversion_link(c.opportunity,c.quote,true);
    RAISE EXCEPTION 'CRM reader could attest a historical link';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM test_support.sales_act(1,'admin');
  BEGIN
    PERFORM public.review_crm_conversion_link(genuine_opportunity,genuine_quote,true);
    RAISE EXCEPTION 'Foreign company review was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM test_support.sales_act(2,'admin');
  SELECT s.id INTO STRICT actual_order FROM public.sales_orders s WHERE s.quotation_id=genuine_quote;
  BEGIN
    PERFORM public.review_crm_conversion_link(genuine_opportunity,c.quote,true);
    RAISE EXCEPTION 'Stale pair was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.review_crm_conversion_link(genuine_opportunity,genuine_quote,true);
  PERFORM test_support.sales_act(2,'inventory_manager');
  ASSERT NOT public.can_access_alert_module('CRM') AND NOT public.has_permission(auth.uid(),'crm.convert');
  FOREACH candidate IN ARRAY ARRAY[c.opportunity,genuine_opportunity] LOOP
    BEGIN
      PERFORM public.convert_opportunity_to_quote(candidate,c.customer,current_date+7);
      RAISE EXCEPTION 'Conversion accepted without crm.convert';
    EXCEPTION WHEN SQLSTATE '42501' THEN
      ASSERT SQLERRM='insufficient_role','Both link states must return the same authorization refusal';
    END;
  END LOOP;
  PERFORM test_support.sales_act(2,'crm_manager');
  ASSERT public.convert_opportunity_to_quote(genuine_opportunity,c.customer,current_date+7)=genuine_quote;
  bundle:=public.crm_opportunity_quote(genuine_opportunity);
  ASSERT bundle#>>'{quote,id}'=genuine_quote::text AND bundle#>>'{salesOrder,id}'=actual_order::text;
  ASSERT (bundle#>>'{lines,0,unit_price}')::numeric=210;
  ASSERT (SELECT array_agg(r.quotation_id) FROM public.crm_converted_quotations() r)=ARRAY[genuine_quote];
  ASSERT public.crm_opportunity_quote(c.opportunity) IS NULL;
  PERFORM test_support.sales_act(2,'admin');
  PERFORM public.review_crm_conversion_link(c.opportunity,c.quote,false);
  ASSERT EXISTS(SELECT FROM public.quotations WHERE id=c.quote) AND EXISTS(SELECT FROM public.sales_orders WHERE id=c.sale);
  PERFORM test_support.sales_act(2,'crm_manager');
  ASSERT (SELECT converted_quotation_id IS NULL AND NOT conversion_link_verified FROM public.crm_opportunities WHERE id=c.opportunity);
  genuine_quote:=public.convert_opportunity_to_quote(c.opportunity,c.customer,current_date+7);
  ASSERT genuine_quote<>c.quote AND public.crm_opportunity_quote(c.opportunity)#>>'{quote,id}'=genuine_quote::text;
  ASSERT NOT EXISTS(SELECT FROM public.crm_converted_quotations() WHERE quotation_id=c.quote);
  PERFORM test_support.sales_act(2,'admin');
  PERFORM public.deactivate_company_module('Sales');
  PERFORM test_support.sales_act(2,'crm_manager');
  BEGIN
    PERFORM public.convert_opportunity_to_quote(c.opportunity,c.customer,current_date+7);
    RAISE EXCEPTION 'Inactive Sales permitted conversion';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $test$;
