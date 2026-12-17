-- MVP-11: identity-only employee updates are simulated, tenant/matricule scoped and tied to one report.
ALTER TABLE public.hr_import_runs
  ADD COLUMN source_fingerprint text,
  ADD COLUMN source_simulation_id uuid REFERENCES public.hr_import_runs(id),
  ADD COLUMN consumed_at timestamptz;

CREATE FUNCTION qerp_module_internal.hr_employee_update_fingerprint(_rows jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); snapshot jsonb;
BEGIN
 SELECT COALESCE(jsonb_agg(to_jsonb(e) ORDER BY e.id),'[]'::jsonb) INTO snapshot
 FROM public.employees e
 JOIN jsonb_array_elements(_rows) x ON lower(e.matricule)=lower(btrim(x.value->>'matricule'))
 WHERE e.tenant_id=t;
 RETURN md5(_rows::text||'|'||COALESCE(snapshot,'[]'::jsonb)::text);
END $$;

CREATE FUNCTION qerp_module_internal.hr_employee_update_payload(_row jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); e public.employees%ROWTYPE; fields jsonb:=_row->'fields'; key text; state jsonb;
BEGIN
 IF jsonb_typeof(_row)<>'object' OR jsonb_typeof(fields)<>'object' OR NULLIF(btrim(_row->>'matricule'),'') IS NULL THEN
   RAISE EXCEPTION 'Ligne de mise à jour invalide' USING ERRCODE='QG028';
 END IF;
 IF fields='{}'::jsonb THEN RAISE EXCEPTION 'Aucun champ à mettre à jour' USING ERRCODE='QG028'; END IF;
 FOR key IN SELECT jsonb_object_keys(fields) LOOP
   IF key NOT IN ('first_name','last_name','email','phone') THEN
     RAISE EXCEPTION 'Champ interdit dans l''import d''identité : %',key USING ERRCODE='QG028';
   END IF;
   IF jsonb_typeof(fields->key) NOT IN ('string','null') THEN
     RAISE EXCEPTION 'Valeur textuelle attendue pour le champ %',key USING ERRCODE='QG028';
   END IF;
 END LOOP;
 SELECT * INTO e FROM public.employees WHERE tenant_id=t AND lower(matricule)=lower(btrim(_row->>'matricule')) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Matricule introuvable dans la société courante' USING ERRCODE='QG028'; END IF;
 state:=public.hr_employee_state_at(e.id,current_date);
 RETURN jsonb_build_object('id',e.id,'matricule',e.matricule,
   'contract_type',state->>'contract_type',
   'first_name',CASE WHEN fields ? 'first_name' THEN NULLIF(btrim(fields->>'first_name'),'') ELSE e.first_name END,
   'last_name',CASE WHEN fields ? 'last_name' THEN NULLIF(btrim(fields->>'last_name'),'') ELSE e.last_name END,
   'email',CASE WHEN fields ? 'email' THEN NULLIF(lower(btrim(fields->>'email')),'') ELSE e.email END,
   'phone',CASE WHEN fields ? 'phone' THEN NULLIF(btrim(fields->>'phone'),'') ELSE e.phone END);
END $$;

CREATE FUNCTION public.simulate_hr_employee_updates(_rows jsonb,_file_name text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); x jsonb; line_no integer:=0; ok_n integer:=0; error_n integer:=0;
  report jsonb:='[]'::jsonb; payload jsonb; run_id uuid; fingerprint text; mat text;
BEGIN
 IF t IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_employees') THEN RAISE EXCEPTION 'Permission refusee : hr.manage_employees' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 IF _rows IS NULL OR jsonb_typeof(_rows)<>'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 1000 THEN
   RAISE EXCEPTION 'La mise à jour doit contenir entre 1 et 1000 lignes' USING ERRCODE='QG028'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(_rows) x GROUP BY lower(btrim(x.value->>'matricule')) HAVING count(*)>1) THEN
   RAISE EXCEPTION 'Matricule répété dans le fichier' USING ERRCODE='QG028'; END IF;
 fingerprint:=qerp_module_internal.hr_employee_update_fingerprint(_rows);
 FOR x IN SELECT value FROM jsonb_array_elements(_rows) LOOP
   line_no:=line_no+1; mat:=x->>'matricule';
   BEGIN
     payload:=qerp_module_internal.hr_employee_update_payload(x);
     IF NULLIF(btrim(payload->>'first_name'),'') IS NULL OR NULLIF(btrim(payload->>'last_name'),'') IS NULL THEN
       RAISE EXCEPTION 'Le prénom et le nom doivent rester renseignés' USING ERRCODE='QG028'; END IF;
     PERFORM public.save_hr_employee(payload);
     RAISE EXCEPTION 'simulation' USING ERRCODE='QGSIM';
   EXCEPTION WHEN SQLSTATE 'QGSIM' THEN
     ok_n:=ok_n+1; report:=report||jsonb_build_array(jsonb_build_object('line',line_no,'status','ok','matricule',mat));
   WHEN OTHERS THEN
     error_n:=error_n+1; report:=report||jsonb_build_array(jsonb_build_object('line',line_no,'status','error','code',SQLSTATE,'message',split_part(SQLERRM,E'\n',1),'matricule',mat));
   END;
 END LOOP;
 INSERT INTO public.hr_import_runs(tenant_id,kind,file_name,row_count,ok_count,error_count,report,created_by,source_fingerprint)
 VALUES(t,'simulation',NULLIF(btrim(_file_name),''),line_no,ok_n,error_n,report,auth.uid(),fingerprint) RETURNING id INTO run_id;
 RETURN jsonb_build_object('run_id',run_id,'row_count',line_no,'ok_count',ok_n,'error_count',error_n,'rows',report);
END $$;

CREATE FUNCTION public.import_hr_employee_updates(_rows jsonb,_simulation_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); sim public.hr_import_runs%ROWTYPE; x jsonb; line_no integer:=0;
  report jsonb:='[]'::jsonb; result jsonb:='[]'::jsonb; payload jsonb; fingerprint text;
BEGIN
 IF t IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_employees') THEN RAISE EXCEPTION 'Permission refusee : hr.manage_employees' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 SELECT * INTO sim FROM public.hr_import_runs WHERE id=_simulation_id AND tenant_id=t AND kind='simulation' AND consumed_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Simulation introuvable ou déjà utilisée' USING ERRCODE='QG028'; END IF;
 IF sim.error_count>0 THEN RAISE EXCEPTION 'La simulation comporte des erreurs; corrigez le fichier puis simulez à nouveau' USING ERRCODE='QG028'; END IF;
 PERFORM e.id FROM public.employees e JOIN jsonb_array_elements(_rows) x
   ON lower(e.matricule)=lower(btrim(x.value->>'matricule'))
   WHERE e.tenant_id=t ORDER BY e.id FOR UPDATE OF e;
 fingerprint:=qerp_module_internal.hr_employee_update_fingerprint(_rows);
 IF sim.source_fingerprint IS NULL OR sim.source_fingerprint<>fingerprint THEN
   RAISE EXCEPTION 'La simulation est périmée; relancez la simulation' USING ERRCODE='40001';
 END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(_rows) LOOP
   line_no:=line_no+1; payload:=qerp_module_internal.hr_employee_update_payload(x);
   PERFORM public.save_hr_employee(payload);
   result:=result||jsonb_build_array(jsonb_build_object('matricule',payload->>'matricule','id',payload->>'id'));
   report:=report||jsonb_build_array(jsonb_build_object('line',line_no,'status','ok','matricule',payload->>'matricule'));
 END LOOP;
 UPDATE public.hr_import_runs SET consumed_at=now() WHERE id=sim.id AND tenant_id=t AND consumed_at IS NULL;
 INSERT INTO public.hr_import_runs(tenant_id,kind,file_name,row_count,ok_count,error_count,report,created_by,source_fingerprint,source_simulation_id)
 VALUES(t,'import',sim.file_name,line_no,line_no,0,report,auth.uid(),fingerprint,sim.id);
 RETURN jsonb_build_object('updated_count',line_no,'employees',result,'simulation_id',sim.id);
END $$;

REVOKE ALL ON FUNCTION qerp_module_internal.hr_employee_update_fingerprint(jsonb),qerp_module_internal.hr_employee_update_payload(jsonb) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.simulate_hr_employee_updates(jsonb,text),public.import_hr_employee_updates(jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.simulate_hr_employee_updates(jsonb,text),public.import_hr_employee_updates(jsonb,uuid) TO authenticated;
