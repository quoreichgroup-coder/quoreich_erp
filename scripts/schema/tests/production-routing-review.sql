BEGIN;
CREATE FUNCTION pg_temp.pp_review_refusal(_label text,_action text,_data jsonb,_state text) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE actual text;
BEGIN
 BEGIN PERFORM public.production_routing(_action,_data);
 EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE; END;
 IF actual IS DISTINCT FROM _state THEN RAISE EXCEPTION '% expected %, got %',_label,_state,coalesce(actual,'success'); END IF;
 RAISE NOTICE 'PASS %',_label;
END $fn$;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); author uuid:=gen_random_uuid(); reviewer uuid:=gen_random_uuid(); contributor uuid:=gen_random_uuid(); reader uuid:=gen_random_uuid();
 review_role uuid:=gen_random_uuid(); read_role uuid:=gen_random_uuid(); site uuid:=gen_random_uuid(); wc uuid:=gen_random_uuid();
 unit uuid; product uuid:=gen_random_uuid(); bom uuid:=gen_random_uuid(); binding jsonb; ops jsonb; payload jsonb; draft jsonb; saved jsonb;
 submitted jsonb; approved jsonb; revision jsonb; rejected jsonb; result jsonb; approval_key uuid:=gen_random_uuid(); save_key uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP routing review synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(author),(reviewer),(contributor),(reader);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(author,t,'Routing preparer'),(reviewer,t,'Routing reviewer'),(contributor,t,'Earlier contributor'),(reader,t,'Routing reader');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT a.id,r.id,t FROM (VALUES(author),(contributor)) a(id) CROSS JOIN public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'Routing independent approver'),(read_role,t,'Routing read');
 INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES(review_role,'production.read'),(review_role,'production.approve'),(read_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(reviewer,review_role,t),(reader,read_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active'),(t,'Maintenance','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(site,t,'REVIEW','Routing review site','UTC',author);
 INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES(wc,t,'REVIEW-WC','Review resource');
 SELECT u.id INTO STRICT unit FROM public.inventory_units u WHERE u.tenant_id=t ORDER BY u.code LIMIT 1;
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'REVIEW-P','Review product',unit,'manufactured');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
 VALUES(bom,t,'REVIEW-BOM',site,product,unit,1,author,author,'approved','2027-01-01','2030-01-01');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',1));
 ops:=jsonb_build_array(jsonb_build_object('name','Prepare','binding_id',binding->'id','binding_version',1,'setup_minutes','10','run_minutes','2'));
 payload:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'source_bom_id',bom,'source_bom_version',1,'name','Review routing','operations',ops);
 draft:=public.production_routing('create',payload);
 PERFORM pg_temp.pp_review_refusal('routing submit requires a date','submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1),'22023');
 PERFORM pg_temp.pp_review_refusal('routing submit rejects ambiguous dates','submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1,'valid_from','01/01/2027'),'22023');
 PERFORM pg_temp.pp_review_refusal('routing submit rejects empty periods','submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1,'valid_from','2027-01-01','valid_until','2027-01-01'),'22023');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',contributor)::text,true);
 saved:=public.production_routing('save',jsonb_build_object('expected_tenant',t,'request_id',save_key,'id',draft->'id','row_version',1,'name','Contributor edit','operations',ops));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 saved:=public.production_routing('save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',2,'name','Final edit','operations',ops));
 submitted:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',3,'valid_from','2027-01-01','valid_until','2028-01-01'));
 IF submitted->>'state'<>'submitted' OR submitted->>'row_version'<>'4' THEN RAISE EXCEPTION 'Routing not submitted'; END IF;
 RAISE NOTICE 'PASS routing submission freezes a versioned document with a business period';
 PERFORM pg_temp.pp_review_refusal('submitted routing content cannot be changed','save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',4,'name','Forbidden','operations',ops),'55000');
 result:=public.production_routing('create',payload);
 IF result<>draft THEN RAISE EXCEPTION 'Late create replay changed'; END IF;
 RAISE NOTICE 'PASS routing create replay stays exact after submission';
 PERFORM pg_temp.pp_review_refusal('preparer does not receive approval permission automatically','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',4),'42501');
 EXECUTE 'RESET ROLE';
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(author,review_role,t),(contributor,review_role,t);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_review_refusal('author cannot approve even with an approval role','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',4),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',contributor)::text,true);
 PERFORM pg_temp.pp_review_refusal('earlier contributor cannot approve after another final edit','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',4),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reader)::text,true);
 PERFORM pg_temp.pp_review_refusal('routing reader cannot approve','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',4),'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 result:=public.production_routing('context',jsonb_build_object('expected_tenant',t));
 IF (result->>'can_manage')::boolean OR NOT(result->>'can_approve')::boolean THEN RAISE EXCEPTION 'Approval capabilities wrong'; END IF;
 RAISE NOTICE 'PASS routing reviewer has approval without content preparation permission';
 approved:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',approval_key,'id',draft->'id','row_version',4));
 IF approved->>'state'<>'approved' OR approved->>'approved_by_name'<>'Routing reviewer' OR approved->>'row_version'<>'5' THEN RAISE EXCEPTION 'Independent approval failed'; END IF;
 RAISE NOTICE 'PASS independent routing approval records the named reviewer';
 result:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',approval_key,'id',draft->'id','row_version',4));
 IF result<>approved THEN RAISE EXCEPTION 'Approval replay differs'; END IF;
 RAISE NOTICE 'PASS routing approval replay remains exact without a second decision';
 PERFORM pg_temp.pp_review_refusal('approval refuses extra period mutations','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',5,'valid_until','2027-06-01'),'22023');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',contributor)::text,true);
 result:=public.production_routing('save',jsonb_build_object('expected_tenant',t,'request_id',save_key,'id',draft->'id','row_version',1,'name','Contributor edit','operations',ops));
 IF result->>'row_version'<>'2' OR result->>'state'<>'draft' THEN RAISE EXCEPTION 'Late save replay failed'; END IF;
 RAISE NOTICE 'PASS late save replay returns its original result without reopening approved content';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 PERFORM pg_temp.pp_review_refusal('approved routing content is immutable','save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',5,'name','Forbidden','operations',ops),'55000');
 revision:=public.production_routing('revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',5));
 IF revision->>'revision'<>'2' OR revision->>'source_id'<>approved->>'id' OR revision->'operations'->0->>'run_minutes'<>'2' OR revision->>'valid_from' IS NOT NULL THEN RAISE EXCEPTION 'Routing revision did not preserve content provenance'; END IF;
 RAISE NOTICE 'PASS routing revision copies validated operations into a new draft with source traceability';
 PERFORM pg_temp.pp_review_refusal('routing revisions cannot fork','revise',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',5),'55000');
 revision:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',1,'valid_from','2027-06-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.pp_review_refusal('routing approval refuses overlapping revisions without implicit closure','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',2),'22023');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',approved->'id'));
 IF result->>'valid_until'<>'2028-01-01' OR result->>'row_version'<>'5' OR (result->>'is_latest')::boolean THEN RAISE EXCEPTION 'Overlap refusal changed source period'; END IF;
 RAISE NOTICE 'PASS refused overlap preserves the approved source and identifies its successor';
 PERFORM pg_temp.pp_review_refusal('routing rejection requires a reason','reject',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',2),'22023');
 rejected:=public.production_routing('reject',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',2,'reason','Correct the period'));
 IF rejected->>'state'<>'rejected' THEN RAISE EXCEPTION 'Rejection failed'; END IF;
 RAISE NOTICE 'PASS independent routing rejection retains a reason and history';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 PERFORM pg_temp.pp_review_refusal('routing reopen requires a reason','reopen',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',3),'22023');
 revision:=public.production_routing('reopen',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',3,'reason','Use a non-overlapping period'));
 IF revision->>'state'<>'draft' OR revision->>'row_version'<>'4' THEN RAISE EXCEPTION 'Reopen failed'; END IF;
 RAISE NOTICE 'PASS motivated reopening restores draft editing without changing approved source content';
 revision:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',4,'valid_from','2028-01-01','valid_until','2029-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 revision:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',revision->'id','row_version',5));
 IF revision->>'state'<>'approved' THEN RAISE EXCEPTION 'Disjoint revision approval failed'; END IF;
 RAISE NOTICE 'PASS routing revision approval accepts adjacent exclusive-end periods';
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',revision->'id'));
 IF jsonb_array_length(result->'events')<>6 OR NOT EXISTS(SELECT FROM jsonb_array_elements(result->'events') e
  WHERE e->>'action'='reject' AND e->'snapshot'->>'reason'='Correct the period') THEN RAISE EXCEPTION 'Routing decision audit incomplete'; END IF;
 RAISE NOTICE 'PASS routing history retains every transition with decision reasons';
 IF EXISTS(SELECT FROM jsonb_array_elements(result->'events') WITH ORDINALITY e(value,position)
  WHERE (e.value->'snapshot'->'after'->>'row_version')::integer<>e.position) THEN RAISE EXCEPTION 'Routing history is not ordered by document version'; END IF;
 RAISE NOTICE 'PASS routing history remains ordered by document version within one transaction';

 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 draft:=public.production_routing('create',payload||jsonb_build_object('request_id',gen_random_uuid()));
 result:=public.production_routing('operation_options',jsonb_build_object('expected_tenant',t,'id',draft->'id'));
 IF jsonb_array_length(result->'rows')<>2 THEN RAISE EXCEPTION 'Expected both approved source revisions'; END IF;
 RAISE NOTICE 'PASS operation options retain both approved revisions as explicit choices';
 saved:=jsonb_build_object('expected_tenant',t,'id',draft->'id','row_version',1,'request_id',gen_random_uuid(),
  'source_operation_id',approved->'operations'->0->'id','source_routing_version',approved->'row_version');
 PERFORM pg_temp.pp_review_refusal('copy rejects obsolete source version','reuse_operation',saved||'{"source_routing_version":0}','40001');
 result:=public.production_routing('reuse_operation',saved);
 IF jsonb_array_length(result->'operations')<>2 OR result->'operations'->1->>'position'<>'20'
 OR result->'operations'->1->'resource_snapshot' IS DISTINCT FROM approved->'operations'->0->'resource_snapshot'
 OR result->'operations'->1->'run_minutes' IS DISTINCT FROM approved->'operations'->0->'run_minutes' THEN RAISE EXCEPTION 'Operation copy incomplete'; END IF;
 RAISE NOTICE 'PASS copy appends the exact times and validated resource at the next position';
 IF public.production_routing('reuse_operation',saved) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Copy replay failed'; END IF;
 RAISE NOTICE 'PASS repeat operation copy does not duplicate the operation';
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',draft->'id'));
 IF result->'events'->1->'snapshot'->'operation_source'->'operation_id' IS DISTINCT FROM approved->'operations'->0->'id' THEN RAISE EXCEPTION 'Missing source in history'; END IF;
 RAISE NOTICE 'PASS saved routing retains the exact origin of the copied operation';
 saved:=jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'template_id',draft->'id',
   'template_version',result->'row_version','source_bom_id',bom,'source_bom_version',1);
 PERFORM pg_temp.pp_review_refusal('draft routing cannot be used as an approved template','create_from_template',saved,'55000');
 submitted:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
   'id',draft->'id','row_version',result->'row_version','valid_from','2028-01-01'));
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 submitted:=public.production_routing('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),
   'id',draft->'id','row_version',submitted->'row_version'));
 saved:=saved||jsonb_build_object('template_version',submitted->'row_version');
 PERFORM pg_temp.pp_review_refusal('review access alone cannot create a template draft','create_from_template',saved,'42501');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',author)::text,true);
 PERFORM pg_temp.pp_review_refusal('template rejects a stale target BOM','create_from_template',saved||'{"source_bom_version":0}','40001');
 result:=public.production_routing('create_from_template',saved);
 IF result->>'state'<>'draft' OR result->>'code'=submitted->>'code' OR result->>'revision'<>'1'
   OR result->>'valid_from' IS NOT NULL OR result->>'source_id' IS NOT NULL OR jsonb_array_length(result->'operations')<>2 THEN
   RAISE EXCEPTION 'Template draft identity or period invalid'; END IF;
 IF EXISTS(SELECT FROM jsonb_array_elements(result->'operations') WITH ORDINALITY x(op,n)
   WHERE (x.op-ARRAY['id','routing_id']) IS DISTINCT FROM ((submitted->'operations'->((n-1)::integer))-ARRAY['id','routing_id'])
    OR x.op->'id'=submitted->'operations'->((n-1)::integer)->'id') THEN RAISE EXCEPTION 'Template copy operations differ'; END IF;
 RAISE NOTICE 'PASS template creates an independent draft with exact ordered operations and fresh identities';
 IF public.production_routing('create_from_template',saved) IS DISTINCT FROM result THEN RAISE EXCEPTION 'Template replay differs'; END IF;
 PERFORM pg_temp.pp_review_refusal('template request key cannot switch source','create_from_template',saved||jsonb_build_object('template_id',approved->'id'),'22023');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',result->'id'));
 IF result->'events'->0->'snapshot'->'template_source'->'id' IS DISTINCT FROM submitted->'id'
  OR result->'events'->0->'snapshot'->'template_source'->'operations'->1->'id' IS DISTINCT FROM submitted->'operations'->1->'id' THEN
  RAISE EXCEPTION 'Template provenance incomplete'; END IF;
 RAISE NOTICE 'PASS template creation retains source revision and operation identities on replay';
 draft:=public.production_routing('create',payload||jsonb_build_object('request_id',gen_random_uuid()));
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET version=version+1 WHERE id=wc;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM pg_temp.pp_review_refusal('submission refuses changed Maintenance provenance','submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1,'valid_from','2027-01-01'),'22023');
 binding:=public.production_resources('bind',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',site,'work_center_id',wc,'source_version',2,'row_version',1));
 ops:=jsonb_set(ops,'{0,binding_version}','2');
 draft:=public.production_routing('save',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',1,'name','Validated source','operations',ops));
 submitted:=public.production_routing('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',2,'valid_from','2027-01-01'));
 EXECUTE 'RESET ROLE';
 UPDATE public.eam_work_centers SET version=version+1 WHERE id=wc;
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',reviewer)::text,true);
 PERFORM pg_temp.pp_review_refusal('approval rechecks Maintenance changes after submission','approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',draft->'id','row_version',3),'22023');
 result:=public.production_routing('read',jsonb_build_object('expected_tenant',t,'id',draft->'id'));
 IF result->>'state'<>'submitted' OR result->>'row_version'<>'3' THEN RAISE EXCEPTION 'Refusal mutated submitted state'; END IF;
 RAISE NOTICE 'PASS approval reference refusal leaves the submitted document unchanged';
END $test$;
ROLLBACK;
