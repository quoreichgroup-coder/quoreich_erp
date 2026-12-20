-- V380 (audit 47 : PP-2, PP-7, PP-8). Base jetable ou ProductionIT ; tout est annulé.
BEGIN;
DO $test$
DECLARE t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); approver uuid:=gen_random_uuid(); planner uuid:=gen_random_uuid();
 review_role uuid:=gen_random_uuid(); plan_role uuid:=gen_random_uuid(); u uuid; s uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 j jsonb; st text; msg text;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP settings synthetic','XOF');
 UPDATE public.company_setup SET status='complete' WHERE tenant_id=t;
 INSERT INTO auth.users(id) VALUES(actor),(approver),(planner);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'PP admin'),(approver,t,'PP approver'),(planner,t,'PP planner');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
 SELECT actor,r.id,t FROM public.erp_roles r WHERE r.tenant_id=t AND r.code='admin';
 INSERT INTO public.erp_roles(id,tenant_id,name) VALUES(review_role,t,'PP review'),(plan_role,t,'PP planner without publication');
 INSERT INTO public.erp_role_permissions(role_id,permission_code)
 VALUES(review_role,'production.approve'),(review_role,'production.read'),(plan_role,'production.manage'),(plan_role,'production.read');
 INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES(actor,review_role,t),(approver,review_role,t),(planner,plan_role,t);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES(t,'Production','active'),(t,'Inventory','active')
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
 SELECT x.id INTO u FROM public.inventory_units x WHERE x.tenant_id=t LIMIT 1;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(s,t,'TEST','Test','UTC',actor);
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(p,t,'P','P',u,'manufactured'),(c,t,'C','C',u,'manufactured');

 -- PP-2 : plus aucun verrou FOR UPDATE de la ligne tenants dans les fonctions Production.
 IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc x JOIN pg_catalog.pg_namespace n ON n.oid=x.pronamespace
   WHERE n.nspname IN ('public','qerp_module_internal') AND x.proname ~ '^(production_|pp_)'
     AND x.prosrc ~ 'FROM public\.tenants \w+ WHERE \w+\.id=\w+ FOR UPDATE') THEN
  RAISE EXCEPTION 'PP-2 : verrou FOR UPDATE restant'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc x WHERE x.proname ~ '^(production_|pp_)' AND x.prosrc ~ 'FOR NO KEY UPDATE') THEN
  RAISE EXCEPTION 'PP-2 : verrou NO KEY UPDATE absent'; END IF;
 RAISE NOTICE 'PASS PP-2 tenant row lock no longer blocks foreign keys';

 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 j:=public.production_settings('read',jsonb_build_object('expected_tenant',t));
 IF (j->>'approval_second_person')::boolean IS NOT TRUE OR (j->>'can_edit')::boolean IS NOT TRUE OR j->>'tenant_id'<>t::text THEN
  RAISE EXCEPTION 'Default settings wrong: %',j; END IF;

 -- Séparation des tâches active par défaut : le préparateur ne peut pas approuver.
 j:=public.production_bom('create',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'site_id',s,'item_id',p,
   'base_quantity','1','lines',jsonb_build_array(jsonb_build_object('item_id',c,'quantity','2'))));
 j:=public.production_bom('submit',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id',
   'row_version',j->'row_version','valid_from','2030-01-01','valid_until','2031-01-01'));
 st:=NULL;
 BEGIN PERFORM public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version'));
 EXCEPTION WHEN OTHERS THEN st:=SQLSTATE; END;
 IF st IS DISTINCT FROM '42501' THEN RAISE EXCEPTION 'Self approval not refused by default: %',st; END IF;

 -- Modifier le paramètre exige un motif, et le droit production.settings.
 st:=NULL;
 BEGIN PERFORM public.production_settings('save',jsonb_build_object('expected_tenant',t,'approval_second_person',false));
 EXCEPTION WHEN OTHERS THEN st:=SQLSTATE; END;
 IF st IS DISTINCT FROM '22023' THEN RAISE EXCEPTION 'Missing reason accepted: %',st; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',approver)::text,true);
 st:=NULL;
 BEGIN PERFORM public.production_settings('save',jsonb_build_object('expected_tenant',t,'approval_second_person',false,'reason','x'));
 EXCEPTION WHEN OTHERS THEN st:=SQLSTATE; END;
 IF st IS DISTINCT FROM '42501' THEN RAISE EXCEPTION 'Save without production.settings accepted: %',st; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 j:=public.production_settings('save',jsonb_build_object('expected_tenant',t,'approval_second_person',false,'reason','Petite équipe'))
   ||jsonb_build_object('bom',j);
 IF (j->>'approval_second_person')::boolean IS NOT FALSE OR jsonb_array_length(j->'events')<>1 OR j->'events'->0->>'reason'<>'Petite équipe' THEN
  RAISE EXCEPTION 'Save or journal wrong: %',j; END IF;
 j:=j->'bom';
 j:=public.production_bom('approve',jsonb_build_object('expected_tenant',t,'request_id',gen_random_uuid(),'id',j->>'id','row_version',j->'row_version'));
 IF j->>'state'<>'approved' THEN RAISE EXCEPTION 'Self approval refused while setting is off: %',j; END IF;
 RAISE NOTICE 'PASS PP-7 configurable segregation of duties, journaled';

 -- PP-8 : publier exige production.plan_publish, que le rôle personnalisé créé après V380 n'a pas.
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',planner)::text,true);
 st:=NULL;
 BEGIN PERFORM public.production_forecast('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',gen_random_uuid()));
 EXCEPTION WHEN OTHERS THEN st:=SQLSTATE; msg:=SQLERRM; END;
 IF st IS DISTINCT FROM '42501' OR msg IS DISTINCT FROM 'Droit production.plan_publish requis pour publier' THEN
  RAISE EXCEPTION 'Publication without plan_publish not refused by V380: % %',st,msg; END IF;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 st:=NULL;
 msg:=NULL;
 -- Une prévision inconnue est refusée plus loin dans la chaîne : seul le refus de V380 compte ici.
 BEGIN PERFORM public.production_forecast('publish_mps',jsonb_build_object('expected_tenant',t,'forecast_id',gen_random_uuid()));
 EXCEPTION WHEN OTHERS THEN msg:=SQLERRM; END;
 IF msg='Droit production.plan_publish requis pour publier' THEN RAISE EXCEPTION 'Admin with plan_publish refused'; END IF;
 EXECUTE 'RESET ROLE';
 IF NOT EXISTS (SELECT 1 FROM public.erp_role_permissions rp JOIN public.erp_roles r ON r.id=rp.role_id
   WHERE r.tenant_id=t AND r.code='admin' AND rp.permission_code='production.plan_publish') THEN
  RAISE EXCEPTION 'Admin role lacks plan_publish'; END IF;
 RAISE NOTICE 'PASS PP-8 distinct publication right';
END $test$; ROLLBACK;
