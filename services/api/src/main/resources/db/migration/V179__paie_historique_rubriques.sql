-- V179 — Historique avant / après des rubriques de paie (revue RH du 3 déc. 2026 ; référence Sage Paie & RH i7 :
-- historique des modifications des rubriques). Une rubrique était réécrite en place sans trace : qui a changé un
-- taux, une assiette ou un compte, et quand, ne se lisait nulle part. Un déclencheur AFTER journalise chaque création
-- et chaque modification, champ par champ (valeur avant, valeur après), quel que soit le chemin d'écriture.
-- Le journal n'a aucune voie d'écriture pour les utilisateurs ; il se lit avec les droits de lecture des rubriques.

CREATE TABLE public.hr_payroll_component_history (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  component_id uuid NOT NULL,
  component_code text NOT NULL,
  action text NOT NULL CHECK (action IN ('created', 'updated')),
  changes jsonb NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (component_id, tenant_id) REFERENCES public.hr_payroll_components (id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX hr_payroll_component_history_component_idx ON public.hr_payroll_component_history (component_id, seq DESC);
ALTER TABLE public.hr_payroll_component_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_payroll_component_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hr_payroll_component_history TO authenticated;
CREATE POLICY "Lecture paie" ON public.hr_payroll_component_history FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_hr_perm(auth.uid(), 'view_payroll') OR public.has_hr_perm(auth.uid(), 'manage_payroll_components')));
CREATE POLICY company_module_read ON public.hr_payroll_component_history AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.hr_payroll_component_history AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.hr_payroll_component_history AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.hr_payroll_component_history AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('HR')));

-- Champs suivis : toute la définition, sauf l'identité et les horodatages techniques.
CREATE FUNCTION public.log_hr_payroll_component_change() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _new jsonb := to_jsonb(NEW) - ARRAY['id', 'tenant_id', 'created_at', 'updated_at'];
  _old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) - ARRAY['id', 'tenant_id', 'created_at', 'updated_at'] ELSE '{}'::jsonb END;
  _changes jsonb;
BEGIN
  SELECT COALESCE(jsonb_object_agg(k.key, jsonb_build_object('before', _old -> k.key, 'after', _new -> k.key)), '{}'::jsonb)
    INTO _changes
    FROM jsonb_object_keys(_new) AS k(key)
   WHERE TG_OP = 'INSERT' OR (_old -> k.key) IS DISTINCT FROM (_new -> k.key);
  IF TG_OP = 'UPDATE' AND _changes = '{}'::jsonb THEN RETURN NULL; END IF;
  INSERT INTO public.hr_payroll_component_history (tenant_id, component_id, component_code, action, changes, changed_by)
  VALUES (NEW.tenant_id, NEW.id, NEW.code, CASE WHEN TG_OP = 'INSERT' THEN 'created' ELSE 'updated' END, _changes, auth.uid());
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.log_hr_payroll_component_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_log_hr_payroll_component_change AFTER INSERT OR UPDATE ON public.hr_payroll_components
  FOR EACH ROW EXECUTE FUNCTION public.log_hr_payroll_component_change();

-- Point de départ : l'état actuel de chaque rubrique existante, pour que la première modification ait un « avant ».
INSERT INTO public.hr_payroll_component_history (tenant_id, component_id, component_code, action, changes, changed_by, changed_at)
SELECT c.tenant_id, c.id, c.code, 'created',
       (SELECT jsonb_object_agg(k.key, jsonb_build_object('before', NULL, 'after', v.j -> k.key))
          FROM (SELECT to_jsonb(c) - ARRAY['id', 'tenant_id', 'created_at', 'updated_at'] AS j) v, jsonb_object_keys(v.j) AS k(key)),
       NULL, c.created_at
  FROM public.hr_payroll_components c;

SELECT public.install_tenant_isolation_triggers();
