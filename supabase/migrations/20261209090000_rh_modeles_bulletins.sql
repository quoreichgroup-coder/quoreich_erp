-- MVP-07: modèles réutilisables de rubriques. Les affectations matérialisées restent la source du moteur V150.
CREATE TABLE public.hr_payroll_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL, label text NOT NULL, active boolean NOT NULL DEFAULT true, revision integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code), UNIQUE (id, tenant_id)
);
CREATE TABLE public.hr_payroll_template_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), template_id uuid NOT NULL, tenant_id uuid NOT NULL,
  revision integer NOT NULL, effective_from date NOT NULL, effective_to date,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines)='array' AND jsonb_array_length(lines)>0),
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, revision), FOREIGN KEY (template_id,tenant_id) REFERENCES public.hr_payroll_templates(id,tenant_id) ON DELETE CASCADE,
  CHECK (effective_to IS NULL OR effective_to>=effective_from)
);
ALTER TABLE public.hr_employee_payroll_components ADD COLUMN source_template_line_id uuid;

-- Lock compatibility: individual saves and template application serialize on the same employee/component key.
CREATE OR REPLACE FUNCTION public.save_hr_employee_payroll_component(_employee uuid, _input jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _component uuid:=(_input->>'component_id')::uuid; _amount numeric:=NULLIF(_input->>'amount_override','')::numeric; _from date:=(_input->>'effective_from')::date; _to date:=NULLIF(_input->>'effective_to','')::date; _active boolean:=COALESCE((_input->>'active')::boolean,true); _id uuid;
BEGIN
 IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_payroll_components') THEN RAISE EXCEPTION 'Permission refusee : hr.manage_payroll_components' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 PERFORM pg_advisory_xact_lock(hashtextextended(_tenant::text||':'||_employee::text||':'||_component::text,0));
 IF NOT EXISTS(SELECT 1 FROM public.employees WHERE id=_employee AND tenant_id=_tenant) OR NOT EXISTS(SELECT 1 FROM public.hr_payroll_components WHERE id=_component AND tenant_id=_tenant AND active) OR _from IS NULL OR (_to IS NOT NULL AND _to<_from) OR (_amount IS NOT NULL AND _amount<0) THEN RAISE EXCEPTION 'Affectation de rubrique invalide' USING ERRCODE='QG028'; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_employee_payroll_components a WHERE a.tenant_id=_tenant AND a.employee_id=_employee AND a.component_id=_component AND a.effective_from<>_from AND (_to IS NULL OR a.effective_from<=_to) AND (a.effective_to IS NULL OR a.effective_to>=_from)) THEN RAISE EXCEPTION 'Les dates de cette rubrique chevauchent une affectation existante' USING ERRCODE='23505'; END IF;
 INSERT INTO public.hr_employee_payroll_components(tenant_id,employee_id,component_id,amount_override,effective_from,effective_to,active,created_by)
 VALUES(_tenant,_employee,_component,_amount,_from,_to,_active,auth.uid()) ON CONFLICT(tenant_id,employee_id,component_id,effective_from) DO UPDATE SET amount_override=EXCLUDED.amount_override,effective_to=EXCLUDED.effective_to,active=EXCLUDED.active,updated_at=now() RETURNING id INTO _id;
 RETURN _id;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR datetime_field_overflow THEN RAISE EXCEPTION 'Affectation de rubrique invalide' USING ERRCODE='QG028';
END $function$;
ALTER TABLE public.hr_payroll_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hr_payroll_template_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_payroll_templates,public.hr_payroll_template_revisions FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.hr_payroll_templates,public.hr_payroll_template_revisions TO authenticated;
CREATE POLICY hr_payroll_templates_read ON public.hr_payroll_templates FOR SELECT TO authenticated
 USING (tenant_id=public.get_user_tenant_id(auth.uid()) AND (public.has_hr_perm(auth.uid(),'view_payroll') OR public.has_hr_perm(auth.uid(),'manage_payroll_components')));
CREATE POLICY hr_payroll_template_revisions_read ON public.hr_payroll_template_revisions FOR SELECT TO authenticated
 USING (tenant_id=public.get_user_tenant_id(auth.uid()) AND (public.has_hr_perm(auth.uid(),'view_payroll') OR public.has_hr_perm(auth.uid(),'manage_payroll_components')));

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['hr_payroll_templates','hr_payroll_template_revisions'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''HR''))) WITH CHECK ((SELECT public.company_module_active(''HR'')))',_table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''HR'')))',_table);
  END LOOP;
END $company_module_policies$;

CREATE FUNCTION public.list_hr_payroll_templates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid());
BEGIN
 IF t IS NULL OR NOT (public.has_hr_perm(auth.uid(),'view_payroll') OR public.has_hr_perm(auth.uid(),'manage_payroll_components')) THEN RAISE EXCEPTION 'Droit RH insuffisant' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'code',m.code,'label',m.label,'active',m.active,'revision',m.revision,
  'revisions',COALESCE((SELECT jsonb_agg(jsonb_build_object('revision',r.revision,'effective_from',r.effective_from,'effective_to',r.effective_to,'lines',r.lines) ORDER BY r.revision DESC) FROM public.hr_payroll_template_revisions r WHERE r.template_id=m.id),'[]'::jsonb)) ORDER BY m.label)
  FROM public.hr_payroll_templates m WHERE m.tenant_id=t),'[]'::jsonb);
END $$;

CREATE FUNCTION public.save_hr_payroll_template(_input jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); m uuid; rev integer; d1 date; d2 date; ln jsonb; c public.hr_payroll_components%ROWTYPE; clean jsonb:='[]'::jsonb; _code text; _label text;
BEGIN
 IF t IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_payroll_components') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit de configuration sensible requis' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 _code:=NULLIF(btrim(_input->>'code'),''); _label:=NULLIF(btrim(_input->>'label'),''); d1:=NULLIF(_input->>'effective_from','')::date; d2:=NULLIF(_input->>'effective_to','')::date;
 IF _code IS NULL OR _label IS NULL OR d1 IS NULL OR (d2 IS NOT NULL AND d2<d1) OR jsonb_typeof(_input->'lines')<>'array' OR jsonb_array_length(_input->'lines')=0 THEN RAISE EXCEPTION 'Modèle ou période invalide' USING ERRCODE='QG028'; END IF;
 IF _input ? 'id' THEN
   SELECT id INTO m FROM public.hr_payroll_templates WHERE id=(_input->>'id')::uuid AND tenant_id=t FOR UPDATE;
   IF NOT FOUND OR (SELECT revision FROM public.hr_payroll_templates WHERE id=m)<>COALESCE((_input->>'expected_revision')::integer,-1) THEN RAISE EXCEPTION 'Modèle modifié depuis son chargement' USING ERRCODE='40001'; END IF;
   UPDATE public.hr_payroll_templates SET code=_code,label=_label,active=COALESCE((_input->>'active')::boolean,true),revision=revision+1,updated_at=now() WHERE id=m RETURNING revision INTO rev;
 ELSE
   INSERT INTO public.hr_payroll_templates(tenant_id,code,label,created_by) VALUES(t,_code,_label,auth.uid()) RETURNING id,revision INTO m,rev;
 END IF;
 FOR ln IN SELECT value FROM jsonb_array_elements(_input->'lines') LOOP
   SELECT * INTO c FROM public.hr_payroll_components WHERE id=(ln->>'component_id')::uuid AND tenant_id=t AND active;
   IF NOT FOUND THEN RAISE EXCEPTION 'Rubrique inconnue ou inactive dans le modèle' USING ERRCODE='QG028'; END IF;
   IF (ln ? 'amount_override' AND NULLIF(ln->>'amount_override','') IS NOT NULL AND (ln->>'amount_override')::numeric<0)
      OR (ln ? 'quantity' AND NULLIF(ln->>'quantity','') IS NOT NULL AND (ln->>'quantity')::numeric<0) THEN RAISE EXCEPTION 'Valeur de modèle invalide' USING ERRCODE='QG028'; END IF;
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(clean) x WHERE x->>'component_id'=c.id::text) THEN RAISE EXCEPTION 'Rubrique répétée dans le modèle' USING ERRCODE='QG028'; END IF;
   clean:=clean||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'component_id',c.id,'code',c.code,'label',c.label,'calculation_method',c.calculation_method,'amount_override',NULLIF(ln->>'amount_override','')::numeric,'quantity',NULLIF(ln->>'quantity','')::numeric));
 END LOOP;
 INSERT INTO public.hr_payroll_template_revisions(template_id,tenant_id,revision,effective_from,effective_to,lines,created_by) VALUES(m,t,rev,d1,d2,clean,auth.uid());
 RETURN jsonb_build_object('id',m,'revision',rev);
END $$;

CREATE FUNCTION public.prepare_hr_payroll_template(_template uuid,_input jsonb,_confirm boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); rev integer:=(_input->>'revision')::integer; d1 date:=NULLIF(_input->>'effective_from','')::date; d2 date:=NULLIF(_input->>'effective_to','')::date; emp uuid; ln jsonb; r record; rows jsonb:='[]'::jsonb; h text; made integer:=0; exists_n integer:=0; kept integer:=0; blocked integer:=0; confirm_hash text:=_input->>'preview_hash';
BEGIN
 IF t IS NULL OR NOT public.has_hr_perm(auth.uid(),'manage_payroll_components') OR NOT public.has_hr_perm(auth.uid(),'view_sensitive') THEN RAISE EXCEPTION 'Droit de configuration sensible requis' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('HR');
 IF d1 IS NULL OR (d2 IS NOT NULL AND d2<d1) OR jsonb_typeof(_input->'employee_ids')<>'array' OR jsonb_array_length(_input->'employee_ids')=0 THEN RAISE EXCEPTION 'Salariés et dates requis' USING ERRCODE='QG028'; END IF;
 PERFORM 1 FROM public.hr_payroll_templates WHERE id=_template AND tenant_id=t AND active FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Modèle introuvable ou inactif' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.hr_payroll_template_revisions WHERE template_id=_template AND tenant_id=t AND revision=rev AND effective_from<=d1 AND (effective_to IS NULL OR effective_to>=COALESCE(d2,d1));
 IF NOT FOUND THEN RAISE EXCEPTION 'Révision de modèle non applicable aux dates choisies' USING ERRCODE='QG028'; END IF;
 FOR emp IN SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(_input->'employee_ids') ORDER BY 1 LOOP
   PERFORM 1 FROM public.employees WHERE id=emp AND tenant_id=t FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Salarié hors société ou introuvable' USING ERRCODE='42501'; END IF;
   FOR ln IN SELECT value FROM jsonb_array_elements(r.lines) ORDER BY value->>'component_id' LOOP
     PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':'||emp::text||':'||(ln->>'component_id'),0));
     IF NOT EXISTS(SELECT 1 FROM public.hr_payroll_components c WHERE c.id=(ln->>'component_id')::uuid AND c.tenant_id=t AND c.active AND c.effective_from<=d1 AND (c.effective_to IS NULL OR c.effective_to>=COALESCE(d2,d1))) THEN
       blocked:=blocked+1; rows:=rows||jsonb_build_array(jsonb_build_object('employee_id',emp,'component_id',ln->>'component_id','component_code',ln->>'code','action','blocked','reason','Rubrique inactive ou hors période'));
     ELSIF EXISTS(SELECT 1 FROM public.hr_employee_payroll_components a WHERE a.tenant_id=t AND a.employee_id=emp AND a.component_id=(ln->>'component_id')::uuid AND a.effective_from<=COALESCE(d2,d1) AND (a.effective_to IS NULL OR a.effective_to>=d1)) THEN
       kept:=kept+1; rows:=rows||jsonb_build_array(jsonb_build_object('employee_id',emp,'component_id',ln->>'component_id','component_code',ln->>'code','action','preserved_exception','reason','Affectation existante conservée', 'existing',(SELECT jsonb_agg(jsonb_build_object('id',a.id,'amount_override',a.amount_override,'quantity',a.quantity,'active',a.active,'effective_from',a.effective_from,'effective_to',a.effective_to) ORDER BY a.id) FROM public.hr_employee_payroll_components a WHERE a.tenant_id=t AND a.employee_id=emp AND a.component_id=(ln->>'component_id')::uuid AND a.effective_from<=COALESCE(d2,d1) AND (a.effective_to IS NULL OR a.effective_to>=d1))));
     ELSE made:=made+1; rows:=rows||jsonb_build_array(jsonb_build_object('employee_id',emp,'component_id',ln->>'component_id','component_code',ln->>'code','action','create')); END IF;
   END LOOP;
 END LOOP;
 h:=md5(jsonb_build_object('template',_template,'revision',rev,'employees',_input->'employee_ids','from',d1,'to',d2,'rows',rows)::text);
 IF _confirm THEN
   IF blocked>0 THEN RAISE EXCEPTION 'Une ou plusieurs rubriques du modèle sont inactives ou hors période' USING ERRCODE='QG028'; END IF;
   IF confirm_hash IS NULL OR confirm_hash<>h THEN RAISE EXCEPTION 'Simulation modifiée ou périmée; relancez la simulation' USING ERRCODE='40001'; END IF;
   FOR emp IN SELECT DISTINCT value::uuid FROM jsonb_array_elements_text(_input->'employee_ids') ORDER BY 1 LOOP
    FOR ln IN SELECT value FROM jsonb_array_elements(r.lines) ORDER BY value->>'component_id' LOOP
     PERFORM pg_advisory_xact_lock(hashtextextended(t::text||':'||emp::text||':'||(ln->>'component_id'),0));
     IF NOT EXISTS(SELECT 1 FROM public.hr_employee_payroll_components a WHERE a.tenant_id=t AND a.employee_id=emp AND a.component_id=(ln->>'component_id')::uuid AND a.effective_from<=COALESCE(d2,d1) AND (a.effective_to IS NULL OR a.effective_to>=d1)) THEN
       INSERT INTO public.hr_employee_payroll_components(tenant_id,employee_id,component_id,amount_override,quantity,effective_from,effective_to,active,created_by,source_template_line_id)
       VALUES(t,emp,(ln->>'component_id')::uuid,NULLIF(ln->>'amount_override','')::numeric,NULLIF(ln->>'quantity','')::numeric,d1,d2,true,auth.uid(),(ln->>'id')::uuid);
     ELSE exists_n:=exists_n+1; END IF;
    END LOOP;
   END LOOP;
 END IF;
 RETURN jsonb_build_object('created',made,'existing',exists_n,'preserved',kept,'blocked',blocked,'preview_hash',h,'rows',rows);
END $$;

REVOKE ALL ON FUNCTION public.list_hr_payroll_templates(),public.save_hr_payroll_template(jsonb),public.prepare_hr_payroll_template(uuid,jsonb,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_hr_payroll_templates(),public.save_hr_payroll_template(jsonb),public.prepare_hr_payroll_template(uuid,jsonb,boolean) TO authenticated;
