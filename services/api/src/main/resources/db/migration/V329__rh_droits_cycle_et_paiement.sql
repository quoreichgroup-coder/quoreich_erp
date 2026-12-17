-- V329 : RH — droits alignés sur les écrans (revue des rôles du 17/12/2026).
-- 1. Créer un cycle de paie (brouillon vide) et supprimer un brouillon suivaient hr.run_payroll (administrateurs
--    seulement), alors que l'écran ouvre « Nouveau cycle » au droit hr.create_payroll_run (« Saisie RH / Paie ») :
--    l'insertion était refusée. Les autres écritures passent par les fonctions de paie (V104), inchangées.
-- 2. L'officier de paie prépare les paiements de salaires (hr.payroll_payment) ; leur approbation reste à un
--    autre rôle (hr.payroll_payment_approve), séparation des tâches inchangée.

DROP POLICY payroll_runs_hr_write ON public.payroll_runs;
CREATE POLICY payroll_runs_hr_write ON public.payroll_runs FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid())
              AND public.has_hr_perm(auth.uid(), 'create_payroll_run'::text));

DROP POLICY payroll_runs_hr_delete ON public.payroll_runs;
CREATE POLICY payroll_runs_hr_delete ON public.payroll_runs FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND public.has_hr_perm(auth.uid(), 'create_payroll_run'::text));

INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('payroll_officer','hr.payroll_payment')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'hr.payroll_payment' FROM public.erp_roles r WHERE r.is_system AND r.code='payroll_officer'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);
