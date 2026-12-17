-- V222: connect the salary-advance receivable role to the published frameworks.
-- SYSCOHADA uses 4211 (Personnel, avances); PCG uses 425 (Personnel, avances et acomptes).
-- Tenants still choose/edit their operational account through normal framework setup.
UPDATE public.posting_roles
   SET expected_prefixes = ARRAY['42']
 WHERE code = 'PAYROLL_ADVANCE_RECEIVABLE'
   AND expected_prefixes IS NULL;

INSERT INTO public.framework_reference_accounts (framework_code, code, name, account_type)
VALUES ('SYSCOHADA_REVISE', '4211', 'Personnel, avances', 'asset'),
       ('PCG_FR', '425', 'Personnel, avances et acomptes', 'asset')
ON CONFLICT (framework_code, code) DO NOTHING;

INSERT INTO public.accounting_framework_accounts (framework_code, code, name, account_type)
SELECT framework_code, code, name, account_type
  FROM public.framework_reference_accounts
 WHERE (framework_code, code) IN (('SYSCOHADA_REVISE', '4211'), ('PCG_FR', '425'))
ON CONFLICT (framework_code, code) DO NOTHING;

INSERT INTO public.accounting_framework_role_defaults (framework_code, role_code, account_code)
VALUES ('SYSCOHADA_REVISE', 'PAYROLL_ADVANCE_RECEIVABLE', '4211'),
       ('PCG_FR', 'PAYROLL_ADVANCE_RECEIVABLE', '425')
ON CONFLICT (framework_code, role_code) DO NOTHING;

INSERT INTO public.framework_role_expectations (framework_code, role_code, prefixes)
VALUES ('SYSCOHADA_REVISE', 'PAYROLL_ADVANCE_RECEIVABLE', ARRAY['42']),
       ('PCG_FR', 'PAYROLL_ADVANCE_RECEIVABLE', ARRAY['42'])
ON CONFLICT (framework_code, role_code) DO NOTHING;
