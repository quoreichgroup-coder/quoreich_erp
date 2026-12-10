-- V178 — Simulation et journal de l'import des salariés (revue RH du 3 déc. 2026 ; référence Sage Paie & RH i7 :
-- import paramétré avec contrôle préalable et compte rendu). L'aperçu du navigateur contrôle doublons, référentiels
-- et devise, mais les règles de la base (save_hr_employee) ne s'exerçaient qu'à l'import réel, tout ou rien, sans
-- trace. simulate_hr_employee_import passe chaque ligne par la même fonction que l'import, dans une sous-transaction,
-- puis annule tout (aucun salarié créé, aucun numéro consommé) et rend un compte rendu par ligne ; import et
-- simulation sont journalisés dans hr_import_runs, en lecture seule pour les utilisateurs.

CREATE TABLE public.hr_import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('simulation', 'import')),
  file_name text,
  row_count integer NOT NULL CHECK (row_count >= 0),
  ok_count integer NOT NULL CHECK (ok_count >= 0),
  error_count integer NOT NULL CHECK (error_count >= 0),
  report jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hr_import_runs_tenant_idx ON public.hr_import_runs (tenant_id, created_at DESC);
ALTER TABLE public.hr_import_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_import_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hr_import_runs TO authenticated;
CREATE POLICY "Lecture RH" ON public.hr_import_runs FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_hr_perm(auth.uid(), 'manage_employees') OR public.has_hr_perm(auth.uid(), 'view_employees')));
CREATE POLICY company_module_read ON public.hr_import_runs AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.hr_import_runs AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.hr_import_runs AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.hr_import_runs AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('HR')));

-- Une ligne passée à save_hr_employee : l'objet transmis est le même pour la simulation et l'import.
CREATE FUNCTION qerp_module_internal.hr_import_payload(_row jsonb) RETURNS jsonb
 LANGUAGE sql IMMUTABLE SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'matricule', _row ->> 'matricule', 'first_name', _row ->> 'first_name', 'last_name', _row ->> 'last_name',
    'email', _row ->> 'email', 'phone', _row ->> 'phone', 'job_title', _row ->> 'job_title',
    'department', _row ->> 'department', 'contract_type', _row ->> 'contract_type', 'hire_date', _row ->> 'hire_date')
$function$;

CREATE FUNCTION qerp_module_internal.hr_import_check_rows(_rows jsonb) RETURNS void
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF public.get_user_tenant_id(auth.uid()) IS NULL OR NOT public.has_hr_perm(auth.uid(), 'manage_employees') THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_employees' USING ERRCODE = '42501';
  END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'L''import doit contenir entre 1 et 1000 lignes' USING ERRCODE = 'QG028';
  END IF;
END $function$;

-- Simulation : chaque ligne est enregistrée dans sa sous-transaction (une ligne refusée n'empêche pas de contrôler
-- les suivantes ; une ligne acceptée reste visible des suivantes, d'où la détection des doublons du fichier), puis
-- l'ensemble est annulé par une exception interne. Les variables PL/pgSQL survivent à l'annulation.
CREATE FUNCTION qerp_module_internal.simulate_hr_employee_import(_rows jsonb, _file_name text)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _report jsonb := '[]'::jsonb;
  _row jsonb; _line integer := 0; _id uuid; _matricule text; _ok integer := 0; _ko integer := 0; _run uuid;
BEGIN
  PERFORM qerp_module_internal.hr_import_check_rows(_rows);
  BEGIN
    FOR _row IN SELECT value FROM jsonb_array_elements(_rows) LOOP
      _line := _line + 1;
      BEGIN
        IF jsonb_typeof(_row) <> 'object' THEN RAISE EXCEPTION 'Ligne d''import invalide' USING ERRCODE = 'QG028'; END IF;
        _id := public.save_hr_employee(qerp_module_internal.hr_import_payload(_row));
        SELECT e.matricule INTO _matricule FROM public.employees e WHERE e.id = _id AND e.tenant_id = _tenant;
        _ok := _ok + 1;
        _report := _report || jsonb_build_array(jsonb_build_object('line', _line, 'status', 'ok', 'matricule', _matricule));
      EXCEPTION WHEN OTHERS THEN
        _ko := _ko + 1;
        _report := _report || jsonb_build_array(jsonb_build_object('line', _line, 'status', 'error',
          'code', SQLSTATE, 'message', split_part(SQLERRM, E'\n', 1), 'matricule', _row ->> 'matricule'));
      END;
    END LOOP;
    RAISE EXCEPTION 'simulation' USING ERRCODE = 'QGSIM';
  EXCEPTION WHEN SQLSTATE 'QGSIM' THEN NULL;
  END;
  INSERT INTO public.hr_import_runs (tenant_id, kind, file_name, row_count, ok_count, error_count, report, created_by)
  VALUES (_tenant, 'simulation', NULLIF(btrim(_file_name), ''), _line, _ok, _ko, _report, auth.uid())
  RETURNING id INTO _run;
  RETURN jsonb_build_object('run_id', _run, 'row_count', _line, 'ok_count', _ok, 'error_count', _ko, 'rows', _report);
END $function$;

-- Import réel : inchangé (tout ou rien), journalisé quand il aboutit. Un import refusé est annulé avec son journal ;
-- la simulation est faite pour en donner le motif ligne par ligne.
CREATE OR REPLACE FUNCTION qerp_module_internal.import_hr_employees(_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _row jsonb; _id uuid; _matricule text; _line integer := 0;
  _result jsonb := '[]'::jsonb; _report jsonb := '[]'::jsonb; _count integer;
BEGIN
  PERFORM qerp_module_internal.hr_import_check_rows(_rows);
  FOR _row IN SELECT value FROM jsonb_array_elements(_rows) LOOP
    _line := _line + 1;
    IF jsonb_typeof(_row) <> 'object' THEN RAISE EXCEPTION 'Ligne d''import invalide' USING ERRCODE = 'QG028'; END IF;
    _id := public.save_hr_employee(qerp_module_internal.hr_import_payload(_row));
    SELECT e.matricule INTO _matricule FROM public.employees e WHERE e.id = _id AND e.tenant_id = _tenant;
    _result := _result || jsonb_build_array(jsonb_build_object('id', _id, 'matricule', _matricule));
    _report := _report || jsonb_build_array(jsonb_build_object('line', _line, 'status', 'ok', 'matricule', _matricule));
  END LOOP;
  _count := jsonb_array_length(_result);
  INSERT INTO public.hr_import_runs (tenant_id, kind, row_count, ok_count, error_count, report, created_by)
  VALUES (_tenant, 'import', _line, _count, 0, _report, auth.uid());
  RETURN jsonb_build_object('created_count', _count, 'employees', _result);
END $function$;

CREATE FUNCTION public.simulate_hr_employee_import(_rows jsonb, _file_name text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN qerp_module_internal.simulate_hr_employee_import($1, $2); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.hr_import_payload(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.hr_import_check_rows(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.simulate_hr_employee_import(jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.simulate_hr_employee_import(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.simulate_hr_employee_import(jsonb, text) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
