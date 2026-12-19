BEGIN;
CREATE FUNCTION pg_temp.forecast_refuses(act text,data jsonb,expected text,expected_message text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE state text; message text;
BEGIN
 BEGIN PERFORM public.production_forecast(act,data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT; END;
 IF state IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Expected %, received %',expected,state; END IF;
 IF expected_message IS NOT NULL AND message IS DISTINCT FROM expected_message THEN
  RAISE EXCEPTION 'Expected message %, received %',expected_message,message;
 END IF;
 RAISE NOTICE 'PASS forecast % refused with %',act,expected;
END $fn$;
DO $test$
DECLARE t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 role_id uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); unit uuid;
 line jsonb; data jsonb; first_doc jsonb; second_doc jsonb; res jsonb;
 customer uuid:=gen_random_uuid(); sales_order uuid:=gen_random_uuid(); sale_line uuid:=gen_random_uuid();
target jsonb; target2 jsonb; selection jsonb; mps jsonb; mps_detail jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'Forecast test','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Forecast preparer'),(reader,t,'Forecast reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(role_id,t,'Forecast reader');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(role_id,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reader,role_id,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'F-S','Forecast site','UTC',actor);
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(item,t,'F-P','Forecast product',unit,'manufactured');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 line:=jsonb_build_object('ref','A','site_id',site,'site','F-S','item_id',item,'product','F-P','unit_id',unit,'date','2027-01-01','quantity','9007199254740993.000000001');
 data:=jsonb_build_object('expected_tenant',t,'filename','winter.csv','request_id',gen_random_uuid(),'lines',jsonb_build_array(line,line||'{"ref":"B","quantity":"0.000000009"}'));
 first_doc:=public.production_forecast('save',data);
 IF (first_doc->>'version')::int<>1 OR first_doc->'demands'->0->>'quantity'<>'9007199254740993.000000010' OR
  jsonb_array_length(first_doc->'demands'->0->'sources')<>2 THEN RAISE EXCEPTION 'Unexpected forecast %',first_doc; END IF;
 RAISE NOTICE 'PASS version records exact total and individual sources';
 IF public.production_forecast('save',data)<>first_doc THEN RAISE EXCEPTION 'Replay changed forecast'; END IF;
 RAISE NOTICE 'PASS request replay returns the same forecast';
 PERFORM pg_temp.forecast_refuses('save',data||'{"filename":"different.csv"}','22023');
 data:=data||jsonb_build_object('request_id',gen_random_uuid());
 PERFORM pg_temp.forecast_refuses('save',data||jsonb_build_object('lines',jsonb_build_array(line,line)),'22023');
 PERFORM pg_temp.forecast_refuses('save',data||jsonb_build_object('lines',jsonb_build_array(line,line||jsonb_build_object('ref','C','unit_id',gen_random_uuid()))),'22023');
 second_doc:=public.production_forecast('save',data||jsonb_build_object('lines',jsonb_build_array(
  line||'{"quantity":"3"}',line||'{"ref":"B","date":"2027-01-02","quantity":"4"}')));
 IF (second_doc->>'version')::int<>2 OR first_doc<>public.production_forecast('read',jsonb_build_object('expected_tenant',t,'id',first_doc->'id')) THEN RAISE EXCEPTION 'Snapshot changed'; END IF;
 RAISE NOTICE 'PASS next version keeps original snapshot and failed batches consume no version';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 PERFORM pg_temp.forecast_refuses('save',data,'42501');
 res:=public.production_forecast('list',jsonb_build_object('expected_tenant',t,'before',2));
 IF jsonb_array_length(res->'rows')<>1 OR res->'rows'->0->>'id'<>first_doc->>'id' THEN RAISE EXCEPTION 'Cursor failed'; END IF;
 RAISE NOTICE 'PASS reader can page through saved forecasts';
 PERFORM pg_temp.forecast_refuses('read',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',first_doc->'id'),'42501');
 EXECUTE 'RESET ROLE';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 target:=jsonb_build_object('expected_tenant',t,'id',second_doc->'id','site','F-S','product','F-P','date','2027-01-01');
 res:=public.production_forecast('simulate_forecast',target);
 IF (res->>'sales')::numeric<>0 OR (res->>'demand')::numeric<>3 OR (res->>'residual')::numeric<>3
 THEN RAISE EXCEPTION 'Standalone forecast simulation failed without Sales %',res; END IF;
 RAISE NOTICE 'PASS forecast-only simulation works without the Sales module';
 EXECUTE 'RESET ROLE';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Sales','active') ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.customers(id,tenant_id,name) VALUES(customer,t,'Forecast client');
 INSERT INTO public.sales_orders(id,tenant_id,so_number,customer_id,order_date,status,created_by)
 VALUES(sales_order,t,'SIM-TEST',customer,'2027-02-01','partially_delivered',actor);
 INSERT INTO public.so_lines(id,so_id,item_id,description,quantity,quantity_delivered) VALUES(sale_line,sales_order,item,'Partial delivery',8,6);
 target:=jsonb_build_object('expected_tenant',t,'id',second_doc->'id','site','F-S','product','F-P','date','2027-01-01');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.forecast_refuses('sales_candidates',target,'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 res:=public.production_forecast('sales_candidates',target);
 IF jsonb_array_length(res->'rows')<>1 OR (res->'rows'->0->>'remaining')::numeric<>2 THEN RAISE EXCEPTION 'Candidate missing %',res; END IF;
 RAISE NOTICE 'PASS sales candidates use outstanding product quantity';
 selection:=jsonb_build_array(jsonb_build_object('id',sale_line,'remaining',res->'rows'->0->>'remaining'));
 res:=public.production_forecast('simulate_sales',target||'{"lines":[]}');
 IF (res->>'sales')::numeric<>0 OR (res->>'residual')::numeric<>3 OR (res->>'demand')::numeric<>3
  OR jsonb_array_length(res->'rows')<>0 THEN RAISE EXCEPTION 'Forecast-only simulation failed %',res; END IF;
 RAISE NOTICE 'PASS forecast-only demand can be simulated without selecting sales lines';
 res:=public.production_forecast('simulate_sales',target||jsonb_build_object('lines',selection));
 IF (res->>'residual')::numeric<>1 OR (res->>'consumed')::numeric<>2 OR (res->>'demand')::numeric<>3 THEN RAISE EXCEPTION 'Double counted forecast'; END IF;
 RAISE NOTICE 'PASS sales orders consume forecast before building demand';
 EXECUTE 'RESET ROLE';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Sales','active') ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 EXECUTE 'SET LOCAL ROLE authenticated';
 res:=public.production_forecast('publish_bucket',target||jsonb_build_object('lines',selection));
 IF (res->>'version')::int<>1 OR (res->>'demand')::numeric<>3 THEN RAISE EXCEPTION 'Publish failed %',res; END IF;
 IF public.production_forecast('publish_bucket',target||jsonb_build_object('lines',selection))<>res THEN RAISE EXCEPTION 'Publish replay differs'; END IF;
 RAISE NOTICE 'PASS published demand is numbered, immutable and idempotent';
 mps:=public.production_forecast('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',second_doc->'id'));
 IF (mps->>'version')::int<>1 OR (mps->>'expected_bucket_count')::int<>2 OR (mps->>'published_bucket_count')::int<>1
  OR (mps->>'complete')::boolean OR NOT (mps->>'created')::boolean THEN RAISE EXCEPTION 'Partial MPS snapshot failed %',mps; END IF;
 IF public.production_forecast('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',second_doc->'id'))->>'id'<>mps->>'id'
 THEN RAISE EXCEPTION 'MPS snapshot replay changed'; END IF;
 mps_detail:=public.production_forecast('read_mps',jsonb_build_object('expected_tenant',t,'id',mps->'id'));
 IF (mps_detail->>'published_bucket_count')::int<>1 OR jsonb_array_length(mps_detail->'buckets')<>1
  OR mps_detail->'buckets'->0->>'unit'<>(SELECT name FROM public.inventory_units WHERE id=unit)
  OR mps_detail->'buckets'->0->>'forecast_source_count'<>'1' OR mps_detail->'buckets'->0->>'sales_line_count'<>'1'
 THEN RAISE EXCEPTION 'MPS snapshot detail failed %',mps_detail; END IF;
 RAISE NOTICE 'PASS MPS groups published buckets atomically, labels partial coverage and replays identical snapshots';
 target2:=target||'{"date":"2027-01-02"}';
 EXECUTE 'RESET ROLE';
 UPDATE public.tenant_modules SET status='inactive' WHERE tenant_id=t AND module_name='Sales';
 EXECUTE 'SET LOCAL ROLE authenticated';
 res:=public.production_forecast('publish_bucket',target2||'{"lines":[]}');
 IF (res->>'demand')::numeric<>4 THEN RAISE EXCEPTION 'Forecast-only bucket publication failed %',res; END IF;
 mps:=public.production_forecast('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',second_doc->'id'));
 IF (mps->>'version')::int<>2 OR (mps->>'expected_bucket_count')::int<>2 OR (mps->>'published_bucket_count')::int<>2
  OR NOT (mps->>'complete')::boolean OR NOT (mps->>'created')::boolean THEN RAISE EXCEPTION 'Complete MPS revision failed %',mps; END IF;
 RAISE NOTICE 'PASS forecast-only bucket publishes without Sales and creates a complete new MPS revision';
 EXECUTE 'RESET ROLE';
 UPDATE public.tenant_modules SET status='active' WHERE tenant_id=t AND module_name='Sales';
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 res:=public.production_forecast('list_plans',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(res->'rows')<>2 OR res->'rows'->1->>'forecast_filename'<>'winter.csv'
  OR res->'rows'->1->>'forecast_source_count'<>'1' OR res->'rows'->1->>'sales_line_count'<>'1'
  OR res->'rows'->1->>'demand_quantity'<>'3' OR res->'rows'->1->>'unit'<>(SELECT name FROM public.inventory_units WHERE id=unit)
 THEN RAISE EXCEPTION 'Plan listing did not return compact summary and unit %',res; END IF;
 res:=public.production_forecast('read_plan',jsonb_build_object('expected_tenant',t,'id',res->'rows'->1->'id'));
 IF res->'forecast_sources'->0->>'ref'<>'A' OR res->'forecast_sources'->0->>'quantity'<>'3'
  OR res->'sales_lines'->0->>'id'<>sale_line::text OR res->'sales_lines'->0->>'remaining'<>'2'
  OR res->>'unit'<>(SELECT name FROM public.inventory_units WHERE id=unit) THEN
  RAISE EXCEPTION 'Plan detail lost its source traceability %',res; END IF;
 RAISE NOTICE 'PASS compact read-only plan summary loads immutable source traceability on demand';
 res:=public.production_forecast('list_mps',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(res->'rows')<>2 OR res->'rows'->0->>'complete'<>'true' OR res->'rows'->1->>'complete'<>'false'
 THEN RAISE EXCEPTION 'MPS listing failed %',res; END IF;
 PERFORM pg_temp.forecast_refuses('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',second_doc->'id'),'42501');
 PERFORM pg_temp.forecast_refuses('list_mps',jsonb_build_object('expected_tenant',gen_random_uuid()),'42501');
 PERFORM pg_temp.forecast_refuses('read_mps',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',mps->'id'),'42501');
 IF has_table_privilege('authenticated','public.production_mps_releases','INSERT') OR has_table_privilege('authenticated','public.production_mps_release_buckets','UPDATE')
 THEN RAISE EXCEPTION 'Authenticated role can mutate MPS snapshots directly'; END IF;
 RAISE NOTICE 'PASS MPS history is paginated, read-only and tenant-scoped';
 PERFORM pg_temp.forecast_refuses('list_plans',jsonb_build_object('expected_tenant',gen_random_uuid()),'42501','Soci'||chr(233)||'t'||chr(233)||' inaccessible');
 PERFORM pg_temp.forecast_refuses('list_plans',jsonb_build_object('expected_tenant',t,'unexpected',true),'22023');
 PERFORM pg_temp.forecast_refuses('read_plan',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',res->'id'),'42501');
 PERFORM pg_temp.forecast_refuses('read_plan',jsonb_build_object('expected_tenant',t,'id',res->'id','unexpected',true),'22023');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 PERFORM pg_temp.forecast_refuses('publish_bucket',target||'{"unexpected":true}','22023','Param'||chr(232)||'tre inconnu');
 PERFORM pg_temp.forecast_refuses('publish_bucket',target||jsonb_build_object('lines',selection||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'remaining','1'))),'55000');
 PERFORM pg_temp.forecast_refuses('publish_bucket',target2||jsonb_build_object('lines',selection),'55000');
 PERFORM pg_temp.forecast_refuses('simulate_sales',target||jsonb_build_object('lines',selection||selection),'22023');
 EXECUTE 'RESET ROLE';
 UPDATE public.so_lines SET quantity_delivered=1 WHERE id=sale_line;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.forecast_refuses('simulate_sales',target||jsonb_build_object('lines',selection),'40001');
 res:=public.production_forecast('sales_candidates',target);
 selection:=jsonb_build_array(jsonb_build_object('id',sale_line,'remaining',res->'rows'->0->>'remaining'));
 res:=public.production_forecast('simulate_sales',target||jsonb_build_object('lines',selection));
 IF (res->>'residual')::numeric<>0 OR (res->>'demand')::numeric<>7 THEN RAISE EXCEPTION 'Missing excess sales'; END IF;
 RAISE NOTICE 'PASS sales in excess of forecast retained';
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;
