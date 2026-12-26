-- Société de démonstration du processus Maintenance (essai SUR SITE uniquement). Rejouable.
--
--   docker exec -i <postgres> psql -U postgres -d qerp -v ON_ERROR_STOP=1 --single-transaction -f - < scripts/e2e/societe-demonstration-maintenance.sql
--
-- Des données plausibles, sans suffixe technique, pour que l'essai se lise comme une vraie usine. Tout est fictif.
-- Deux comptes : une planificatrice et un superviseur, qui libère les ordres (séparation des tâches active). Ils reprennent
-- le mot de passe du compte de test local « e2e-lot3 » : aucun secret n'est écrit ici.
-- Le reste (emplacements, équipements, gammes, ordres) est saisi à l'écran par tests/e2e/demonstration/maintenance.spec.ts.
DO $$
DECLARE
  _nom constant text := 'Usine de broyage de Kossodo (démonstration)';
  _plan constant uuid := 'd3000000-0000-4000-8000-000000000001';
  _sup constant uuid := 'd3000000-0000-4000-8000-000000000002';
  _tenant uuid; _hash text; _m record;
BEGIN
  SELECT a.password_hash INTO _hash FROM qerp_identity.accounts a WHERE a.email = 'e2e-lot3@quoreich-e2e.invalid';
  IF _hash IS NULL THEN RAISE EXCEPTION 'Compte de test local absent : cette société ne se crée que sur une base d''essai'; END IF;
  SELECT id INTO _tenant FROM public.tenants WHERE name = _nom;
  IF _tenant IS NULL THEN INSERT INTO public.tenants (name) VALUES (_nom) RETURNING id INTO _tenant; END IF;
  FOR _m IN SELECT * FROM (VALUES (_plan, 'e2e-planification@kossodo.invalid', 'Awa Traoré'), (_sup, 'e2e-supervision@kossodo.invalid', 'Issa Ouédraogo')) v(id, email, nom) LOOP
    IF NOT EXISTS (SELECT 1 FROM qerp_identity.accounts a WHERE a.user_id = _m.id) THEN
      PERFORM qerp_identity.account_create(_m.id, _m.email, _hash, _m.nom);
    END IF;
    INSERT INTO public.profiles (id, tenant_id, full_name) VALUES (_m.id, _tenant, _m.nom)
      ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, full_name = EXCLUDED.full_name;
    INSERT INTO public.user_role_assignments (user_id, role_id, tenant_id, assigned_by)
    SELECT _m.id, r.id, _tenant, _plan FROM public.erp_roles r WHERE r.tenant_id = _tenant AND r.code = 'admin'
    ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.company_setup SET status = 'complete', step = 4, completed_at = coalesce(completed_at, now())
   WHERE tenant_id = _tenant AND status <> 'complete';
  INSERT INTO public.tenant_modules (tenant_id, module_name, status, activated_at)
  SELECT _tenant, c.key, 'active', now() FROM jsonb_each(public.company_module_catalog()) c
  ON CONFLICT (tenant_id, module_name) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_posting_accounts WHERE tenant_id = _tenant) THEN
    PERFORM public.apply_accounting_framework_to(_tenant, 'SYSCOHADA_REVISE', _plan);
  END IF;
  -- Les salariés viennent de la RH : l'équipe de maintenance les cite sans les créer.
  INSERT INTO public.hr_movement_references (tenant_id, kind, code, label)
  SELECT _tenant, v.kind, v.code, v.label FROM (VALUES ('contract_type', 'cdi', 'Contrat à durée indéterminée'), ('department', 'maint', 'Maintenance'),
    ('job_title', 'planif', 'Planificateur de maintenance'), ('job_title', 'superv', 'Superviseur de maintenance'), ('job_title', 'meca', 'Mécanicien')) v(kind, code, label)
   WHERE NOT EXISTS (SELECT 1 FROM public.hr_movement_references r WHERE r.tenant_id = _tenant AND r.kind = v.kind AND r.code = v.code);
  INSERT INTO public.employees (tenant_id, matricule, first_name, last_name, contract_type, department, job_title, hire_date, base_salary, currency, user_id)
  SELECT _tenant, v.matricule, v.prenom, v.nom, 'cdi', 'maint', v.poste, date '2024-02-01', 0, 'XOF', v.compte
    FROM (VALUES ('MNT-001', 'Awa', 'Traoré', 'planif', _plan), ('MNT-002', 'Issa', 'Ouédraogo', 'superv', _sup), ('MNT-003', 'Moussa', 'Kaboré', 'meca', NULL::uuid)) v(matricule, prenom, nom, poste, compte)
   WHERE NOT EXISTS (SELECT 1 FROM public.employees e WHERE e.tenant_id = _tenant AND e.last_name = v.nom AND e.first_name = v.prenom);
  RAISE NOTICE 'Société de démonstration % prête', _tenant;
END $$;
