-- V177 — Frontière de module sur la ventilation analytique des salariés (V175). Comme V163 pour toute table métier,
-- employee_analytics reçoit les quatre politiques restrictives company_module_* : sans le module RH actif, la
-- société ne lit ni n'écrit la ventilation. Exigé par CompanySetupIT (toute table métier sous RLS les porte).
CREATE POLICY company_module_read ON public.employee_analytics AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.employee_analytics AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.employee_analytics AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.employee_analytics AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('HR')));
