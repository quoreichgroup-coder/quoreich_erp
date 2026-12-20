BEGIN;
CREATE FUNCTION pg_temp.pp_version_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_version(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
DO $test$
DECLARE t uuid:=gen_random_uuid(); author uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 role_id uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid();
 unit uuid; product uuid:=gen_random_uuid(); component uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid();
 binding jsonb; routing jsonb; draft jsonb; submitted jsonb; approved jsonb; result jsonb; payload jsonb; next_bom jsonb;
 create_key uuid:=gen_random_uuid(); approve_key uuid:=gen_random_uuid(); rejected jsonb;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP versions synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(author),(reviewer),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(author,t,'Version preparer'),(reviewer,t,'Version reviewer'),(reader,t,'Version reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT author,x.id,t FROM public.erp_roles x WHERE x.tenant_id=t AND x.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(role_id,t,'Version independent approver'),(read_role,t,'Version read');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(role_id,'production.read'),(role_id,'production.approve'),(read_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,role_id,t),(reader,read_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'VER','Version site','UTC',author);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES(wc,t,'VER-WC','Version resource');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'VER-P','Version product',unit,'manufactured'),(component,t,'VER-C','Component',unit,'purchased');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'VER-BOM',site,product,unit,3,author,author,'approved','2027-01-01','2030-01-01');
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity) VALUES(t,bom,10,component,unit,7);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 routing:=public.production_routing('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,
  'name','Version assembly','operations',jsonb_build_array(jsonb_build_object('name','Assembly','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'))));
 payload:=jsonb_build_object('expected_tenant',t,'request_id',create_key,'bom_id',bom,'bom_version',1,'routing_id',routing->'id','routing_version',1);
 PERFORM pg_temp.pp_version_refusal('version refuses an unapproved routing','create',payload,'22023');
 routing:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',1,'valid_from','2027-02-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 routing:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',routing->'id','row_version',2));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 payload:=jsonb_set(payload,'{routing_version}','3');
 PERFORM pg_temp.pp_version_refusal('version refuses stale observed sources','create',jsonb_set(payload,'{bom_version}','99'),'40001');
 PERFORM pg_temp.pp_version_refusal('version rejects unknown fields','create',payload||'{"priority":1}','22023');
 PERFORM pg_temp.pp_version_refusal('version refuses period beyond either source','create',payload||'{"valid_until":"2030-01-01"}','22023');
 PERFORM pg_temp.pp_version_refusal('version refuses reversed lot bounds','create',payload||'{"lot_min":"10","lot_max":"1"}','22023');
 draft:=public.production_version('create',payload);
 IF draft->>'code'<>'VER-000001' OR draft->>'valid_from'<>'2027-02-01' OR draft->>'valid_until'<>'2029-01-01'
  OR draft->>'lot_min' IS NOT NULL OR draft->'check'->>'consistent'<>'true' OR draft->'check'->>'selectable'<>'false' THEN RAISE EXCEPTION 'Wrong defaults %',draft; END IF;
 RAISE NOTICE 'PASS version numbering, period intersection and unbounded lots are inherited server-side';
 IF draft->'source_snapshot'->'bom'->>'base_quantity'<>'3' OR draft->'source_snapshot'->'routing'->>'id'<>routing->>'id' THEN RAISE EXCEPTION 'Source snapshots missing'; END IF;
 RAISE NOTICE 'PASS version preserves exact approved source documents';
 result:=public.production_version('create',payload);
 IF result<>draft THEN RAISE EXCEPTION 'Create replay differs'; END IF;
 RAISE NOTICE 'PASS version creation is idempotent';
 result:=public.production_version('list',jsonb_build_object('expected_tenant',t));
 IF jsonb_array_length(result->'rows')<>1 OR result->'rows'->0->>'id' IS DISTINCT FROM draft->>'id' THEN RAISE EXCEPTION 'Version list lost its first row'; END IF;
 RAISE NOTICE 'PASS first productive version appears in the initial list';
 result:=public.production_version('list',jsonb_build_object('expected_tenant',t,'after',jsonb_build_object('code',draft->'code','id',draft->'id')));
 IF result->'rows' IS DISTINCT FROM '[]'::jsonb THEN RAISE EXCEPTION 'Version cursor duplicated its last row'; END IF;
 RAISE NOTICE 'PASS productive version cursor excludes its last returned row';
 PERFORM pg_temp.pp_version_refusal('version listing rejects an incomplete cursor','list',jsonb_build_object('expected_tenant',t,'after',jsonb_build_object('code',draft->'code')),'22023');
 PERFORM pg_temp.pp_version_refusal('version create request key cannot be repurposed','create',payload||'{"name":"Other"}','22023');
 PERFORM pg_temp.pp_version_refusal('version drafts cannot calculate productive requirements','calculate',jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',1,'date','2027-03-01','quantity','1'),'55000');
 submitted:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1));
 IF submitted->>'state'<>'submitted' OR submitted->>'row_version'<>'2' THEN RAISE EXCEPTION 'Submission failed'; END IF;
 RAISE NOTICE 'PASS version submission freezes its approved source combination';
 PERFORM pg_temp.pp_version_refusal('submitted version cannot be edited','save',payload||jsonb_build_object('request_id',gen_random_uuid(),'id',draft->'id','row_version',2),'55000');
 EXECUTE 'RESET ROLE';
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(author,role_id,t);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_version_refusal('version contributor cannot self approve','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',2),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 PERFORM pg_temp.pp_version_refusal('version reader cannot approve','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',2),'42501');
 PERFORM pg_temp.pp_version_refusal('version tenant mismatch is refused','read',jsonb_build_object('expected_tenant',gen_random_uuid(),'id',draft->'id'),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 approved:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',approve_key,'id',draft->'id','row_version',2));
 IF approved->>'approved_by_name'<>'Version reviewer' OR approved->'check'->>'selectable'<>'true' THEN RAISE EXCEPTION 'Approval missing'; END IF;
 RAISE NOTICE 'PASS independent version approval records reviewer and selection eligibility';
 result:=public.production_version('approve',jsonb_build_object('expected_tenant',t,'request_id',approve_key,'id',draft->'id','row_version',2));
 IF result<>approved THEN RAISE EXCEPTION 'Approval replay differs'; END IF;
 RAISE NOTICE 'PASS version approval replay is exact';
 result:=public.production_version('calculate',jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',3,'date','2027-02-01','quantity','0.5'));
 IF result->'requirements'->'totals'->0->>'numerator'<>'7' OR result->'requirements'->'totals'->0->>'denominator'<>'6'
  OR result->'times'->'total_minutes'->>'numerator'<>'31' OR result->'times'->'total_minutes'->>'denominator'<>'3' THEN RAISE EXCEPTION 'Exact combined calculation failed %',result; END IF;
 RAISE NOTICE 'PASS version computes exact materials and minutes for the same fractional quantity';
 IF result->'requirements'->'path_codes' IS DISTINCT FROM jsonb_build_object(product::text,'VER-P',component::text,'VER-C')
  OR result->'requirements'->'contributions'->0->'path' IS DISTINCT FROM jsonb_build_array(product,component) THEN
  RAISE EXCEPTION 'Incorrect path or item codes in version calculation'; END IF;
 RAISE NOTICE 'PASS version report labels exactly the items on its calculated material paths';
 PERFORM pg_temp.pp_version_refusal('exclusive version end is refused','calculate',jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',3,'date','2029-01-01','quantity','1'),'22023');
 PERFORM pg_temp.pp_version_refusal('version calculation refuses stale version','calculate',jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',2,'date','2028-01-01','quantity','1'),'40001');
 -- Controlled BOM replacement is refused rather than silently breaking a submitted/approved version.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 next_bom:=public.production_bom('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',bom,'row_version',1));
 next_bom:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',next_bom->'id','row_version',1,'valid_from','2028-01-01','valid_until','2030-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 BEGIN
  PERFORM public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',next_bom->'id','row_version',2));
  RAISE EXCEPTION 'BOM replacement should be blocked';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 RAISE NOTICE 'PASS BOM supersession preserves active approved productive versions';
 PERFORM pg_temp.pp_version_refusal('version deactivation requires a reason','deactivate',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',3),'22023');
 result:=public.production_version('deactivate',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',3,'reason','Explicit engineering withdrawal'));
 IF result->>'active'<>'false' OR result->>'state'<>'approved' OR result->'check'->>'selectable'<>'false' THEN RAISE EXCEPTION 'Deactivation failed'; END IF;
 RAISE NOTICE 'PASS motivated withdrawal preserves approved document and audit';
 PERFORM pg_temp.pp_version_refusal('inactive version cannot calculate','calculate',jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',4,'date','2028-01-01','quantity','1'),'55000');
 result:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',next_bom->'id','row_version',2));
 IF result->>'state'<>'approved' THEN RAISE EXCEPTION 'Replacement after withdrawal failed'; END IF;
 RAISE NOTICE 'PASS explicit version withdrawal releases BOM replacement';
 result:=public.production_version('read',jsonb_build_object('expected_tenant',t,'id',draft->'id'));
 IF result->'check'->>'consistent'<>'false' OR jsonb_array_length(result->'events')<>4 THEN RAISE EXCEPTION 'Current source drift or history missing'; END IF;
 RAISE NOTICE 'PASS source period drift is visible without rewriting the historical snapshot';
 -- Two equally applicable versions are retained as separate explicit choices, never silently ranked.
 EXECUTE 'RESET ROLE';
 UPDATE public.production_boms SET valid_until='2030-01-01' WHERE tenant_id=t AND id=bom;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 payload:=payload||jsonb_build_object('request_id',gen_random_uuid(),'bom_version',2,'lot_min','0.1','lot_max','100');
 rejected:=public.production_version('create',payload);
 rejected:=public.production_version('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',rejected->'id','row_version',1));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.pp_version_refusal('version rejection requires reason','reject',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',rejected->'id','row_version',2),'22023');
 rejected:=public.production_version('reject',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',rejected->'id','row_version',2,'reason','Review correction'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 rejected:=public.production_version('reopen',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',rejected->'id','row_version',3,'reason','Correction accepted'));
 IF rejected->>'state'<>'draft' THEN RAISE EXCEPTION 'Reopen failed'; END IF;
 RAISE NOTICE 'PASS rejection and reopening are reasoned and versioned';
 EXECUTE 'RESET ROLE';
END $test$;
ROLLBACK;
