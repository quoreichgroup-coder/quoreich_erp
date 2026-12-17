-- Ordered keyset traversal and historical catalogue labels, all rolled back.
BEGIN;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); unit uuid;
 product uuid:=gen_random_uuid(); component uuid:=gen_random_uuid(); first_page jsonb; second_page jsonb;
 cursor jsonb; revised jsonb; source public.production_boms; context jsonb; caught boolean;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP pagination synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'Pagination author');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT actor,id,t FROM public.erp_roles WHERE tenant_id=t AND code='admin';
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 SELECT id INTO STRICT unit FROM public.inventory_units WHERE tenant_id=t ORDER BY code LIMIT 1;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'TEST','Pagination site','UTC',actor);
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
 VALUES(product,t,'P','Pagination product',unit,'manufactured'),(component,t,'C','Pagination component',unit,'purchased');
 INSERT INTO public.production_boms(tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 SELECT t,'PAGE-'||lpad(i::text,3,'0'),site,product,unit,1,actor,actor,'approved','2027-01-01','2028-01-01' FROM generate_series(1,151) i;
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
 SELECT t,b.id,1,component,unit,2 FROM public.production_boms b WHERE b.tenant_id=t;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 first_page:=public.production_bom('list',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(first_page->'rows')<>100 THEN RAISE EXCEPTION 'Wrong first page size'; END IF;
 cursor:=jsonb_build_object('code',first_page->'rows'->99->>'code','revision',(first_page->'rows'->99->>'revision')::integer,'id',first_page->'rows'->99->>'id');
 EXECUTE 'RESET ROLE';
 SELECT * INTO STRICT source FROM public.production_boms b WHERE b.tenant_id=t AND b.code='PAGE-050';
 EXECUTE 'SET LOCAL ROLE authenticated';
 revised:=public.production_bom('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',source.id,'row_version',source.row_version));
 second_page:=public.production_bom('list',jsonb_build_object('expected_tenant',t,'after',cursor));
 IF jsonb_array_length(second_page->'rows')<>51 THEN RAISE EXCEPTION 'Missing original rows after cursor'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(first_page->'rows') a CROSS JOIN jsonb_array_elements(second_page->'rows') b WHERE a->>'id'=b->>'id') THEN
  RAISE EXCEPTION 'A concurrent earlier revision duplicated a page boundary'; END IF;
 IF second_page->'rows'->0->>'code'<>'PAGE-101' OR second_page->'rows'->50->>'code'<>'PAGE-151' THEN
  RAISE EXCEPTION 'Unstable keyset ordering'; END IF;
 RAISE NOTICE 'PASS keyset pagination retains all original rows without a duplicate after earlier insertion';
 first_page:=public.production_bom('list',jsonb_build_object('expected_tenant',t));
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(first_page->'rows') b WHERE b->>'id'=revised->>'id') THEN
  RAISE EXCEPTION 'Refresh did not expose the inserted revision'; END IF;
 RAISE NOTICE 'PASS list refresh exposes a newly inserted earlier revision';
 caught:=false;
 BEGIN PERFORM public.production_bom('list',jsonb_build_object('expected_tenant',t,'after',cursor,'offset',100));
 EXCEPTION WHEN SQLSTATE '22023' THEN caught:=true; END;
 IF NOT caught THEN RAISE EXCEPTION 'Mixed offset/cursor accepted'; END IF;
 RAISE NOTICE 'PASS cursor and offset cannot be mixed';
 caught:=false;
 BEGIN PERFORM public.production_bom('list',jsonb_build_object('expected_tenant',t,'after',cursor-'id'));
 EXCEPTION WHEN SQLSTATE '22023' THEN caught:=true; END;
 IF NOT caught THEN RAISE EXCEPTION 'Incomplete cursor accepted'; END IF;
 RAISE NOTICE 'PASS incomplete cursor is rejected';

 EXECUTE 'RESET ROLE';
 UPDATE public.inventory_units SET active=false WHERE id=unit;
 EXECUTE 'SET LOCAL ROLE authenticated';
 context:=public.production_bom('context',jsonb_build_object('expected_tenant',t));
 IF NOT EXISTS(SELECT FROM jsonb_array_elements(context->'items') i WHERE i->>'id'=component::text AND (i->>'unit_active')::boolean=false AND i->>'name'='Pagination component') THEN
  RAISE EXCEPTION 'Historical item was hidden after its unit was deactivated'; END IF;
 RAISE NOTICE 'PASS historical item labels remain available when their unit is inactive';
 caught:=false;
 BEGIN PERFORM public.production_bom('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'item_id',product,'base_quantity','1',
  'lines',jsonb_build_array(jsonb_build_object('item_id',component,'quantity','2'))));
 EXCEPTION WHEN SQLSTATE '22023' THEN caught:=true; END;
 IF NOT caught THEN RAISE EXCEPTION 'A new BOM used an inactive unit'; END IF;
 RAISE NOTICE 'PASS inactive units remain unavailable for new references';
END $test$;
ROLLBACK;
