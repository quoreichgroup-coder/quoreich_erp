-- Runs on V171. Company 2 already has an independently prepared quote and an opportunity
-- with a manually seeded pointer. Add a genuine CRM conversion and an authorized Sales order.
DO $fixture$
DECLARE c test_support.sales_sources%ROWTYPE; opp uuid; quote uuid; line uuid;
BEGIN
  SELECT * INTO STRICT c FROM test_support.sales_sources WHERE company=2;
  PERFORM test_support.sales_act(2,'crm_manager');
  INSERT INTO public.crm_opportunities(tenant_id,name,stage,customer_id,amount)
    VALUES(c.tenant,'Historic conversion','won',c.customer,210) RETURNING id INTO opp;
  quote:=public.convert_opportunity_to_quote(opp,c.customer,current_date+7);
  PERFORM test_support.sales_act(2,'sales_manager');
  SELECT l.id INTO STRICT line FROM public.quote_lines l WHERE l.quotation_id=quote;
  PERFORM public.create_sales_order_from_quote(quote,
    jsonb_build_array(jsonb_build_object('quote_line_id',line,'quantity',1)),current_date);
END $fixture$;
