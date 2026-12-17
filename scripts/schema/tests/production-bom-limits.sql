-- Verify exact decimal boundaries and bounded graph traversal on synthetic data.
BEGIN;
DO $test$
DECLARE
 t uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); s uuid:=gen_random_uuid(); u uuid;
 terminal uuid:=gen_random_uuid(); product uuid; current_bom uuid; previous_bom uuid;
 previous_item uuid; boms uuid[]:='{}'; total integer; value jsonb; caught boolean; i integer;
BEGIN
 INSERT INTO public.tenants(id,name,currency) VALUES(t,'PP bounds synthetic','XOF');
 INSERT INTO auth.users(id) VALUES(actor);
 INSERT INTO public.profiles(id,tenant_id,full_name) VALUES(actor,t,'PP graph fixture');
 SELECT id INTO STRICT u FROM public.inventory_units WHERE tenant_id=t ORDER BY code LIMIT 1;
 INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES(s,t,'TEST','Graph test','UTC',actor);
 INSERT INTO public.items(id,tenant_id,code,name,unit_id) VALUES(terminal,t,'C','Terminal',u);
 previous_item:=terminal;

 -- Two references per level produce 8192 paths at level 13 and 16384 at level 14.
 FOR i IN 1..14 LOOP
  product:=gen_random_uuid(); current_bom:=gen_random_uuid();
  INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
   VALUES(product,t,'FAN-'||i,'Fanout '||i,u,'manufactured');
  INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
   VALUES(current_bom,t,'FAN-'||i,s,product,u,1,actor,actor,'approved','2027-01-01','2028-01-01');
  INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
   VALUES(t,current_bom,1,previous_item,u,1),(t,current_bom,2,previous_item,u,1);
  IF previous_bom IS NOT NULL THEN
   UPDATE public.production_bom_lines SET child_bom_id=previous_bom WHERE bom_id=current_bom;
  END IF;
  boms:=array_append(boms,current_bom); previous_bom:=current_bom; previous_item:=product;
 END LOOP;
 SELECT count(*) INTO total FROM qerp_module_internal.pp_walk(t,boms[13],'2027-06-01',1,1);
 IF total<>8192 THEN RAISE EXCEPTION 'Expected 8192 bounded paths, got %',total; END IF;
 RAISE NOTICE 'PASS shared DAG below contribution limit retains every path';
 caught:=false;
 BEGIN PERFORM * FROM qerp_module_internal.pp_walk(t,boms[14],'2027-06-01',1,1);
 EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM NOT LIKE '%10000%' THEN RAISE; END IF;
  caught:=true;
 END;
 IF NOT caught THEN RAISE EXCEPTION 'Exponential graph exceeded its contribution budget'; END IF;
 RAISE NOTICE 'PASS excessive graph fails explicitly before unbounded expansion';

 previous_bom:=NULL; previous_item:=terminal; boms:='{}';
 FOR i IN 1..33 LOOP
  product:=gen_random_uuid(); current_bom:=gen_random_uuid();
  INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
   VALUES(product,t,'DEPTH-'||i,'Depth '||i,u,'manufactured');
  INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)
   VALUES(current_bom,t,'DEPTH-'||i,s,product,u,1,actor,actor,'approved','2027-01-01','2028-01-01');
  INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
   VALUES(t,current_bom,1,previous_item,u,1);
  IF previous_bom IS NOT NULL THEN
   UPDATE public.production_bom_lines SET child_bom_id=previous_bom WHERE bom_id=current_bom;
  END IF;
  boms:=array_append(boms,current_bom); previous_bom:=current_bom; previous_item:=product;
 END LOOP;
 SELECT count(*) INTO total FROM qerp_module_internal.pp_walk(t,boms[32],'2027-06-01',1,1);
 IF total<>1 THEN RAISE EXCEPTION 'Supported depth lost the leaf'; END IF;
 RAISE NOTICE 'PASS graph at maximum depth is calculated';
 caught:=false;
 BEGIN PERFORM * FROM qerp_module_internal.pp_walk(t,boms[33],'2027-06-01',1,1);
 EXCEPTION WHEN SQLSTATE '22023' THEN
  IF SQLERRM NOT LIKE '%32%' THEN RAISE; END IF;
  caught:=true;
 END;
 IF NOT caught THEN RAISE EXCEPTION 'Unsupported depth accepted'; END IF;
 RAISE NOTICE 'PASS graph beyond maximum depth is refused';

 product:=gen_random_uuid(); current_bom:=gen_random_uuid();
 INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode) VALUES(product,t,'DECIMAL','Decimal product',u,'manufactured');
 INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
 VALUES(current_bom,t,'DECIMAL',s,product,u,0.000000007,actor,actor);
 INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
 VALUES(t,current_bom,1,terminal,u,0.000000008),(t,current_bom,2,terminal,u,0.000000006);
 SELECT qerp_module_internal.pp_fraction_sum(jsonb_build_object('numerator',w.numerator::text,'denominator',w.denominator::text)) INTO value
 FROM qerp_module_internal.pp_walk(t,current_bom,'2027-06-01',1,1) w;
 IF value<>jsonb_build_object('numerator','2','denominator','1') THEN RAISE EXCEPTION 'Nine-place decimals lost exactness: %',value; END IF;
 RAISE NOTICE 'PASS minimum-scale decimal quantities aggregate without rounding';

 value:=qerp_module_internal.pp_fraction_add('{"numerator":"9007199254740993","denominator":"7"}',
                                          '{"numerator":"4","denominator":"7"}');
 IF value<>jsonb_build_object('numerator','9007199254740997','denominator','7') THEN
  RAISE EXCEPTION 'Large exact fraction was rounded: %',value; END IF;
 RAISE NOTICE 'PASS fraction addition remains exact above binary integer precision';
END $test$;
ROLLBACK;
